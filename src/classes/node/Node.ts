import { WebSocket } from "ws";
import { type Awaitable, DebugLevels, EventNames, type RequiredHoshimiNodeOptions } from "../../types/Manager";
import {
    type LavalinkSearchResponse,
    type LavalinkTrack,
    type NodeDestroyInfo,
    NodeDestroyReasons,
    type NodeDisconnectInfo,
    type NodeHeartbeatOptions,
    type NodeInfo,
    type NodeJSON,
    type NodeOptions,
    type ResumableHeaders,
    type SearchQuery,
    type SessionStore,
    State,
    type Stats,
    type UserAgent,
    WebsocketCloseCodes,
} from "../../types/Node";
import type {
    DecodeMethods,
    LavalinkPlayer,
    LavalinkSession,
    NullableLavalinkSession,
    SessionResumingOptions,
    UpdatePlayerInfo,
} from "../../types/Rest";
import {
    type LyricsManagerStructure,
    type NodeManagerStructure,
    type PlayerStructure,
    type RestStructure,
    Structures,
    type TrackStructure,
} from "../../types/Structures";
import { HoshimiAgent, HoshimiDefaultOptions } from "../../util/constants";
import { clearHeartbeatTimer, onClose, onError, onMessage, onOpen } from "../../util/events/websocket";
import { getSessionStore, readySession, toHeaderValue } from "../../util/functions/node";
import { settlePlayers, updatePlayerState } from "../../util/functions/player";
import { searchCached } from "../../util/functions/search";
import { stringify } from "../../util/functions/utils";
import { Validations } from "../../util/functions/validations";
import { NodeError } from "../Errors";
import { NodeBreaker } from "./Breaker";

/**
 *
 * Open the websocket.
 * @param {Node} this The node to connect.
 * @param {State} previous The state to go back to when the socket cannot be created.
 * @returns {void}
 */
function openSocket(this: Node, previous: State): void {
    // `Client-Name` is the bot's name as Discord gives it, so it can hold anything a user can
    // type. Everything that reaches a header goes through the same cleaning, since one bad
    // character makes the WebSocket constructor throw and leaves the node unusable.
    const headers: ResumableHeaders = {
        Authorization: this.options.password,
        "User-Id": this.nodeManager.manager.options.client.id,
        "Client-Name": toHeaderValue(this.nodeManager.manager.options.client.username!, HoshimiDefaultOptions.client.username),
        "User-Agent": toHeaderValue(this.rest.userAgent, HoshimiAgent) as UserAgent,
    };

    if (this.options.sessionId) {
        headers["Session-Id"] = this.options.sessionId;
        this.sessionId = this.options.sessionId;

        this.nodeManager.manager.debug(
            DebugLevels.Node,
            `[Socket] -> [${this.id}]: The session id is present. | Session: ${this.options.sessionId} | Resuming: ${this.session.resuming}`,
        );
    }

    // A throw here — a malformed address, a header the cleaning could not save — would otherwise
    // leave the state on `Connecting`, and every later attempt returns early on that, so the node
    // would stay dead for the rest of the process instead of retrying.
    try {
        this.ws = new WebSocket(this.address, { headers: { ...headers } });
    } catch (error) {
        this.state = previous;
        throw error;
    }

    this.ws.on("upgrade", onOpen.bind(this));
    this.ws.on("message", onMessage.bind(this));
    this.ws.on("error", onError.bind(this));
    this.ws.on("close", onClose.bind(this));

    this.nodeManager.manager.debug(
        DebugLevels.Node,
        `[Socket] -> [${this.id}]: Connecting to ${this.address} | State: ${this.state} | Session: ${this.sessionId} | Resumed: ${this.session.resuming} | Penalties: ${this.penalties} | Reconnects: ${this.retryAmount}`,
    );
}

/**
 *
 * Open the websocket with the session id saved for the node, or without one when the store fails.
 * @param {Node} this The node to connect.
 * @param {SessionStore} store The store to read.
 * @param {State} previous The state to go back to when the socket cannot be created.
 * @returns {Promise<void>}
 */
