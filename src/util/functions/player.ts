import { DebugLevels } from "../../types/Manager";
import type { PlayerScope } from "../../types/Player";
import type { UpdatePlayerInfo } from "../../types/Rest";
import type { NodeStructure, PlayerStructure, TrackStructure } from "../../types/Structures";

/**
 *
 * Apply an incoming player update to the local player state.
 * @param {NodeStructure} node The node the update came from.
 * @param {Partial<UpdatePlayerInfo>} data The data to apply.
 * @returns {void}
 */
export function updatePlayerState(node: NodeStructure, data: Partial<UpdatePlayerInfo>): void {
    if (
        typeof data === "object" &&
        typeof data.playerOptions === "object" &&
        typeof data.guildId === "string" &&
        Object.keys(data.playerOptions).length > 0
    ) {
        const player: PlayerStructure | undefined = node.nodeManager.manager.playerManager.get(data.guildId);
        if (!player) return;

        if (typeof data.playerOptions.voice === "object") player.voice.patch(data.playerOptions.voice);
        if (typeof data.playerOptions.paused === "boolean") {
            player.paused = data.playerOptions.paused;
            player.playing = !data.playerOptions.paused;
        } else if (data.playerOptions.track) {
            // The node resumes a paused player when it gets a new track.
            player.paused = false;
        }

        if (typeof data.playerOptions.volume === "number") player.volume = data.playerOptions.volume;
        if (typeof data.playerOptions.position === "number") {
            player.lastPosition = data.playerOptions.position;
            player.lastPositionUpdate = Date.now();
        }

        if (typeof data.playerOptions.filters === "object") {
            Object.assign(player.filterManager.data, data.playerOptions.filters);
        }
    }
}

/**
 * The tracks that ended on their node and have not been played again.
 * @type {WeakSet<TrackStructure>}
 */
export const endedTracks: WeakSet<TrackStructure> = new WeakSet();

/**
 * A call to `play()`.
 */
export interface PlayAttempt {
    /**
     * How many calls the player got, this one included. Tells a `play()` of the bot from the one of a handler.
     * @type {number}
     */
    count: number;
    /**
     * Whether the node took the track.
     * @type {boolean}
     */
    isAccepted: boolean;
}

/**
 * The last call to `play()` of each player.
 * @type {WeakMap<PlayerStructure, PlayAttempt>}
 */
const playAttempts: WeakMap<PlayerStructure, PlayAttempt> = new WeakMap();

/**
 *
 * Get the last call to `play()` of a player.
 * @param {PlayerStructure} player The player.
 * @returns {PlayAttempt} The last call.
 */
export function getPlayAttempt(player: PlayerStructure): PlayAttempt {
    return playAttempts.get(player) ?? { count: 0, isAccepted: false };
}

/**
 *
 * Record a new call to `play()` of a player.
 * @param {PlayerStructure} player The player.
 * @returns {PlayAttempt} The new call.
 */
export function startPlayAttempt(player: PlayerStructure): PlayAttempt {
    const attempt: PlayAttempt = { count: getPlayAttempt(player).count + 1, isAccepted: false };
    playAttempts.set(player, attempt);

    return attempt;
}

/**
 *
 * Whether a payload dispatched to this player should be dropped because the player is gone, or on
 * its way out.
 *
 * {@link PlayerStructure.destroy} unregisters the player only after awaiting the node, so both
 * Lavalink and the gateway keep delivering payloads for a player that is already tearing down: the
 * REST delete makes the track stop, and the resulting event lands while that request is still
 * pending. Handling it would advance and re-persist a queue that has just been thrown away.
 * @param {PlayerStructure} player The player the payload was dispatched to.
 * @param {PlayerScope} scope The subsystem handling the payload, for the debug line.
 * @returns {boolean} Whether the payload should be ignored.
 */
export function isPlayerGone(player: PlayerStructure, scope: PlayerScope): boolean {
    if (!player.destroyed) return false;

    player.manager.debug(
        DebugLevels.Player,
        `[Player] -> [${scope}] Player for guild: ${player.guildId} is destroyed, skipping ${scope} handling.`,
    );

    return true;
}

/**
 * The most players that are moved or resumed at the same time.
 * @type {number}
 */
const PlayerConcurrency: number = 10;

/**
 *
 * Run a task for every player, a few at a time. A failed task does not stop the others.
 * @param {PlayerStructure[]} players The players to run the task for.
 * @param {(player: PlayerStructure) => Promise<void>} task The task to run.
 * @returns {Promise<PromiseSettledResult<void>[]>} The result of each task, in the order they finished.
 */
export async function settlePlayers(
    players: PlayerStructure[],
    task: (player: PlayerStructure) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> {
    const results: PromiseSettledResult<void>[] = [];
    const pending = players.values();

    const worker = async (): Promise<void> => {
        for (const player of pending) results.push(...(await Promise.allSettled([task(player)])));
    };

    await Promise.all(Array.from({ length: PlayerConcurrency }, worker));

    return results;
}
