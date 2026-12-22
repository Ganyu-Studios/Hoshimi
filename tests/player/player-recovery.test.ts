import { afterEach, describe, expect, it, vi } from "vitest";
import { FilterType } from "../../src/types/Filters";
import { EventNames } from "../../src/types/Manager";
import { SourceNames, State } from "../../src/types/Node";
import { type PlayerStructure, Structures } from "../../src/types/Structures";
import { resumeByLibrary } from "../../src/util/events/player";
import { onClose } from "../../src/util/events/websocket";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer } from "../helpers";

const track = (id: string) =>
    Structures.Track(createMockTrackData({ encoded: `enc-${id}`, info: { identifier: id, title: id } }) as never, {});

function setup(amount: number = 1) {
    const manager = createRealManager({ nodeOptions: { moveOptions: { move: true } } } as never);
    const node = createRealNode(manager);
    vi.spyOn(node, "reconnect").mockImplementation(() => {});

    const players = Array.from({ length: amount }, (_, index): PlayerStructure => {
        const player = createRealPlayer(manager, { guildId: `guild-${index}` });
        player.voice.patch({ endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" });
        player.connected = true;
        player.playing = true;
        player.queue.current = track("A");
        return player;
    });

    return { manager, node, players, player: players[0]! };
}

function addTarget(manager: ReturnType<typeof setup>["manager"]) {
    const target = createRealNode(manager, { id: "node-2" });
    target.info = { sourceManagers: [SourceNames.Youtube], plugins: [], filters: [] } as never;
    return target;
}

/** Holds every player update until the test lets it through, recording the most that were waiting at once. */
function trackConcurrency(node: ReturnType<typeof createRealNode>) {
    const seen = { active: 0, peak: 0 };
    vi.mocked(node.updatePlayer).mockImplementation(async () => {
        seen.peak = Math.max(seen.peak, ++seen.active);
        await new Promise(setImmediate);
        seen.active--;
        return null;
    });
    return seen;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("resumeByLibrary", () => {
    it("keeps the queue and the history as they were", async () => {
        const { node, player } = setup();
        player.queue.history = [track("H")];
        await player.queue.add([track("B"), track("C")]);

        await resumeByLibrary(node, [player]);

        expect(player.queue.current?.info.identifier).toBe("A");
        expect(player.queue.tracks.map((t) => t.info.identifier)).toEqual(["B", "C"]);
        expect(player.queue.history.map((t) => t.info.identifier)).toEqual(["H"]);
    });

    it("restores the voice, volume, filters, position and pause", async () => {
        const { node, player } = setup();
        player.volume = 40;
        player.paused = true;
        player.lastPosition = 30_000;
        player.filterManager.data = { timescale: { speed: 1.2 } };

        await resumeByLibrary(node, [player]);

        const sent = Object.assign({}, ...vi.mocked(node.updatePlayer).mock.calls.map(([data]) => data.playerOptions));
        expect(sent).toMatchObject({
            voice: { endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" },
            volume: 40,
            filters: { timescale: { speed: 1.2 } },
            position: 30_000,
            paused: true,
            track: { encoded: "enc-A" },
        });
    });

    it("resumes the other players when one fails", async () => {
        const { manager, node, players } = setup(3);
        const nodeError = vi.fn();
        manager.on(EventNames.NodeError, nodeError);
        vi.mocked(node.updatePlayer).mockRejectedValueOnce(new Error("rest down"));

        await resumeByLibrary(node, players);

        const resumed = vi.mocked(node.updatePlayer).mock.calls.filter(([data]) => data.playerOptions?.track);
        expect(resumed.map(([data]) => data.guildId)).toEqual(["guild-1", "guild-2"]);
        expect(nodeError).toHaveBeenCalledOnce();
    });

    it("sends nothing more for a player destroyed while it is resumed", async () => {
        const { node, player } = setup();
        vi.mocked(node.updatePlayer).mockImplementationOnce(async () => {
            await player.destroy();
            return null;
        });

        await resumeByLibrary(node, [player]);

        expect(node.updatePlayer).toHaveBeenCalledOnce();
    });

    it("keeps a song played while it resumes", async () => {
        const { node, player } = setup();
        const T = track("T");
        vi.mocked(node.updatePlayer).mockImplementationOnce(async () => {
            await player.play({ track: T });
            return null;
        });

        await resumeByLibrary(node, [player]);

        expect(player.queue.current).toBe(T);
    });

    it("does not restart a track stopped while it resumes", async () => {
        const { node, player } = setup();
        await player.queue.add(track("B"));
        vi.mocked(node.updatePlayer).mockImplementationOnce(async () => {
            await player.stop({ destroy: false });
            return null;
        });

        await resumeByLibrary(node, [player]);

        expect(vi.mocked(node.updatePlayer).mock.calls.some(([data]) => data.playerOptions?.track)).toBe(false);
        expect(player.queue.current).toBeNull();
        expect(player.queue.tracks.map((t) => t.info.identifier)).toEqual(["B"]);
    });

    it("can resume again when the node disconnects in the middle", async () => {
        const { node, player } = setup();
        player.lastPosition = 30_000;
        vi.mocked(node.updatePlayer).mockRestore();
        vi.mocked(node.rest.request).mockImplementationOnce(async () => {
            node.state = State.Idle;
            return null;
        });

        await resumeByLibrary(node, [player]);
        node.state = State.Connected;
        await resumeByLibrary(node, [player]);

        const played = vi
            .mocked(node.rest.request)
            .mock.calls.map(([options]) => options.body as Record<string, unknown>)
            .filter((body) => body?.track);
        expect(played).toEqual([expect.objectContaining({ position: 30_000, track: expect.objectContaining({ encoded: "enc-A" }) })]);
    });

    it("resumes several players at once, but not all of them", async () => {
        const { node, players } = setup(50);
        const seen = trackConcurrency(node);

        await resumeByLibrary(node, players);

        expect(seen.peak).toBe(10);
    });

    it("leaves a player alone when the bot moved it while it waited its turn", async () => {
        const { manager, node, players } = setup(20);
        const other = addTarget(manager);
        const last = players.at(-1)!;

        const resuming = resumeByLibrary(node, players);
        last.node = other;
        await resuming;

        expect(other.updatePlayer).not.toHaveBeenCalled();
    });

    it("sends nothing for a player destroyed while it waited its turn", async () => {
        const { node, players } = setup(20);
        const last = players.at(-1)!;

        const resuming = resumeByLibrary(node, players);
        await last.destroy();
        await resuming;

        expect(vi.mocked(node.updatePlayer).mock.calls.some(([data]) => data.guildId === last.guildId)).toBe(false);
    });
});

describe("moving players off a closed node", () => {
    it("moves several players at once, but not all of them", async () => {
        const { manager, node, players } = setup(50);
        const target = addTarget(manager);
        const seen = trackConcurrency(target);

        await onClose.call(node, 1006, "");

        expect(seen.peak).toBe(10);
        expect(players.every((player) => player.node === target)).toBe(true);
    });

    it("moves the other players when one fails", async () => {
        const { manager, node, players } = setup(20);
        const target = addTarget(manager);
        players[0]!.voice.reset();

        await onClose.call(node, 1006, "");

        expect(players.filter((player) => player.node !== target)).toEqual([players[0]]);
    });

    it.each([true, false])("keeps the volume and the filters (playing: %s)", async (playing) => {
        const { manager, node, player } = setup();
        const target = addTarget(manager);
        target.info!.filters = [FilterType.Timescale];
        player.volume = 40;
        player.filterManager.data = { timescale: { speed: 1.2 } };
        if (!playing) player.queue.current = null;

        await onClose.call(node, 1006, "");

        const sent = Object.assign({}, ...vi.mocked(target.updatePlayer).mock.calls.map(([data]) => data.playerOptions));
        expect(sent).toMatchObject({ volume: 40, filters: { timescale: { speed: 1.2 } } });
    });

    it("leaves the players still waiting on their node when the target disconnects", async () => {
        const { manager, node, players } = setup(20);
        const target = addTarget(manager);
        vi.mocked(target.updatePlayer).mockImplementation(async () => {
            target.state = State.Idle;
            return null;
        });

        await onClose.call(node, 1006, "");

        expect(players.filter((player) => player.node === node)).toEqual(players.slice(10));
        expect(players.every((player) => player.queue.current?.info.identifier === "A")).toBe(true);
    });

    it("skips a player destroyed while it waited its turn", async () => {
        const { manager, node, players } = setup(20);
        const target = addTarget(manager);
        const last = players.at(-1)!;

        const closing = onClose.call(node, 1006, "");
        await last.destroy();
        await closing;

        expect(last.node).toBe(node);
        expect(vi.mocked(target.updatePlayer).mock.calls.some(([data]) => data.guildId === last.guildId)).toBe(false);
    });

    it("leaves a player alone when the bot moved it while it waited its turn", async () => {
        const { manager, node, players } = setup(20);
        addTarget(manager);
        const other = createRealNode(manager, { id: "node-3" });
        other.stats = { players: 100, cpu: { systemLoad: 0 }, frameStats: null } as never;
        const last = players.at(-1)!;

        const closing = onClose.call(node, 1006, "");
        last.node = other;
        await closing;

        expect(last.node).toBe(other);
    });
});