async function connectStored(this: Node, store: SessionStore, previous: State): Promise<void> {
    try {
        const sessionId: string | null | undefined = await store.get(this.id);
        if (sessionId) this.options.sessionId = sessionId;
    } catch (error) {
        this.nodeManager.manager.emit(EventNames.NodeError, this, error);
    }

    // The node was disconnected, destroyed or connected again while the store was read.
    if (this.state !== State.Connecting || this.ws) return;

    try {
        openSocket.call(this, previous);
    } catch (error) {
        this.nodeManager.manager.emit(EventNames.NodeError, this, error);
    }
}

/**
 * Class representing a Lavalink node.
 * @class Node
 */
export class Node {
    /**
     * The options for the node.
     * @type {RequiredHoshimiNodeOptions}
     */
    readonly options: RequiredHoshimiNodeOptions;

    /**
     * The REST for the node.
     * @type {RestStructure}
     */
    readonly rest: RestStructure;

    /**
     * The manager for the node.
     * @type {NodeManagerStructure}
     */
    readonly nodeManager: NodeManagerStructure;

    /**
     * The lyrics manager for the node.
     * @type {LyricsManagerStructure}
     */
    readonly lyricsManager: LyricsManagerStructure;

    /**
     * The breaker that avoids the node while it keeps failing.
     * @type {NodeBreaker}
     * @readonly
     */
    readonly breaker: NodeBreaker = new NodeBreaker(this);

    /**
     * The delay between reconnect attempts.
     * @type {number}
     */
    readonly retryDelay: number;

    /**
     * The amount of reconnect attempts left.
     * @type {number}
     */
    public retryAmount: number;

    /**
     * The amount of reconnect attempts made since the last successful connection.
     * @type {number}
     */
    public reconnectAttempts: number = 0;

    /**
     * Whether the node takes no players, because {@link Node.drain} was called. Set it to false to use the
     * node again.
     * @type {boolean}
     */
    public draining: boolean = false;

    /**
     * The WebSocket for the node.
     * @type {WebSocket | null}
     */
    public ws: WebSocket | null = null;

    /**
     * The state of the node.
     * @type {State}
     */
    public state: State = State.Idle;

    /**
     * The session id of the node.
     */
    public sessionId: string | null = null;

    /**
     * The interval for the reconnect.
     * @type {NodeJS.Timeout | null}
     */
    public reconnectTimeout: NodeJS.Timeout | null = null;

    /**
     * The public stats of the node.
     * @type {Stats | null}
     */
    public stats: Stats | null = null;

    /**
     * The public info of the node.
     * @type {NodeInfo | null}
     */
    public info: NodeInfo | null = null;

    /**
     * Interval handle for the heartbeat ping.
     * @type {NodeJS.Timeout | null}
     */
    public heartbeatInterval: NodeJS.Timeout | null = null;

    /**
     * Whether the socket responded to the last ping. Set to false when a ping
     * is sent, back to true when a pong arrives. If still false at the next
     * ping, the socket is terminated.
     * @type {boolean}
     */
    public isAlive: boolean = true;

    /**
     * The session of the node.
     * @type {NullableLavalinkSession}
     */
    public session: NullableLavalinkSession = {
        timeout: null,
        resuming: false,
    };

