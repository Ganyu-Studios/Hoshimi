import {
    type ChannelDelete,
    type ChannelDeletePacket,
    type ClientInfo,
    DebugLevels,
    DestroyReasons,
    EventNames,
    type HoshimiEvents,
    type HoshimiMetric,
    type HoshimiOptions,
    type QueryResult,
    type RequiredHoshimiOptions,
    type SearchOptions,
    type VoicePacket,
    type VoiceServer,
    type VoiceState,
} from "../types/Manager";
import { type LavalinkSearchResponse, LoadType, State } from "../types/Node";
import { type LavalinkPlayerVoice, type PlayerOptions, PlayerScope, type PlayerSnapshot } from "../types/Player";
import { type NodeManagerStructure, type NodeStructure, type PlayerStructure, Structures, type TrackStructure } from "../types/Structures";
import { Collection } from "../util/collection";
import { HoshimiDefaultOptions } from "../util/constants";
import { TypedEmitter } from "../util/emitter";
import { isPlainObject, isPlayerGone, mergeDefault } from "../util/functions/utils";
import { Validations } from "../util/functions/validations";
import { ManagerError, OptionError } from "./Errors";
import { QueueMemoryStorage } from "./storage/QueueMemory";
import { createSearchMemory } from "./storage/SearchMemory";

/**
 * The packet type for the manager.
 */
type GatewayPackets = VoicePacket | VoiceServer | VoiceState | ChannelDeletePacket;

/**
 * A lazy debug message: a thunk that builds the string only when a debug listener is attached.
 */
type DebugMessageFunction = () => string;

/**
 * Class representing the Hoshimi manager.
 * @class Hoshimi
 * @extends {TypedEmitter<HoshimiEvents>}
 * @example
 * ```ts
 * import { Hoshimi, SearchSources } from "hoshimi";
 *
 * const manager = new Hoshimi({ // or via createHoshimi() function
 *  sendPayload: async (guildId, payload) => {
 *      const guild = await <Client>.guilds.fetch(guildId);
 *      if (!guild) return;
 *
 *      await guild.shard.send(payload); // Adjust this line based on your library's method to send payloads
 *  },
 * 	nodes: [
 * 		{
 * 			host: "localhost",
 * 			port: 2333,
 *          password: "youshallnotpass",
 * 			secure: false,
 * 		},
 *     ],
 * });
 *
 * manager.on("nodeReady", (node) => console.log(`Node ${node.id} is ready.`));
 * manager.on("playerCreate", (player) => console.log(`Player created for guild ${player.guildId}.`));
 * manager.on("error", (error) => console.error("An error occurred:", error));
 *
 * <Client>.on("ready", () => {
 *   manager.init({ id: <Client>.user.id, username: <Client>.user.username });
 * });
 *
 * console.log(manager); // The manager instance
 * ```
 */
export class Hoshimi extends TypedEmitter<HoshimiEvents> {
    /**
     * The options for the manager.
     * @type {RequiredHoshimiOptions}
     */
    public options: RequiredHoshimiOptions;

    /**
     * The players for the manager.
     * @type {Collection<string, PlayerStructure>}
     * @readonly
     */
    readonly players: Collection<string, PlayerStructure> = new Collection();

    /**
     * THe node manager for the manager.
     * @type {NodeManager}
     * @readonly
     */
    readonly nodeManager: NodeManagerStructure;

    /**
     * If the manager is ready.
     * @type {boolean}
     */
    public ready: boolean = false;

