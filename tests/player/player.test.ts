import { afterEach, describe, expect, it, vi } from "vitest";
import { PlayerError } from "../../src/classes/Errors";
import { EventNames } from "../../src/types/Manager";
import { LoopMode, PlayerEventType } from "../../src/types/Player";
import { onMessage } from "../../src/util/events/websocket";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer, setupPlayer, track } from "../helpers";

afterEach(() => vi.useRealTimers());

describe("Player", () => {
    it("starts idle", () => {
        const manager = createRealManager();
        createRealNode(manager);

        expect(createRealPlayer(manager).isIdle()).toBe(true);
    });

    it("knows whether it is playing, paused or idle", () => {
        const { player } = setupPlayer();
        const state = () => [player.isPlaying(), player.isPaused(), player.isIdle()];

        expect(state()).toEqual([true, false, false]);
        Object.assign(player, { playing: false, paused: true });
        expect(state()).toEqual([false, true, false]);
        player.paused = false;
        expect(state()).toEqual([false, false, true]);
    });

    it("setLoop refuses an unknown mode", () => {
        const { player } = setupPlayer();

        expect(player.setLoop(LoopMode.Queue).loop).toBe(LoopMode.Queue);
        expect(() => player.setLoop(999 as never)).toThrow(PlayerError);
    });

    it("setPaused stops the position where it is and goes on from there", async () => {
        vi.useFakeTimers();
        const { player, A, listen } = setupPlayer();
        const [paused, resumed] = [listen(EventNames.PlayerPaused), listen(EventNames.PlayerResumed)];
        Object.assign(player, { lastPosition: 10_000, lastPositionUpdate: Date.now() });
        vi.advanceTimersByTime(3_000);

        await player.setPaused(true);
        vi.advanceTimersByTime(5_000);
        expect(player.position).toBe(13_000);

        await player.setPaused(false);
        vi.advanceTimersByTime(1_000);
        expect(player.position).toBe(14_000);
        expect([paused.mock.calls, resumed.mock.calls]).toEqual([[[player, A]], [[player, A]]]);
    });

    it.each([
        [60_000, 60_000],
        [-5, 0],
        [999_999, 180_000],
    ])("seek to %i goes to %i", async (position, expected) => {
        const { node, player } = setupPlayer();
        await player.seek(position);

        expect(node.updatePlayer).toHaveBeenCalledExactlyOnceWith({ guildId: "guild-1", playerOptions: { position: expected } });
        expect(player.lastPosition).toBe(expected);
    });

    it.each([
        [50.4, 50],
        [5_000, 1_000],
    ])("setVolume to %f sets %i", async (volume, expected) => {
        const { node, player } = setupPlayer();
        await player.setVolume(volume);

        expect(node.updatePlayer).toHaveBeenCalledExactlyOnceWith({ guildId: "guild-1", playerOptions: { volume: expected } });
        expect(player.volume).toBe(expected);
    });

    it("refuses values that are not a number, and a seek without a track", async () => {
        const { player } = setupPlayer();

        await expect(player.seek(Number.NaN)).rejects.toThrow(PlayerError);
        await expect(player.setVolume(Number.NaN)).rejects.toThrow(PlayerError);
        await expect(player.setVolume(-1)).rejects.toThrow(PlayerError);
        player.queue.current = null;
        await expect(player.seek(1)).rejects.toThrow("No track");
    });

    it("play sends noReplace as an option of the request, not as one of the player", async () => {
        const { node, player } = setupPlayer();
        const { encoded, userData } = track("T");
        await player.play({ track: track("T"), noReplace: true, paused: true });

        expect(node.updatePlayer).toHaveBeenCalledExactlyOnceWith({
            guildId: "guild-1",
            noReplace: true,
            playerOptions: { paused: true, position: 0, track: { encoded, userData: { ...userData, requester: {} } } },
        });
    });

    it("searches on its own node", async () => {
        const { manager, node, player } = setupPlayer();
        const search = vi.spyOn(manager, "search");
        await player.search({ query: "hello", requester: {} });

        expect(search).toHaveBeenCalledWith({ query: "hello", node, requester: {} });
    });

    it("has data of its own", async () => {
        const { manager, player } = setupPlayer();
        await player.data.set("key", "value");

        expect(await player.data.get("key")).toBe("value");
        expect(await createRealPlayer(manager, { guildId: "guild-2" }).data.get("key")).toBeUndefined();
    });
});