    /**
     *
     * Create a new Lavalink node.
     * @param {NodeManagerStructure} nodeManager The manager for the node.
     * @param {NodeOptions} options The options for the node.
     * @example
     * ```ts
     * const node = new Node(nodeManager, {
     * 	host: "localhost",
     * 	port: 2333,
     * 	password: "youshallnotpass",
     * 	id: "node1",
     * 	secure: false,
     * 	retryAmount: 5,
     * 	retryDelay: 20000,
     * 	restTimeout: 10000,
     * 	sessionId: null,
     * });
     *
     * node.connect();
     * console.log(node.id); // node1
     * console.log(node.address); // ws://localhost:2333/v4/websocket
     * console.log(node.penalties); // the penalties of the node
     * console.log(node.state); // the state of the node
     * ```
     */
    constructor(nodeManager: NodeManagerStructure, options: NodeOptions) {
        const closeOnError: boolean = options.closeOnError ?? nodeManager.manager.options.nodeOptions.closeOnError;
        const managerHeartbeat: Required<NodeHeartbeatOptions> = nodeManager.manager.options.nodeOptions.heartbeatOptions;
        const nodeHeartbeat: Partial<NodeHeartbeatOptions> = options.heartbeat ?? {};

        const heartbeat: Required<NodeHeartbeatOptions> = {
            interval: nodeHeartbeat.interval ?? managerHeartbeat.interval,
        };

        this.options = {
            ...options,
            sessionId: options.sessionId ?? "",
            regions: options.regions ?? [],
            id: options.id ?? `${options.host}:${options.port}`,
            restTimeout: options.restTimeout ?? nodeManager.manager.options.restOptions.restTimeout ?? 10000,
            secure: options.secure ?? false,
            retryAmount: options.retryAmount ?? 5,
            retryDelay: options.retryDelay ?? 20000,
            retryBackoff: options.retryBackoff ?? true,
            retryDelayMax: options.retryDelayMax ?? 60000,
            closeOnError,
            heartbeat,
        };

        this.retryAmount = this.options.retryAmount;
        this.retryDelay = this.options.retryDelay;
        this.nodeManager = nodeManager;

        // The port is used as given: `secure` only picks the scheme. Forcing 443 made a node behind TLS
        // on any other port (8443, a reverse proxy) unreachable.
        this.rest = Structures.Rest(this);
        this.lyricsManager = Structures.LyricsManager(this);
    }

    /**
     *
     * Define a custom event handler for the node.
     * @param {unknown} payload The payload received from the node.
     * @returns {Awaitable<void>}
     * @example
     * ```ts
     * class CustomNode extends Node {
     *   public async message(payload: any): Promise<void> {
     *    console.log("Received payload:", payload);
     *  }
     * }
     * ```
     */
    public message?(payload: unknown): Awaitable<void>;

    /**
     * The decode methods for the node.
     * @type {DecodeMethods}
     * @readonly
     */
    readonly decode: DecodeMethods = {
        single: async (track, requester): Promise<TrackStructure> => {
            const raw: LavalinkTrack | null = await this.rest.route.decodetrack.get({ query: { encodedTrack: track } });

            const requesterFn = this.nodeManager.manager.options.playerOptions.requesterFn;
            const trackRequester = await requesterFn(requester);

            return Structures.Track(raw, trackRequester);
        },
        multiple: async (tracks, requester): Promise<TrackStructure[]> => {
            const raw: LavalinkTrack[] = (await this.rest.route.decodetracks.post({ body: tracks })) ?? [];

            const requesterFn = this.nodeManager.manager.options.playerOptions.requesterFn;
            const trackRequester = await requesterFn(requester);

            return raw.map((track): TrackStructure => Structures.Track(track, trackRequester));
        },
    };

    /**
     * The id of the node.
     * @type {string}
     * @readonly
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	console.log(node.id); // node1
     * }
     * ```
     */
    public get id(): string {
        return this.options.id;
    }

    /**
     *
     * Check if the node is a Nodelink node.
     * @returns {boolean} True if the node is a Nodelink node, false otherwise.
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	 if (node.isNodelink()) {
     * 		console.log("The node is a Nodelink node");
     *   } else {
     *       console.log("The node is a Lavalink node");
     *   }
     * }
     * ```
     */
    public isNodelink(): boolean {
        return this.info?.isNodelink ?? false;
    }

    /**
     * The socket address to connect the node.
     * @type {string}
     * @readonly
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	console.log(node.id); // node1
     * 	console.log(node.address); // ws://localhost:2333/v4/websocket
     * }
     * }
     */
    public get address(): string {
        return `${this.options.secure ? "wss" : "ws"}://${this.options.host}:${this.options.port}/${this.rest.version}/websocket`;
    }

    /**
     * Check if the node is ready to receive events.
     * @type {boolean}
     * @readonly
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	if (node.ready) {
     *         console.log("The node is ready");
     *    } else {
     *        console.log("The node is not ready");
     *   }
     * }
     * ```
     */
    public get ready(): boolean {
        return this.ws?.readyState === WebSocket.OPEN;
    }

