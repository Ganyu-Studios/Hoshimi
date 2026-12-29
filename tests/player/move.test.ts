import { afterEach, describe, expect, it, vi } from "vitest";
import { PlayerError } from "../../src/classes/Errors";
import { FilterType } from "../../src/types/Filters";
import { SourceNames, State } from "../../src/types/Node";
import type { NodeStructure } from "../../src/types/Structures";
import { onClose } from "../../src/util/events/websocket";
import { createRealNode, createRealPlayer, setupPlayer, track } from "../helpers";

const voice = { endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" };

/** Players in a channel on a first node, and a second node to move them to. */
const setup = (amount = 1) => {
    const context = setupPlayer({ nodeOptions: { moveOptions: { move: true } } });
    const { manager, node } = context;
    vi.spyOn(node, "reconnect").mockImplementation(() => {});

    const others = Array.from({ length: amount - 1 }, (_, index) => createRealPlayer(manager, { guildId: `other-${index}` }));
    const players = [context.player, ...others];
    for (const player of players) {
        player.voice.patch(voice);
        player.connected = true;
        player.queue.current = track("A");
    }

    const target = createRealNode(manager, { id: "node-2" });
    target.info = { sourceManagers: [SourceNames.Youtube], plugins: [], filters: [FilterType.Timescale] } as never;

    return { ...context, players, last: players.at(-1)!, target };
};

/** What a node was told about its players, all together. */
const sent = (node: NodeStructure) => Object.assign({}, ...vi.mocked(node.updatePlayer).mock.calls.map(([data]) => data.playerOptions));

afterEach(() => vi.useRealTimers());

describe("move", () => {
    it.each([
        ["playing", false],
        ["paused", true],
    ])("goes on where a player that is %s was, not where the old node last reported it", async (_, paused) => {
        vi.useFakeTimers();
        const { player, target } = setup();
        Object.assign(player, { lastPosition: 10_000, lastPositionUpdate: Date.now() });
        vi.advanceTimersByTime(5_000);
        if (paused) {
            await player.setPaused(true);
            // The request, which is not really sent here, sets it.
            player.paused = true;
            vi.advanceTimersByTime(5_000);
        }
        await player.move("node-2");

        expect(player.node).toBe(target);
        expect(sent(target)).toMatchObject({ voice, position: 15_000, paused, track: { encoded: "enc-A" } });
    });

    // The end of a track is ignored during a move, so the queue would stop for good.
    it("is over after it fails", async () => {
        const { player, B, target, end } = setup();
        vi.mocked(target.updatePlayer).mockRejectedValueOnce(new Error("rest down"));
        await expect(player.move("node-2")).rejects.toThrow("rest down");
        await end();

        expect(player.queue.current).toBe(B);
    });

    it.each<[string, (context: ReturnType<typeof setup>) => unknown, string]>([
        ["does not exist", ({ manager }) => manager.nodeManager.delete("node-2"), "not found"],
        ["sent no info yet", ({ target }) => (target.info = null), "info not available"],
        ["is not connected", ({ target }) => (target.state = State.Idle), "not connected"],
        ["does not have the source of a track", ({ target }) => (target.info!.sourceManagers = []), "missing source managers for: youtube"],
        ["cannot get the voice of the player", ({ player }) => player.voice.reset(), "voice connection data is incomplete"],
    ])("refuses a node that %s", async (_, change, message) => {
        const context = setup();
        change(context);
        const moved = context.player.move("node-2");

        await expect(moved).rejects.toThrow(PlayerError);
        await expect(moved).rejects.toThrow(message);
        expect(context.player.node).toBe(context.node);
    });
});

describe("the players of a node that closes", () => {
    it("move several at once, but not all of them", async () => {
        const { node, players, target } = setup(50);
        let [active, peak] = [0, 0];
        vi.mocked(target.updatePlayer).mockImplementation(async () => {
            peak = Math.max(peak, ++active);
            await new Promise(setImmediate);
            active--;
            return null;
        });
        await onClose.call(node, 1006, "");

        expect(peak).toBe(10);
        expect(players.every((player) => player.node === target)).toBe(true);
    });

    it("move even when one of them fails", async () => {
        const { node, players, target } = setup(20);
        players[0]!.voice.reset();
        await onClose.call(node, 1006, "");

        expect(players.filter((player) => player.node !== target)).toEqual([players[0]]);
    });

    it.each([true, false])("keep their volume and filters (playing: %s)", async (playing) => {
        const { node, player, target } = setup();
        player.volume = 40;
        player.filterManager.data = { timescale: { speed: 1.2 } };
        if (!playing) player.queue.current = null;
        await onClose.call(node, 1006, "");

        expect(sent(target)).toMatchObject({ volume: 40, filters: { timescale: { speed: 1.2 } } });
    });

    it("stay when the other node disconnects before their turn", async () => {
        const { node, players, target } = setup(20);
        vi.mocked(target.updatePlayer).mockImplementation(async () => {
            target.state = State.Idle;
            return null;
        });
        await onClose.call(node, 1006, "");

        expect(players.filter((player) => player.node === node)).toEqual(players.slice(10));
        expect(players.every((player) => player.queue.current?.info.title === "A")).toBe(true);
    });

    it("are left alone when they are destroyed before their turn", async () => {
        const { node, last, target } = setup(20);
        const closing = onClose.call(node, 1006, "");
        await last.destroy();
        await closing;

        expect(last.node).toBe(node);
        expect(vi.mocked(target.updatePlayer).mock.calls.some(([data]) => data.guildId === last.guildId)).toBe(false);
    });

    it("are left alone when the bot moves them before their turn", async () => {
        const { manager, node, last } = setup(20);
        const other = createRealNode(manager, { id: "node-3" });
        other.stats = { players: 100, cpu: { systemLoad: 0 }, frameStats: null } as never;
        const closing = onClose.call(node, 1006, "");
        last.node = other;
        await closing;

        expect(last.node).toBe(other);
    });
});
