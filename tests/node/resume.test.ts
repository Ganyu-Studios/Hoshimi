import { describe, expect, it, vi } from "vitest";
import { resumeByLibrary as exportedResume } from "../../src";
import { EventNames } from "../../src/types/Manager";
import { State } from "../../src/types/Node";
import { resumeByLibrary } from "../../src/util/events/resume";
import { onMessage } from "../../src/util/events/websocket";
import { createRealManager, createRealNode, createRealPlayer, setupPlayer, titles, track } from "../helpers";

describe("sessionOptions.resumeFn", () => {
    it("is resumeByLibrary by default, the same function the package exports", () => {
        expect(createRealManager().options.nodeOptions.sessionOptions.resumeFn).toBe(resumeByLibrary);
        expect(exportedResume).toBe(resumeByLibrary);
    });

    it.each([
        ["runs on a new session", true, false, 1],
        ["does not run when byLibrary is off", false, false, 0],
        ["does not run on a resumed session", true, true, 0],
    ])("%s", async (_, byLibrary, resumed, times) => {
        const resumeFn = vi.fn().mockResolvedValue(undefined);
        const { node, player } = setupPlayer({ nodeOptions: { sessionOptions: { byLibrary, resumeFn } } });

        await onMessage.call(node, JSON.stringify({ op: "ready", sessionId: "session-1", resumed }));

        expect(resumeFn.mock.calls).toEqual(Array(times).fill([node, [player]]));
    });
});

describe("resumeByLibrary", () => {
    const voice = { endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" };

    /** Players that were playing on a node that forgot them. */
    const setup = (amount = 1) => {
        const context = setupPlayer();
        const { manager, node } = context;
        const others = Array.from({ length: amount - 1 }, (_, index) => createRealPlayer(manager, { guildId: `other-${index}` }));
        const players = [context.player, ...others];
        for (const player of players) {
            player.voice.patch(voice);
            player.queue.current = track("A");
        }

        const update = vi.mocked(node.updatePlayer);
        return { ...context, players, last: players.at(-1)!, update };
    };

    it("restores the player and keeps the queue and the history", async () => {
        const { node, player, update } = setup();
        Object.assign(player, { volume: 40, paused: true, lastPosition: 30_000 });
        player.filterManager.data = { timescale: { speed: 1.2 } };
        player.queue.history = [track("H")];
        await resumeByLibrary(node, [player]);

        expect(Object.assign({}, ...update.mock.calls.map(([data]) => data.playerOptions))).toMatchObject({
            voice,
            volume: 40,
            filters: { timescale: { speed: 1.2 } },
            position: 30_000,
            paused: true,
            track: { encoded: "enc-A" },
        });
        expect(player.queue.current?.info.title).toBe("A");
        expect(titles(player)).toEqual(["B"]);
        expect(titles(player.queue.history)).toEqual(["H"]);
    });

    it("resumes the other players when one fails", async () => {
        const { node, players, update, listen } = setup(3);
        const nodeError = listen(EventNames.NodeError);
        update.mockRejectedValueOnce(new Error("rest down"));
        await resumeByLibrary(node, players);

        const resumed = update.mock.calls.filter(([data]) => data.playerOptions?.track);
        expect(resumed.map(([data]) => data.guildId)).toEqual(["other-0", "other-1"]);
        expect(nodeError).toHaveBeenCalledOnce();
    });

    it("resumes several players at once, but not all of them", async () => {
        const { node, players, update } = setup(50);
        let [active, peak] = [0, 0];
        update.mockImplementation(async () => {
            peak = Math.max(peak, ++active);
            await new Promise(setImmediate);
            active--;
            return null;
        });
        await resumeByLibrary(node, players);

        expect(peak).toBe(10);
    });

    it("can start over when the node disconnects in the middle", async () => {
        const { node, player, update } = setup();
        player.lastPosition = 30_000;
        update.mockRestore();
        const request = vi.mocked(node.rest.request).mockImplementationOnce(async () => {
            node.state = State.Idle;
            return null;
        });
        await resumeByLibrary(node, [player]);
        node.state = State.Connected;
        await resumeByLibrary(node, [player]);

        const played = request.mock.calls.map(([options]) => options.body as Record<string, unknown>).filter((body) => body?.track);
        expect(played).toEqual([expect.objectContaining({ position: 30_000, track: expect.objectContaining({ encoded: "enc-A" }) })]);
    });

    describe("with a command during the first request", () => {
        const resumeWith = async (command: (player: ReturnType<typeof setup>["player"]) => Promise<unknown>) => {
            const context = setup();
            context.update.mockImplementationOnce(async () => {
                await command(context.player);
                return null;
            });
            await resumeByLibrary(context.node, [context.player]);
            return context;
        };

        it("sends nothing more after a destroy()", async () => {
            const { update } = await resumeWith((player) => player.destroy());
            expect(update).toHaveBeenCalledOnce();
        });

        it("keeps the song of a play()", async () => {
            const { player } = await resumeWith((player) => player.play({ track: track("T") }));
            expect(player.queue.current?.info.title).toBe("T");
        });

        it("does not start the track again after a stop()", async () => {
            const { player, update } = await resumeWith((player) => player.stop({ destroy: false }));

            expect(update.mock.calls.some(([data]) => data.playerOptions?.track)).toBe(false);
            expect(player.queue.current).toBeNull();
            expect(titles(player)).toEqual(["B"]);
        });
    });

    it("leaves a player alone when the bot moves it before its turn", async () => {
        const { manager, node, players, last } = setup(20);
        const other = createRealNode(manager, { id: "node-2" });
        const resuming = resumeByLibrary(node, players);
        last.node = other;
        await resuming;

        expect(other.updatePlayer).not.toHaveBeenCalled();
    });

    it("leaves a player alone when it is destroyed before its turn", async () => {
        const { node, players, last, update } = setup(20);
        const resuming = resumeByLibrary(node, players);
        await last.destroy();
        await resuming;

        expect(update.mock.calls.some(([data]) => data.guildId === last.guildId)).toBe(false);
    });
});