    /**
     * The penalties of the node.
     * @type {number}
     * @readonly
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	console.log(node.id); // node1
     * 	console.log(node.address); // ws://localhost:2333/v4/websocket
     * 	console.log(node.penalties); // the penalties of the node
     * }
     * ```
     */
    public get penalties(): number {
        if (!this.stats) return 0;

        const { players, cpu, frameStats } = this.stats;

        const cpuPenalty: number = Math.round(1.05 ** (100 * cpu.systemLoad) * 10 - 10);
        const framePenalty: number = frameStats ? frameStats.deficit + frameStats.nulled * 2 : 0;

        return players + cpuPenalty + framePenalty;
    }

    /**
     *
     * Search for a query.
     * @param {SearchQuery} search The query to search for.
     * @returns {Promise<LavalinkSearchResponse | null>}
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	const search = await node.search({
     * 		query: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
     * 		source: SearchSources.Youtube,
     * 	});
     *
     * 	console.log(search); // the search result
     * }
     * ```
     */
    public search(search: SearchQuery): Promise<LavalinkSearchResponse | null> {
        const query: SearchQuery = {
            ...search,
            source: search.source ?? this.nodeManager.manager.options.defaultSearchSource,
        };

        const identifier: string = Validations.validateQuery(query);
        Validations.validateUrl(identifier, this.nodeManager.manager.options.urlFilter);

        const params: { [key: string]: string; identifier: string } = { identifier, ...query.params };
        if (!this.nodeManager.manager.options.searchCache.ttl) return this.rest.route.loadtracks.get({ query: params });

        return searchCached.call(this, params);
    }

    /**
     * Connect the node to the websocket.
     * @returns {void}
     * @throws {NodeError} If the client data is not valid
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) node.connect();
     * ```
     */
    public connect(): void {
        if (this.state === State.Connected || this.state === State.Connecting || this.ready) return;

        if (!this.nodeManager.manager.options.client)
            throw new NodeError({
                message: "No valid client data provided.",
                id: this.id,
            });

        if (!this.nodeManager.manager.options.client.id)
            throw new NodeError({
                message: "No valid client id provided.",
                id: this.id,
            });

        const previous: State = this.state;

        this.state = State.Connecting;

        const store: SessionStore | undefined = getSessionStore.call(this);
        if (!store) {
            openSocket.call(this, previous);
            return;
        }

        this.ws = null;

        void connectStored.call(this, store, previous);
    }

    /**
     *
     * Stop the track in player for the guild.
     * @param {string} guildId The guild id to stop the player.
     * @returns {Promise<LavalinkPlayer | null>}
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	const player = await node.stopPlayer("guildId");
     * 	console.log(player); // the lavalink player
     * }
     * ```
     */
    public stopPlayer(guildId: string): Promise<LavalinkPlayer | null> {
        if (!readySession.call(this, "stopPlayer")) return Promise.resolve(null);

        this.nodeManager.manager.debug(DebugLevels.Rest, `[Rest] -> [${this.id}]: Stopped player for guild: ${guildId}`);

        return this.updatePlayer({
            guildId,
            playerOptions: {
                paused: false,
                track: { encoded: null },
            },
        });
    }

    /**
     *
     * Update the player data.
     * @param {Partial<UpdatePlayerInfo>} data The player data to update.
     * @returns {Promise<LavalinkPlayer | null>}
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	const player = await node.updatePlayer({
     * 		guildId: "guildId",
     * 		noReplace: true,
     * 		playerOptions: {
     * 			paused: false,
     * 			track: { encoded: "encoded track" },
     * 		},
     * 	});
     *
     * 	console.log(player); // the lavalink player
     * }
     * ```
     */
    public updatePlayer(data: Partial<UpdatePlayerInfo>): Promise<LavalinkPlayer | null> {
        const sessionId: string | null = readySession.call(this, "updatePlayer");
        if (!sessionId) return Promise.resolve(null);

        this.nodeManager.manager.debug(
            DebugLevels.Rest,
            () => `[Rest] -> [${this.id}]: Updated player data for guild: ${data.guildId} | Payload: ${stringify(data)}`,
        );

        updatePlayerState(this, data);

        return this.rest.route
            .sessions(sessionId)
            .players(data.guildId!)
            .patch({
                body: { ...data.playerOptions },
                query: { noReplace: data.noReplace ?? false },
            });
    }