    /**
     * The constructor for the manager.
     * @param {HoshimiOptions} options The options for the manager.
     * @throws {ManagerError} If the options are not provided.
     * @throws {OptionError} If the options are invalid.
     * @example
     * ```ts
     * const manager = new Hoshimi({
     * 	nodes: [
     * 		{
     * 			host: "localhost",
     * 			port: 2333,
     * 			password: "youshallnotpass",
     * 			secure: false,
     * 		},
     * 	],
     * 	client: {
     * 		id: "clientId",
     * 		username: "clientUsername",
     * 	},
     * 	defaultSearchSource: SearchSources.Youtube,
     * 	restOptions: {
     * 		restTimeout: 10000,
     * 	},
     * 	nodeOptions: {
     * 		userAgent: HoshimiAgent,
     * 		sessionOptions: {
     * 			resumable: false,
     * 			byLibrary: false,
     * 		},
     * 	},
     * 	queueOptions: {
     *      maxHistory: 25,
     *      autoplayFn: autoplayFn,
     *      autoPlay: false,
     *      storage: new QueueMemoryStorage(),
     * 	},
     *   playerOptions: {
     *      requesterFn: defaultRequesterFn,
     *    	onDisconnect: {
     *        autoDestroy: false,
     *        autoReconnect: false,
     *   	},
     *   	onError: {
     *        autoDestroy: false,
     *        autoStop: false,
     *      },
     *   },
     * });
     *
     * console.log(manager); // The manager instance
     * ```
     */
    constructor(options: HoshimiOptions) {
        super();

        if (!options || !isPlainObject(options)) throw new ManagerError("You must provide the options for the manager.");

        this.options = mergeDefault(HoshimiDefaultOptions, options);

        // Not a default value: the defaults are one object shared by every manager, so a storage instance
        // there made two managers in one process read and write each other's queues for the same guild.
        this.options.queueOptions.storage ??= new QueueMemoryStorage();
        this.options.searchCache.storage ??= createSearchMemory(this.options.searchCache.maxSize);

        Validations.validateManagerOptions(this.options);

        this.nodeManager = Structures.NodeManager(this);
    }

    /**
     * Check if the manager is usable.
     * @returns {boolean} If the manager is usable.
     * @example
     * ```ts
     * if (manager.isUsable()) {
     * 	console.log("The manager is usable.");
     * } else {
     * 	console.log("The manager is not usable.");
     * }
     * ```
     */
    public isUsable(): boolean {
        const nodes: NodeStructure[] = this.nodeManager.nodes.filter((node): boolean => node.state === State.Connected);
        return this.ready && nodes.length > 0;
    }

    /**
     * Check if the manager is usable.
     * @deprecated Use {@link Hoshimi.isUsable} instead. This misspelled alias will be removed in a future release.
     * @returns {boolean} If the manager is usable.
     */
    public isUseable(): boolean {
        return this.isUsable();
    }

    /**
     *
     * Emit a debug event.
     * @param {DebugLevels} level The debug level.
     * @param {string | DebugMessageFunction} message The debug message, or a thunk that builds it. Pass a thunk
     * for messages that serialize payloads so the work is skipped entirely when no debug listener is attached.
     * @returns {void}
     * @example
     * ```ts
     * manager.debug(DebugLevels.Manager, "This is a debug message.");
     * ```
     */
    public debug(level: DebugLevels, message: string | DebugMessageFunction): void {
        // Bail before building the message when nobody is listening. Callers that interpolate
        // `stringify(...)` should pass a thunk so that serialization only runs when a debug
        // listener is attached, keeping the hot paths (search, requests, player updates) allocation-free.
        if (!this.listenerCount(EventNames.Debug)) return;

        this.emit(EventNames.Debug, level, typeof message === "function" ? message() : message);
    }

    /**
     *
     * Get the player for the guild.
     * @param {string} guildId The guild id to get the player.
     * @returns {PlayerStructure | undefined} The player for the guild.
     * @example
     * ```ts
     * const player = manager.getPlayer(guildId);
     * if (player) {
     * 	console.log(`The player for ${guildId} is ${player}`);
     * } else {
     * 	console.log(`The player for ${guildId} is not found.`);
     * }
     * ```
     */
    public getPlayer(guildId: string): PlayerStructure | undefined {
        return this.players.get(guildId);
    }

