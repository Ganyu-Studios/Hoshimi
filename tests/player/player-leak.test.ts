import { afterEach, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { PlayerEventType } from "../../src/types/Player";
import { Structures } from "../../src/types/Structures";
import { onMessage } from "../../src/util/events/websocket";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer } from "../helpers";

afterEach(() => {
    vi.useRealTimers();
});

it("leaves no players, stored queues, timers or listeners behind after 1,000 players are destroyed", async () => {
    vi.useFakeTimers();

    const manager = createRealManager();
    const node = createRealNode(manager);
    const listeners = (): number => Object.values(EventNames).reduce((total, name) => total + manager.listenerCount(name), 0);
    const before = listeners();
    const guilds = Array.from({ length: 1_000 }, (_, index) => `guild-${index}`);

    for (const guildId of guilds) {
        const player = createRealPlayer(manager, { guildId });
        await player.connect();
        await player.queue.add([Structures.Track(createMockTrackData(), {}), Structures.Track(createMockTrackData(), {})]);
        await player.play();
        await onMessage.call(
            node,
            JSON.stringify({ op: "event", type: PlayerEventType.TrackStart, guildId, track: createMockTrackData() }),
        );
    }
    expect(manager.players.size).toBe(1_000);

    await Promise.all(guilds.map((guildId) => manager.getPlayer(guildId)?.destroy()));

    const { storage } = manager.options.queueOptions;
    expect(manager.players.size).toBe(0);
    expect(guilds.filter((guildId) => storage.has(guildId))).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    expect(listeners()).toBe(before);
});