    /**
     * Destroy the player.
     * @returns {Promise<void>}
     * @param {string} guildId The guild id to destroy the player.
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) await node.destroyPlayer("guildId");
     * console.log("Player destroyed");
     * ```
     */
    public async destroyPlayer(guildId: string): Promise<void> {
        const sessionId: string | null = readySession.call(this, "destroyPlayer");
        if (!sessionId) return;

        this.nodeManager.manager.debug(DebugLevels.Rest, `[Rest] -> [${this.id}]: Destroyed player for guild: ${guildId}`);

        await this.rest.route.sessions(sessionId).players(guildId).delete();
    }

    /**
     *
     * Get all players for the current session.
     * @returns {Promise<LavalinkPlayer[]>} The players for the current session.
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) console.log(await node.getPlayers()); // The lavalink players for the current session
     * ```
     */
    public async getPlayers(): Promise<LavalinkPlayer[]> {
        const sessionId: string | null = readySession.call(this, "getPlayers");
        if (!sessionId) return [];

        this.nodeManager.manager.debug(DebugLevels.Rest, `[Rest] -> [${this.id}]: Fetching all players for session id: ${sessionId}`);

        const players: LavalinkPlayer[] = (await this.rest.route.sessions(sessionId).players.get()) ?? [];
        if (!players.length)
            this.nodeManager.manager.debug(DebugLevels.Rest, `[Rest] <- [${this.id}]: No players found for session id: ${sessionId}`);

        return players;
    }

    /**
     *
     * Move every player to other nodes and take no new ones, for example before an update of the node.
     * @returns {Promise<void>} Resolves when no player is left on the node.
     * @throws {NodeManagerError} If there is no other node. The node keeps taking players then.
     * @throws {NodeError} If some players could not be moved. They stay, and the node takes no new ones.
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	await node.drain();
     * 	node.destroy();
     * }
     * ```
     */
    public async drain(): Promise<void> {
        const { manager } = this.nodeManager;

        this.draining = true;

        try {
            this.nodeManager.getLeastUsed();
        } catch (error) {
            this.draining = false;
            throw error;
        }

        const players: PlayerStructure[] = manager.playerManager.getByNode(this);

        await settlePlayers(players, async (player): Promise<void> => {
            if (player.destroyed || player.node !== this) return;

            try {
                await player.move(this.nodeManager.getLeastUsed());
            } catch (error) {
                manager.emit(EventNames.PlayerError, player, error);
            }
        });

        const left: number = manager.playerManager.getByNode(this).length;
        if (left) throw new NodeError({ message: `${left} player(s) could not be moved off the node.`, id: this.id });

        manager.debug(DebugLevels.Node, `[Node] -> [Drain] The node: ${this.id} is empty.`);
    }

    /**
     *
     * Disconnect the node from the websocket.
     * @param {NodeDisconnectInfo} [disconnect] The disconnect options for the node.
     * @returns {void}
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) node.disconnect();
     * console.log("Node disconnected");
     * ```
     */
    public disconnect(disconnect: NodeDisconnectInfo = {}): void {
        if (this.state === State.Disconnected || this.state === State.Destroyed) return;

        clearHeartbeatTimer.call(this);

        if (this.ws) {
            this.ws.removeAllListeners();
            // Closing a socket that is still connecting emits an error, which crashes the process unhandled.
            this.ws.on("error", (error): void => {
                this.nodeManager.manager.emit(EventNames.NodeError, this, error);
            });
            this.ws.close(disconnect.code, disconnect.reason);
            this.ws = null;
        }

        this.state = State.Disconnected;
        this.retryAmount = this.options.retryAmount;
        this.reconnectAttempts = 0;
        this.breaker.reset();
        this.sessionId = null;
        this.session.resuming = false;

        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;

        this.nodeManager.manager.emit(EventNames.NodeDisconnect, this);
    }