    /**
     * Delete the player for the guild.
     * @param {string} guildId The guild id to delete the player.
     * @returns {boolean} If the player was deleted.
     * @example
     * ```ts
     * const player = manager.deletePlayer(guildId);
     * if (player) {
     * 	console.log(`The player for ${guildId} was deleted.`);
     * } else {
     * 	console.log(`The player for ${guildId} was not found.`);
     * }
     * ```
     */
    public deletePlayer(guildId: string): boolean {
        return this.players.delete(guildId);
    }

    /**
     *
     * Handle the raw packet for voice state and voice server updates.
     * @param {GatewayPackets} packet The packet to handle
     * @returns {Promise<void>}
     * @example
     * ```ts
     * client.on("raw", (packet) => manager.updateVoiceState(packet));
     * ```
     */
    public async updateVoiceState(packet: GatewayPackets): Promise<void> {
        if (!this.ready) {
            this.debug(DebugLevels.Player, "[Player] -> [Manager] The manager is not ready.");
            return;
        }

        if (!("t" in packet)) {
            this.debug(DebugLevels.Player, "[Player] -> [Voice] The packet does not have a type.");
            return;
        }

        switch (packet.t) {
            case "CHANNEL_DELETE": {
                const data: ChannelDelete = packet.d;

                const player: PlayerStructure | undefined = this.getPlayer(data.guild_id);
                if (!player) {
                    this.debug(DebugLevels.Player, "[Player] -> [Voice] The player is not found.");
                    return;
                }

                if (isPlayerGone(player, PlayerScope.Voice)) return;

                if (data.id === player.voiceId) {
                    this.debug(DebugLevels.Player, `[Player] -> [Voice] The channel ${data.id} was deleted, disconnecting the player.`);

                    await player.destroy({ reason: DestroyReasons.VoiceChannelDeleted });
                } else {
                    this.debug(
                        DebugLevels.Player,
                        `[Player] -> [Voice] The channel ${data.id} was deleted, but it is not the player's channel.`,
                    );
                }

                break;
            }

            case "VOICE_SERVER_UPDATE":
            case "VOICE_STATE_UPDATE":
                {
                    const data: VoiceServer | VoiceState = packet.d;

                    if (!("guild_id" in data)) {
                        this.debug(DebugLevels.Player, "[Player] -> [Voice] The guild id is missing.");
                        return;
                    }

                    const player: PlayerStructure | undefined = this.getPlayer(data.guild_id);
                    if (!player) {
                        this.debug(DebugLevels.Player, "[Player] -> [Voice] The player is not found.");
                        return;
                    }

                    if (isPlayerGone(player, PlayerScope.Voice)) return;

                    // Voice state updates arrive for every member of the guild; patching on someone
                    // else's payload would overwrite the client session id with a foreign one.
                    if ("user_id" in data && data.user_id !== this.options.client.id) {
                        this.debug(DebugLevels.Player, "[Player] -> [Voice] The user id does not match the client id.");
                        return;
                    }

                    // this is the most funny thing i've ever made.
                    if ("session_id" in data && "channel_id" in data)
                        player.voice.patch({ channelId: data.channel_id, sessionId: data.session_id });

                    // And also includes some abstract code.
                    if ("token" in data && "endpoint" in data) {
                        // Discord sends a VOICE_SERVER_UPDATE with a null endpoint when it moves the
                        // guild to a new voice server — a routine reallocation that happens on its own
                        // every so often (it is why a channel sometimes drops and reconnects with no
                        // one being kicked). The current endpoint is dead and a fresh update with a
                        // real one arrives moments later. `patch` keeps the old endpoint here (its
                        // truthy guard ignores null) but takes the new token, so building a payload
                        // from that would point Lavalink at a gone server with a mismatched token.
                        // Wait for the update that carries the new endpoint instead.
                        if (!data.endpoint) {
                            this.debug(
                                DebugLevels.Player,
                                `[Player] -> [Voice] The voice server is being reallocated for: ${data.guild_id}, waiting for the new endpoint.`,
                            );

                            return;
                        }

                        if (!player.voice.sessionId) {
                            this.debug(DebugLevels.Player, `[Player] -> [Voice] The session id is missing for: ${data.guild_id}`);

                            return;
                        }

                        player.voice.patch({ token: data.token, endpoint: data.endpoint });

                        const voice: LavalinkPlayerVoice | null = player.voice.toNode();
                        if (!voice) {
                            this.debug(DebugLevels.Player, `[Player] -> [Voice] Voice data is incomplete for: ${data.guild_id}`);

                            return;
                        }

                        await player.updatePlayer({ playerOptions: { voice } });

                        this.debug(
                            DebugLevels.Player,
                            `[Player] -> [Voice] Updated the player voice for: ${data.guild_id} | Session: ${player.voice.sessionId} | Token: ${data.token} | Endpoint: ${data.endpoint}`,
                        );

                        return;
                    }

                    if (data.channel_id !== null) {
                        const voiceId: string = player.voiceId ?? player.options.voiceId;
                        if (data.channel_id !== voiceId) {
                            this.debug(
                                DebugLevels.Player,
                                `[Player] -> [Voice] Updating the voice channel for: ${data.guild_id} | Old: ${voiceId} | New: ${data.channel_id}`,
                            );

                            player.voice.sessionId = data.session_id ?? player.voice.sessionId;

                            player.voiceId = data.channel_id;
                            player.options.voiceId = data.channel_id;

                            if (!player.connected) await player.connect();

                            this.debug(
                                DebugLevels.Player,
                                `[Player] -> [VoiceMove] Player moved from channel: ${voiceId} to: ${data.channel_id} for guild: ${data.guild_id}`,
                            );

                            this.emit(EventNames.PlayerMove, player, voiceId, data.channel_id);

                            return;
                        }
                    } else {
                        this.debug(DebugLevels.Player, `[Player] -> [Voice] The channel id is missing for: ${data.guild_id}`);

                        const { autoDestroy, autoReconnect } = this.options.playerOptions.onDisconnect;

                        // Only set when the client was disconnected from outside: `disconnect()` clears it first.
                        const oldChannelId: string | undefined = player.voiceId;

                        if (autoDestroy) {
                            // Already out of the channel: destroying must not disconnect, and report it, again.
                            player.voiceId = undefined;

                            // Started before the event, so a listener that destroys the player keeps this reason.
                            const destroyed: Promise<void> = player.destroy({ reason: DestroyReasons.VoiceChannelLeft });
                            if (oldChannelId) this.emit(EventNames.PlayerDisconnect, player, oldChannelId);

                            await destroyed;
                            return;
                        }

                        // `voiceId` is only still set when the client was disconnected from outside: `disconnect()`
                        // clears it before leaving, so a disconnect of our own is never undone here.
                        if (autoReconnect && player.voiceId) {
                            const position: number = player.position;
                            const paused: boolean = player.paused;

                            // The old voice connection is gone. Its state has to go too, or `connect()` sees the
                            // player as connected and returns without sending the join, and the track is
                            // replayed over a connection that no longer exists.
                            player.connected = false;
                            player.voice.reset();

                            try {
                                this.debug(
                                    DebugLevels.Player,
                                    `[Player] -> [Voice] Attempting to reconnect the player for: ${data.guild_id}`,
                                );

                                await player.connect();

                                // Only what was playing is resumed. A player with tracks queued but nothing current was
                                // left idle on purpose (never started, or stopped by `onError.autoStop`), and a
                                // reconnect is no reason to start it.
                                if (player.queue.current) return await player.play({ track: player.queue.current, paused, position });

                                this.debug(
                                    DebugLevels.Player,
                                    `[Player] -> [Voice] Nothing was playing before the reconnect for: ${data.guild_id}`,
                                );
                            } catch (error) {
                                this.emit(EventNames.PlayerError, player, error);
                                await player.destroy({ reason: DestroyReasons.ReconnectFailed });
                            }

                            return;
                        }

                        player.connected = false;
                        player.voiceId = undefined;
                        player.voice.reset();

                        // Last, so a listener that destroys the player finds it out of the channel already.
                        if (oldChannelId) this.emit(EventNames.PlayerDisconnect, player, oldChannelId);

                        return;
                    }
                }
                break;
        }
    }