/**
 * The node and Discord go on talking while `destroy()` waits for the node to delete the player, which is
 * still registered in the manager by then.
 */
describe("a player that is being destroyed", () => {
    it.each([
        ["the end of its track", ({ end }: ReturnType<typeof setupPlayer>) => end()],
        [
            "the start of its track",
            ({ A, send }: ReturnType<typeof setupPlayer>) => send(PlayerEventType.TrackStart, { track: A.toJSON() }),
        ],
        [
            "a voice update",
            ({ manager, player }: ReturnType<typeof setupPlayer>) =>
                manager.updateVoiceState({
                    t: "VOICE_STATE_UPDATE",
                    d: { guild_id: player.guildId, user_id: manager.options.client.id, session_id: "late", channel_id: "voice-1" },
                } as never),
        ],
    ])("ignores %s", async (_, event) => {
        const autoplayFn = vi.fn();
        const context = setupPlayer({ queueOptions: { autoPlay: true, autoplayFn } });
        const { manager, node, player } = context;
        const { storage } = player.queue.utils;
        manager.ready = true;
        player.queue.tracks = [];
        await player.queue.utils.save();
        expect(await storage.has(player.guildId)).toBe(true);

        const patch = vi.spyOn(player.voice, "patch");
        vi.mocked(node.destroyPlayer).mockImplementation(async () => {
            expect(manager.playerManager.get(player.guildId)).toBe(player);
            await event(context);
        });
        await player.destroy();

        expect(node.destroyPlayer).toHaveBeenCalledOnce();
        expect(await storage.has(player.guildId)).toBe(false);
        expect(autoplayFn).not.toHaveBeenCalled();
        expect(patch).not.toHaveBeenCalled();
    });

    it("stays in the channel with disconnect: false", async () => {
        const { manager, player } = setupPlayer();
        await player.destroy({ disconnect: false });

        expect(manager.options.sendPayload).not.toHaveBeenCalled();
        expect(player.destroyed).toBe(true);
    });

    it("saves the queue on the same event while it is alive", async () => {
        const { player, A, send } = setupPlayer();
        await send(PlayerEventType.TrackStart, { track: A.toJSON() });

        expect(await player.queue.utils.storage.has(player.guildId)).toBe(true);
    });

    it("sends no more updates, which would create the player on the node again", async () => {
        const { node, player } = setupPlayer();
        await player.destroy();
        vi.mocked(node.updatePlayer).mockClear();
        await player.setVolume(50);
        await player.setPaused(true);

        expect(node.updatePlayer).not.toHaveBeenCalled();
    });

    it("leaves nothing behind, with 1,000 players", async () => {
        vi.useFakeTimers();
        const manager = createRealManager();
        const node = createRealNode(manager);
        const listeners = (): number => Object.values(EventNames).reduce((total, name) => total + manager.listenerCount(name), 0);
        const before = listeners();
        const guilds = Array.from({ length: 1_000 }, (_, index) => `guild-${index}`);

        for (const guildId of guilds) {
            const player = createRealPlayer(manager, { guildId });
            await player.connect();
            await player.queue.add([track("A"), track("B")]);
            await player.play();
            const start = { op: "event", type: PlayerEventType.TrackStart, guildId, track: createMockTrackData() };
            await onMessage.call(node, JSON.stringify(start));
        }
        expect(manager.players.size).toBe(1_000);

        await Promise.all(guilds.map((guildId) => manager.playerManager.get(guildId)?.destroy()));

        const { storage } = manager.options.queueOptions;
        expect(manager.players.size).toBe(0);
        expect(guilds.filter((guildId) => storage.has(guildId))).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
        expect(listeners()).toBe(before);
    });
});