    /**
     *
     * Destroy the node.
     * @param {NodeDestroyInfo} [destroy] The destroy options for the node.
     * @returns {void}
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) node.destroy();
     * console.log("Node destroyed");
     * ```
     */
    public destroy(destroy: NodeDestroyInfo = {}): void {
        if (this.state === State.Destroyed) return;

        clearHeartbeatTimer.call(this);

        if (this.ws) {
            this.ws.removeAllListeners();
            // Closing a socket that is still connecting emits an error, which crashes the process unhandled.
            this.ws.on("error", (error): void => {
                this.nodeManager.manager.emit(EventNames.NodeError, this, error);
            });
            this.ws.close(destroy.code, destroy.reason);
            this.ws = null;
        }

        this.state = State.Destroyed;
        this.retryAmount = 0;
        this.sessionId = null;
        this.session.resuming = false;

        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;

        this.breaker.reset();

        this.nodeManager.manager.emit(EventNames.NodeDestroy, this, destroy);
        this.nodeManager.delete(this.id);
    }

    /**
     *
     * Update the session for the node
     * @param {SessionResumingOptions} options The session resuming options.
     * @returns {Promise<LavalinkSession | null>}
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	const session = await node.updateSession({ resuming: true, timeout: 30000 });
     * 	console.log(session); // the lavalink session
     * }
     * ```
     */
    public async updateSession(options: SessionResumingOptions): Promise<LavalinkSession | null> {
        const sessionId: string | null = readySession.call(this, "updateSession");
        if (!sessionId) return null;

        const { resuming, timeout } = options;

        this.nodeManager.manager.debug(
            DebugLevels.Rest,
            `[Rest] -> [${this.id}]: Updated session for resumed: ${resuming} | Timeout: ${timeout ?? "None"}`,
        );

        const session: LavalinkSession | null = await this.rest.route.sessions(sessionId).patch({ body: { resuming, timeout } });
        if (session) this.session = session;

        return session;
    }

    /**
     * Reconnect the node.
     * @returns {void}
     * @throws {NodeError} If the node is not connected
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) node.reconnect();
     * console.log("Node reconnected");
     * ```
     */
    public reconnect(): void {
        // A node left `Disconnected` by `disconnect()` can be reconnected on purpose (`reconnectAll()` after
        // `disconnectAll()`). Nothing reconnects it on its own: `disconnect()` removes the socket listeners,
        // so `onClose` never runs for it.
        if (this.state === State.Destroyed || this.reconnectTimeout) return;

        this.state = State.Idle;
        this.sessionId = null;

        this.breaker.fail();

        const { retryDelay, retryDelayMax, retryBackoff } = this.options;

        let delay: number = retryDelay;
        if (retryBackoff) {
            // Grow the delay as retries are consumed, capped at retryDelayMax.
            const target: number = Math.min(retryDelay * 2 ** this.reconnectAttempts, Math.max(retryDelayMax, retryDelay));
            // Equal jitter: never below half the target, never above it, to de-sync a fleet dropping together.
            delay = Math.round(target / 2 + Math.random() * (target / 2));
        }

        this.nodeManager.manager.emit(EventNames.NodeReconnecting, this, this.retryAmount, delay);

        this.reconnectTimeout = setTimeout(() => {
            this.reconnectTimeout = null;

            if (this.retryAmount === 0) {
                this.destroy({
                    code: WebsocketCloseCodes.NormalClosure,
                    reason: NodeDestroyReasons.Destroy,
                });

                this.nodeManager.manager.emit(
                    EventNames.NodeError,
                    this,
                    new NodeError({
                        message: `Failed to reconnect after ${this.options.retryAmount} retries.`,
                        id: this.id,
                    }),
                );

                return;
            }

            if (this.ws) {
                this.ws.removeAllListeners();
                this.ws = null;
            }

            this.retryAmount--;
            this.reconnectAttempts++;
            this.connect();
        }, delay);
    }

    /**
     *
     * Convert the node to JSON.
     * @returns {NodeJSON} The JSON representation of the node.
     * @example
     * ```ts
     * const node = manager.nodeManager.get("node1");
     * if (node) {
     * 	const json = node.toJSON();
     * 	console.log(json);
     * }
     * ```
     */
    public toJSON(): NodeJSON {
        return {
            id: this.id,
            sessionId: this.sessionId,
            options: this.options,
        };
    }
}