    /**
     *
     * Initialize the manager.
     * @param {ClientInfo} info The client data to use.
     * @returns {void}
     * @example
     * ```ts
     * manager.init({
     * 	id: "clientId",
     * 	username: "clientUsername",
     * });
     * ```
     */
    public init(info: ClientInfo): void {
        if (this.ready) return;

        this.options.client = {
            ...this.options.client,
            ...info,
        };

        // The default id is a placeholder meant to be overwritten by `info`: still holding it here means
        // no real client id was ever provided, and the node would connect with `User-Id: 0`.
        if (!this.options.client.id || this.options.client.id === HoshimiDefaultOptions.client.id)
            throw new ManagerError("You must provide the client id.");
        if (typeof this.options.client.id !== "string") throw new OptionError("The client info 'info.client.id': must be a string.");

        let amount: number = 0;

        for (const options of this.options.nodes) {
            const node = this.nodeManager.create(options);

            try {
                node.connect();
                amount++;
            } catch (error) {
                this.emit(EventNames.NodeError, node, error);
            }
        }

        this.ready = amount > 0;
        this.debug(
            DebugLevels.Player,
            `[Manager] -> [Init] The manager is ready: ${this.ready} | Nodes: ${amount} of ${this.nodeManager.nodes.size}`,
        );
    }

