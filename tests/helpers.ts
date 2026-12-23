import { vi } from "vitest";
import { Hoshimi } from "../src/classes/Hoshimi";
import { UnresolvedTrack } from "../src/classes/Track";
import type { EventNames, HoshimiOptions } from "../src/types/Manager";
import type { NodeOptions } from "../src/types/Node";
import { OpCodes, SourceNames, State } from "../src/types/Node";
import { PlayerEventType, type PlayerOptions, TrackEndReason } from "../src/types/Player";
import { type PlayerStructure, Structures, type TrackStructure } from "../src/types/Structures";
import { trackEnd } from "../src/util/events/player";
import { onMessage } from "../src/util/events/websocket";

export function createRealManager(overrides?: Partial<HoshimiOptions>) {
    const sendPayload = vi.fn().mockResolvedValue(undefined);
    const manager = new Hoshimi({
        sendPayload,
        nodes: [{ host: "localhost", port: 2333, password: "pass", id: "node-1", retryAmount: 0 }],
        ...overrides,
    } as HoshimiOptions);
    return manager;
}

export function createRealNode(manager: Hoshimi, options?: Partial<NodeOptions>) {
    const node = manager.nodeManager.create({
        host: "localhost",
        port: 2333,
        password: "pass",
        id: "node-1",
        retryAmount: 0,
        ...options,
    });

    node.state = State.Connected;
    node.sessionId = "session-1";

    vi.spyOn(node.rest, "request").mockResolvedValue(null);
    vi.spyOn(node, "updatePlayer").mockResolvedValue(null);
    vi.spyOn(node, "destroyPlayer").mockImplementation(async () => {});
    vi.spyOn(node, "stopPlayer").mockResolvedValue(null);

    return node;
}

export function createRealPlayer(manager: Hoshimi, overrides?: Partial<PlayerOptions>) {
    if (!manager.nodeManager.nodes.some((n) => n.state === State.Connected)) {
        createRealNode(manager);
    }

    const player = manager.playerManager.create({
        guildId: "guild-1",
        voiceId: "voice-1",
        ...overrides,
    });

    return player;
}

/**
 *
 * Creates a mock track data object for testing purposes.
 * @param {Record<string, unknown>} [overrides] Optional overrides for the mock track data properties.
 * @returns {Object} A mock track data object with default properties, merged with any provided overrides.
 */
export function createMockTrackData(overrides?: Record<string, unknown>) {
    const overrideInfo = (overrides?.info as Record<string, unknown>) ?? {};
    const { info: _unused, ...restOverrides } = overrides ?? {};

    return {
        encoded: "encoded-track",
        info: {
            identifier: "track-id",
            title: "Track Title",
            author: "Artist",
            length: 180000,
            artworkUrl: null,
            uri: "https://example.com/track",
            sourceName: SourceNames.Youtube,
            isSeekable: true,
            isStream: false,
            isrc: null,
            position: 0,
            ...overrideInfo,
        },
        pluginInfo: {},
        userData: {},
        ...restOverrides,
    };
}

/** A track with one name for its id, its title and its encoded data. */
export const track = (id: string, info: object = {}): TrackStructure =>
    Structures.Track(createMockTrackData({ encoded: `enc-${id}`, info: { identifier: id, title: id, ...info } }), {});

/** A track that is searched by its title when it plays. */
export const unresolved = (title: string): UnresolvedTrack => new UnresolvedTrack({ info: { title } } as never, { id: "user" } as never);

/** The titles of the queued tracks of a player, or of any other list of tracks. */
export const titles = (of: PlayerStructure | PlayerStructure["queue"]["tracks"]): string[] =>
    (Array.isArray(of) ? of : of.queue.tracks).map(({ info }) => info.title);

/** A player that is playing the track `A` with `B` queued, on a node that accepts everything. */
export function setupPlayer(options?: Partial<HoshimiOptions>) {
    const manager = createRealManager(options);
    const node = createRealNode(manager);
    const player = createRealPlayer(manager);
    vi.mocked(node.stopPlayer).mockResolvedValue({} as never);

    const [A, B] = [track("A"), track("B")];
    player.queue.current = A;
    player.queue.tracks = [B];
    player.playing = true;

    /** Counts an event of the manager. */
    const listen = (event: EventNames) => {
        const listener = vi.fn();
        manager.on(event, listener);
        return listener;
    };

    /** Sends an event as the node does, in the order of its messages. */
    const send = (type: PlayerEventType | string, data: object = {}, guildId = player.guildId): Promise<void> =>
        onMessage.call(node, JSON.stringify({ op: OpCodes.Event, guildId, type, ...data }));

    /** Ends a track without waiting for the handlers that run before. */
    const end = (ended: TrackStructure = A, reason = TrackEndReason.Finished): Promise<void> =>
        trackEnd.call(player, {
            op: OpCodes.Event,
            guildId: player.guildId,
            type: PlayerEventType.TrackEnd,
            track: ended,
            reason,
        } as never);

    /** Makes each write to the storage slow, like one to Redis, and runs a command during the first one. */
    const duringSave = (command: () => Promise<unknown> = async () => {}): (() => Promise<unknown>) => {
        const { storage } = player.queue.utils;
        const set = storage.set.bind(storage);
        let hasRun = false;
        let running: Promise<unknown> = Promise.reject(new Error("Nothing was saved"));
        running.catch(() => {});
        vi.spyOn(storage, "set").mockImplementation(async (key, value) => {
            // The command can save too, so this is set before it runs.
            if (!hasRun) {
                hasRun = true;
                running = command();
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
            return set(key, value);
        });
        return () => running;
    };

    return { manager, node, player, A, B, listen, send, end, duringSave };
}
