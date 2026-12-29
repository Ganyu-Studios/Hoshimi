import { DebugLevels, EventNames, type NodeIdentifier } from "../../types/Manager";
import type { PlayerOptions, PlayerSnapshot } from "../../types/Player";
import { type PlayerStructure, Structures } from "../../types/Structures";
import { Collection } from "../../util/collection";
import { ManagerError } from "../Errors";
import type { Hoshimi } from "../Hoshimi";

/**
 * Class representing a player manager.
 * @class PlayerManager
 */
export class PlayerManager {
    /**
     * The manager for the players.
     * @type {Hoshimi}
     * @readonly
     */
    readonly manager: Hoshimi;

    /**
     * The players of the manager, by guild id.
     * @type {Collection<string, PlayerStructure>}
     * @readonly
     */
    readonly players: Collection<string, PlayerStructure> = new Collection<string, PlayerStructure>();

    /**
     *
     * The constructor for the player manager.
     * @param {Hoshimi} manager The manager for the players.
     */
    constructor(manager: Hoshimi) {
        this.manager = manager;
    }

    /**
     *
     * Get the player of a guild.
     * @param {string} guildId The guild id of the player.
     * @returns {PlayerStructure | undefined} The player, or undefined if the guild has none.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * if (player) console.log(player.guildId); // guildId
     * ```
     */
    public get(guildId: string): PlayerStructure | undefined {
        return this.players.get(guildId);
    }

    /**
     *
     * Get the players that use a node.
     * @param {NodeIdentifier} node The node or node id.
     * @returns {PlayerStructure[]} The players of the node.
     * @example
     * ```ts
     * const players = manager.playerManager.getByNode("node1");
     * console.log(players.length); // the players on node1
     * ```
     */
    public getByNode(node: NodeIdentifier): PlayerStructure[] {
        const id: string = typeof node === "string" ? node : node.id;
        return this.players.filter((player): boolean => player.node.id === id);
    }

    /**
     *
     * Create a new player, or get the one the guild already has.
     * @param {PlayerOptions} options The options for the player.
     * @returns {PlayerStructure} The player.
     * @example
     * ```ts
     * const player = manager.playerManager.create({
     * 	guildId: "guildId",
     * 	voiceId: "voiceId",
     * });
     *
     * await player.connect();
     * await player.play({ track });
     * ```
     */
    public create(options: PlayerOptions): PlayerStructure {
        const oldPlayer: PlayerStructure | undefined = this.get(options.guildId);
        if (oldPlayer) return oldPlayer;

        const player: PlayerStructure = Structures.Player(this.manager, options);

        this.players.set(options.guildId, player);
        this.manager.emit(EventNames.PlayerCreate, player);

        return player;
    }

    /**
     *
     * Forget the player of a guild. It is not removed from its node, use `player.destroy()` for that.
     * @param {string} guildId The guild id of the player.
     * @returns {boolean} If the player was deleted.
     * @example
     * ```ts
     * manager.playerManager.delete("guildId"); // true if the guild had a player
     * ```
     */
    public delete(guildId: string): boolean {
        return this.players.delete(guildId);
    }

    /**
     *
     * Rebuild a player from {@link Player.snapshot}: it joins the voice channel and goes on where it was.
     * @param {PlayerSnapshot} snapshot The snapshot to restore.
     * @param {Pick<PlayerOptions, "node">} [options={}] The node to use, the least used one by default.
     * @returns {Promise<PlayerStructure>} The restored player.
     * @throws {ManagerError} If the format is unknown, or the guild already has a player.
     * @example
     * ```ts
     * const snapshot = JSON.parse(await readFile("player.json", "utf8"));
     * const player = await manager.playerManager.restore(snapshot);
     * ```
     */
    public async restore(snapshot: PlayerSnapshot, options: Pick<PlayerOptions, "node"> = {}): Promise<PlayerStructure> {
        if (snapshot.version !== 1) throw new ManagerError(`Unknown player snapshot version: ${snapshot.version}`);

        const { guildId, voiceId, textId, selfDeaf, selfMute, volume, loop, paused, position, filters, queue } = snapshot;
        if (this.get(guildId)) throw new ManagerError(`There is already a player for guild: ${guildId}`);

        const player: PlayerStructure = this.create({ ...options, guildId, voiceId, textId, selfDeaf, selfMute, volume });

        try {
            player.setLoop(loop);
            player.filterManager.data = structuredClone(filters);
            for (const band of filters.equalizer ?? []) player.filterManager.bands[band.band] = { ...band };

            await this.manager.options.queueOptions.storage.set(guildId, queue);
            await player.queue.utils.sync({ syncCurrent: true });

            await player.connect();
            await player.updatePlayer({ playerOptions: { volume, filters } });

            const { current } = player.queue;
            if (current) await player.play({ track: current, position, paused, noReplace: true });
        } catch (error) {
            await player.destroy();
            throw error;
        }

        this.manager.debug(DebugLevels.Manager, `[Manager] -> [Restore] Restored the player for guild: ${guildId}`);

        return player;
    }
}