    /**
     *
     * Create a new player.
     * @param {PlayerOptions} options The options for the player.
     * @returns {Player} The created player.
     * @example
     * ```ts
     * const player = manager.createPlayer({
     * 	guildId: "guildId",
     * 	voiceId: "voiceId",
     * });
     *
     * console.log(player); // The created player
     *
     * player.connect();
     * player.play(track);
     * ```
     */
    public createPlayer(options: PlayerOptions): PlayerStructure {
        const oldPlayer: PlayerStructure | undefined = this.getPlayer(options.guildId);
        if (oldPlayer) return oldPlayer;

        const player = Structures.Player(this, options);

        this.players.set(options.guildId, player);
        this.emit(EventNames.PlayerCreate, player);

        return player;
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
     * const player = await manager.restorePlayer(snapshot);
     * ```
     */
    public async restorePlayer(snapshot: PlayerSnapshot, options: Pick<PlayerOptions, "node"> = {}): Promise<PlayerStructure> {
        if (snapshot.version !== 1) throw new ManagerError(`Unknown player snapshot version: ${snapshot.version}`);

        const { guildId, voiceId, textId, selfDeaf, selfMute, volume, loop, paused, position, filters, queue } = snapshot;
        if (this.getPlayer(guildId)) throw new ManagerError(`There is already a player for guild: ${guildId}`);

        const player: PlayerStructure = this.createPlayer({ ...options, guildId, voiceId, textId, selfDeaf, selfMute, volume });

        try {
            player.setLoop(loop);
            player.filterManager.data = structuredClone(filters);
            for (const band of filters.equalizer ?? []) player.filterManager.bands[band.band] = { ...band };

            await this.options.queueOptions.storage.set(guildId, queue);
            await player.queue.utils.sync({ syncCurrent: true });

            await player.connect();
            await player.updatePlayer({ playerOptions: { volume, filters } });

            const { current } = player.queue;
            if (current) await player.play({ track: current, position, paused, noReplace: true });

            player.paused = paused;
        } catch (error) {
            await player.destroy();
            throw error;
        }

        this.debug(DebugLevels.Manager, `[Manager] -> [Restore] Restored the player for guild: ${guildId}`);

        return player;
    }

    /**
     *
     * Report a metric to the `onMetric` option. An error in there does not reach the player.
     * @param {HoshimiMetric} metric The metric to report.
     * @returns {void}
     */
    public metric(metric: HoshimiMetric): void {
        try {
            this.options.onMetric(metric);
        } catch (error) {
            this.debug(DebugLevels.Manager, `[Manager] -> [Metric] The onMetric option failed: ${error}`);
        }
    }

    /**
     *
     * Search for a track or playlist.
     * @param {SearchOptions} options The options for the search.
     * @returns {Promise<QueryResult>} The search result.
     * @example
     * ```ts
     * const result = await manager.search({
     * 	query: "track name",
     * 	source: SearchSources.Youtube,
     * });
     *
     * console.log(result); // The search result
     * ```
     */
    public async search(options: SearchOptions): Promise<QueryResult> {
        let node: NodeStructure | null = null;

        if (options.node) {
            const nodeId: string = typeof options.node === "string" ? options.node : options.node.id;

            node = this.nodeManager.get(nodeId) ?? null;
        } else {
            node = this.nodeManager.getLeastUsed();
        }

        if (!node) throw new ManagerError("No nodes are available.");

        const search: LavalinkSearchResponse | null = await node.search(options);
        if (!search)
            return {
                loadType: LoadType.Empty,
                exception: null,
                playlist: null,
                pluginInfo: null,
                tracks: [],
            };

        const requesterFn = this.options.playerOptions.requesterFn;
        const requester = await requesterFn(options.requester);

        let result: QueryResult;

        switch (search.loadType) {
            case LoadType.Empty: {
                result = {
                    loadType: search.loadType,
                    exception: null,
                    playlist: null,
                    pluginInfo: null,
                    tracks: [],
                };
                break;
            }

            case LoadType.Error: {
                result = {
                    loadType: search.loadType,
                    exception: search.data,
                    playlist: null,
                    pluginInfo: null,
                    tracks: [],
                };
                break;
            }

            case LoadType.Playlist: {
                result = {
                    loadType: search.loadType,
                    exception: null,
                    playlist: search.data,
                    pluginInfo: search.data.pluginInfo,
                    tracks: search.data.tracks.map((t): TrackStructure => Structures.Track(t, requester)),
                };
                break;
            }

            case LoadType.Search: {
                result = {
                    loadType: search.loadType,
                    exception: null,
                    playlist: null,
                    pluginInfo: null,
                    tracks: search.data.map((t): TrackStructure => Structures.Track(t, requester)),
                };
                break;
            }

            case LoadType.Track: {
                result = {
                    loadType: search.loadType,
                    exception: null,
                    playlist: null,
                    pluginInfo: search.data.pluginInfo,
                    tracks: [Structures.Track(search.data, requester)],
                };
                break;
            }

            default: {
                result = {
                    loadType: LoadType.Empty,
                    exception: null,
                    playlist: null,
                    pluginInfo: null,
                    tracks: [],
                };
                break;
            }
        }

        this.debug(
            DebugLevels.Manager,
            `[Manager] -> [Search] Searching for: ${options.query} (${options.source ?? "unknown"}) | Load: ${result.loadType} | Tracks: ${result.tracks.length}`,
        );

        return result;
    }
}

/**
 * Create a new Hoshimi instance.
 * @param {ConstructorParameters<typeof Hoshimi>} args The arguments for the constructor.
 * @returns {Hoshimi} The new Hoshimi instance.
 */
export function createHoshimi(...args: ConstructorParameters<typeof Hoshimi>): Hoshimi {
    return new Hoshimi(...args);
}
