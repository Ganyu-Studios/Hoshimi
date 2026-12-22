import { DebugLevels, EventNames } from "../../types/Manager";
import type { LavalinkPlayerVoice } from "../../types/Player";
import type { LavalinkPlayer } from "../../types/Rest";
import type { NodeStructure, PlayerStructure, TrackStructure } from "../../types/Structures";
import { settlePlayers } from "../functions/player";
import { isTakenOver } from "./player";

/**
 *
 * Resumes players by library. The default handler for {@link NodeSessionOptions.byLibrary}; exported
 * so a custom `resumeFn` can reuse or wrap it.
 * @param {NodeStructure} node The node that is resuming the players.
 * @param {PlayerStructure[]} players The players to be resumed.
 * @returns {Promise<void>}
 */
export async function resumeByLibrary(node: NodeStructure, players: PlayerStructure[]): Promise<void> {
    node.nodeManager.manager.debug(DebugLevels.Node, `[Socket] -> [${node.id}]: Resuming session by library...`);

    await settlePlayers(players, async (player): Promise<void> => {
        // The bot can move a player while it waits for its turn.
        if (player.node !== node) return;

        try {
            if (await player.data.get("internal_nodeChange")) return;

            if (!player.isPlaying() && !player.queue.totalSize) {
                node.nodeManager.manager.debug(
                    DebugLevels.Node,
                    `[Player] -> [Resume] Destroyed player for guild ${player.guildId} due to empty queue.`,
                );
                await player.destroy();
                return;
            }

            const track: TrackStructure | null = player.queue.current;

            const voice: LavalinkPlayerVoice | null = player.voice.toNode();
            if (!voice) {
                node.nodeManager.manager.debug(
                    DebugLevels.Node,
                    `[Player] -> [Resume] Skipping guild ${player.guildId} because voice data is incomplete.`,
                );

                return;
            }

            const remote: LavalinkPlayer | null = await player.updatePlayer({ playerOptions: { voice, volume: player.volume } });
            await player.connect();

            const isResumable: boolean = !!track && !(await isTakenOver.call(player, track, "the resume"));

            // A move() during the requests above plays the track on the new node itself.
            if (player.node !== node || (await player.data.get("internal_nodeChange"))) return;

            // A command that reached the new session first has already started a track there.
            if (track && isResumable && !remote?.track)
                await player.play({
                    track,
                    // A play() that reached the new session first is left alone.
                    noReplace: true,
                    position: player.lastPosition,
                    paused: player.paused,
                });

            await player.filterManager.apply();
        } catch (error) {
            node.nodeManager.manager.emit(EventNames.NodeError, node, error);
        }

        node.nodeManager.manager.debug(
            DebugLevels.Node,
            `[Player] -> [Resume] Resumed player for guild ${player.guildId} using the library.`,
        );
    });
}
