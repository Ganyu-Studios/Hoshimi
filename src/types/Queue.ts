import type { QueueStorageAdapter } from "../classes/storage/adapters/QueueAdapter";
import type { TrackRequester, TrackResolvableStructure } from "../classes/Track";
import type { Awaitable } from "./Manager";
import type { LavalinkTrack } from "./Node";
import type { PlayerStructure } from "./Structures";

/**
 * The queue options.
 */
export interface HoshimiQueueOptions {
    /**
     * The maximum amount of tracks that can be saved in the queue.
     * @type {number}
     * @default 25
     */
    maxHistory?: number;
    /**
     *
     * The function to use for autoplay. It runs when the queue ends: add tracks to the queue and the first
     * one plays, or call `player.play()` yourself.
     *
     * It runs inside the handling of the player's track end, and the player's events are handled one at a
     * time, so the next event of this player waits until it returns. Do not await an event of the same
     * player in here (a `trackStart`, for one): it cannot arrive before the function returns, and the
     * function never would.
     * @param {Player} player The player.
     * @param {TrackResolvableStructure | null} lastTrack The last track played.
     */
    autoplayFn?(player: PlayerStructure, lastTrack: TrackResolvableStructure | null): Awaitable<void>;
    /**
     * Enable the auto play for the queue. (By default, only supports `youtube` and `spotify`, add more with your own function)
     * @type {boolean}
     * @default false
     */
    autoPlay?: boolean;
    /**
     * How long before the end of a track the next one is resolved, in milliseconds, so it starts without a
     * pause. Checked when the node reports the position, every 5 seconds by default. Set to 0 to disable.
     * @type {number}
     * @default 0
     */
    resolveAhead?: number;
    /**
     * The storage manager to use for the queue.
     * @type {QueueStorageAdapter}
     * @default {QueueMemoryStorage}
     */
    storage?: QueueStorageAdapter;
}

/**
 * The sync options for the queue.
 */
export interface SyncOptions {
    /**
     * Whether to override the current queue with the stored one.
     * @type {boolean}
     * @default true
     */
    override?: boolean;
    /**
     * Whether to sync the current track.
     * @type {boolean}
     * @default false
     */
    syncCurrent?: boolean;
}

/**
 * The type for any lavalink track, including partial and unresolved tracks.
 */
export interface TrackJSON extends LavalinkTrack {
    requester: TrackRequester;
}

/**
 * The queue json.
 */
export interface QueueJSON {
    /**
     * The tracks of the queue.
     * @type {TrackJSON[]}
     */
    tracks: TrackJSON[];
    /**
     * The previous tracks of the queue.
     * @type {TrackJSON[]}
     */
    history: TrackJSON[];
    /**
     * The current track of the queue.
     * @type {TrackJSON | null}
     */
    current: TrackJSON | null;
}
