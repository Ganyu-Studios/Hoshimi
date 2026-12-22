import type { Hoshimi } from "../..";
import { DebugLevels, MetricTypes } from "../../types/Manager";
import { State, type UserAgent } from "../../types/Node";
import {
    type FetchOptions,
    HttpMethods,
    HttpStatusCodes,
    type LavalinkPlayer,
    type LavalinkRestError,
    type LavalinkSession,
    type RestOptions,
    RestPathType,
    type SessionResumingOptions,
    type UpdatePlayerInfo,
} from "../../types/Rest";
import type { LavalinkRawRoutes, LavalinkRoutes } from "../../types/Route";
import type { NodeStructure } from "../../types/Structures";
import { HoshimiAgent } from "../../util/constants";
import { stringify } from "../../util/functions/utils";
import { RestError } from "../Errors";
import { createRoute } from "./Route";

/**
 *
 * Serialize a request body. A string is sent as it is, anything else as JSON.
 * @param {RestOptions["body"]} body The body to serialize.
 * @returns {string | undefined} The serialized body, or undefined when there is none.
 */
function serializeBody(body: RestOptions["body"]): string | undefined {
    if (!body) return undefined;
    if (typeof body === "string") return body;

    return stringify(body);
}

/**
 * The methods that change nothing more when they are repeated.
 * @type {readonly HttpMethods[]}
 */
const RepeatableMethods: readonly HttpMethods[] = [HttpMethods.Get, HttpMethods.Head, HttpMethods.Delete];

/**
 * The statuses of a node, or a proxy in front of it, that may answer in a moment.
 * @type {readonly number[]}
 */
const TemporaryStatuses: readonly number[] = [429, 502, 503, 504];

/**
 *
 * Whether a failed request can succeed when it is sent again. An error without a status is a timeout or a
 * connection problem.
 * @param {unknown} error The error of the request.
 * @returns {boolean} True when it can.
 */
function isTemporary(error: unknown): boolean {
    return !(error instanceof RestError) || TemporaryStatuses.includes(error.status);
}

/**
 *
 * Send a request to the node once.
 * @param {Rest} this The REST of the node.
 * @param {RestOptions} options The options to make the request.
 * @returns {Promise<T | null>} The response from the node.
 */
async function sendOnce<T>(this: Rest, options: RestOptions): Promise<T | null> {
    const headers = {
        ...options.headers,
        "Content-Type": "application/json",
        "User-Agent": this.userAgent,
        Authorization: this.node.options.password,
    };

    options.method ??= HttpMethods.Get;
    options.pathType ??= RestPathType.V4;

    // normalize the path instead of normalize the whole url
    const path: string = `${options.pathType}${options.endpoint}`.replace(/\/+/g, "/");
    const url: URL = new URL(`${this.url}${path}`);

    if (options.params) {
        for (const [key, value] of Object.entries(options.params)) {
            url.searchParams.append(key, value);
        }
    }

    url.searchParams.append("trace", "true");

    const abortController = new AbortController();
    const timeout = setTimeout((): void => abortController.abort(), this.restTimeout);

    const fetchOptions: FetchOptions = {
        headers,
        method: options.method,
        signal: abortController.signal,
    };

    // Serialized once, here: the same string goes on the wire and into the debug line.
    const body: string | undefined = serializeBody(options.body);

    if (![HttpMethods.Get, HttpMethods.Head].includes(options.method) && body) fetchOptions.body = body;

    this.node.nodeManager.manager.debug(
        DebugLevels.Rest,
        () =>
            `[Rest] -> [${this.node.id} : ${options.method}]: Url: ${this.restUrl} | Endpoint: ${options.endpoint} | Params: ${url.search} | Body: ${body ?? "None"}`,
    );

    const startedAt: number = performance.now();
    let status: number | null = null;
    let response: Response;

    try {
        response = await fetch(url.toString(), fetchOptions);
        status = response.status;
    } finally {
        clearTimeout(timeout);

        this.node.nodeManager.manager.metric({
            type: MetricTypes.Request,
            node: this.node.id,
            method: options.method,
            route: options.endpoint.replace(/(\/sessions\/)[^/]+/, "$1:sessionId").replace(/(\/players\/)[^/]+/, "$1:guildId"),
            status,
            duration: performance.now() - startedAt,
        });
    }

    if (!response.ok) {
        const restError = (await response.json().catch((): null => null)) as LavalinkRestError | null;

        throw new RestError(
            restError ?? {
                timestamp: Date.now(),
                status: response.status,
                error: "Unknown Error",
                message: "Unexpected error response from Lavalink server",
                path: options.endpoint,
            },
        );
    }

    if (response.status === HttpStatusCodes.NoContent) return null;

    // Unversioned endpoints like `/version` answer plain text. A response without a content type is
    // read as JSON, as every response used to be.
    const type: string = response.headers.get("content-type") ?? "application/json";
    if (!type.includes("json")) return response.text() as Promise<T>;

    return response.json() as Promise<T>;
}

/**
 * Class representing the REST for the node.
 * @class Rest
 */
export class Rest {
    /**
     * The URL for the REST.
     * @type {string}
     */
    readonly url: string;

    /**
     * The version for the REST.
     * @type {string}
     */
    readonly version: string = "v4";

    /**
     * The timeout for the REST.
     * @type {number}
     */
    readonly restTimeout: number;

    /**
     * The user agent for the REST.
     * @type {UserAgent}
     */
    readonly userAgent: UserAgent;

    /**
     * The node for the REST.
     * @type {Node}
     */
    readonly node: NodeStructure;

    /**
     *
     * Create a new REST.
     * @param {NodeStructure} node The node for the REST.
     * @example
     * ```ts
     * const node = new Node({
     * 	host: "localhost",
     * 	port: 2333,
     * 	password: "youshallnotpass",
     * 	secure: false,
     * });
     *
     * const rest = new Rest(node);
     * console.log(rest.restUrl); // http://localhost:2333/v4
     * ```
     */
    constructor(node: NodeStructure) {
        const manager: Hoshimi = node.nodeManager.manager;

        this.url = `${node.options.secure ? "https" : "http"}://${node.options.host}:${node.options.port}`;
        this.restTimeout = node.options.restTimeout ?? manager.options.restOptions.restTimeout ?? 10000;
        this.userAgent = manager.options.nodeOptions.userAgent ?? HoshimiAgent;
        this.node = node;
    }

    /**
     * Typed route builder under `/v4`, shaped by {@link LavalinkRoutes}.
     * Extend it with module augmentation to type your plugin routes.
     * @type {LavalinkRoutes}
     * @readonly
     * @example
     * ```ts
     * const players = await node.rest.route.sessions(node.sessionId!).players.get();
     * await node.rest.route.sessions(sessionId).players(guildId).patch({ body: { paused: true }, query: { noReplace: true } });
     * ```
     */
    readonly route: LavalinkRoutes = createRoute<LavalinkRoutes>((options) => this.request(options));

    /**
     * Typed route builder for the endpoints outside `/v4`, shaped by {@link LavalinkRawRoutes}.
     * Extend it with module augmentation like {@link Rest.route}.
     * @type {LavalinkRawRoutes}
     * @readonly
     * @example
     * ```ts
     * const version = await node.rest.raw.version.get(); // GET /version
     * ```
     */
    readonly raw: LavalinkRawRoutes = createRoute<LavalinkRawRoutes>((options) => this.request({ ...options, pathType: RestPathType.Raw }));

    /**
     * The REST URL to make requests.
     * @type {string}
     */
    public get restUrl(): string {
        return this.url;
    }

    /**
     * The session id of the node.
     * @type {string | null}
     */
    public get sessionId(): string | null {
        return this.node.sessionId;
    }

    /**
     *
     * Make a request to the node. Reads and deletions are repeated as `restOptions.retry` says.
     * @param {RestOptions} options The options to make the request.
     * @returns {Promise<T | null>} The response from the node.
     */
    public async request<T>(options: RestOptions): Promise<T | null> {
        const { maxAmount, delay } = this.node.nodeManager.manager.options.restOptions.retry;
        const isRepeatable: boolean = RepeatableMethods.includes(options.method ?? HttpMethods.Get);

        for (let attempt: number = 0; ; attempt++) {
            try {
                const response: T | null = await sendOnce.call<Rest, [RestOptions], Promise<T | null>>(this, options);
                this.node.breaker.succeed();

                return response;
            } catch (error) {
                if (!(error instanceof RestError) || error.status >= 500) this.node.breaker.fail();
                if (!isRepeatable || attempt >= maxAmount || !isTemporary(error)) throw error;

                const target: number = Math.min(delay * 2 ** attempt, 10000);
                await new Promise((resolve): unknown => setTimeout(resolve, target / 2 + Math.random() * (target / 2)));

                if (this.node.state === State.Destroyed) throw error;
            }
        }
    }

    /**
     *
     * Update the player data. Shortcut for {@link Node.updatePlayer}.
     * @param {Partial<UpdatePlayerInfo>} data The player data to update.
     * @returns {Promise<LavalinkPlayer | null>} The updated player data.
     * @example
     * ```ts
     * const player = await node.rest.updatePlayer({
     * 	guildId: "guildId",
     * 	noReplace: true,
     * 	playerOptions: {
     * 		paused: false,
     * 		track: { encoded: "encoded track" },
     * 	},
     * });
     *
     * console.log(player); // The updated lavalink player data
     * ```
     */
    public updatePlayer(data: Partial<UpdatePlayerInfo>): Promise<LavalinkPlayer | null> {
        return this.node.updatePlayer(data);
    }

    /**
     *
     * Stop the track in player for the guild. Shortcut for {@link Node.stopPlayer}.
     * @param {string} guildId The guild id to stop the player.
     * @returns {Promise<LavalinkPlayer | null>} The updated player data.
     * @example
     * ```ts
     * const player = await node.rest.stopPlayer("guildId");
     * if (player) console.log(player); // The lavalink player
     * ```
     */
    public stopPlayer(guildId: string): Promise<LavalinkPlayer | null> {
        return this.node.stopPlayer(guildId);
    }

    /**
     *
     * Destroy the player for the guild. Shortcut for {@link Node.destroyPlayer}.
     * @param {string} guildId The guild id to destroy the player.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * await node.rest.destroyPlayer("guildId");
     * ```
     */
    public destroyPlayer(guildId: string): Promise<void> {
        return this.node.destroyPlayer(guildId);
    }

    /**
     *
     * Update the session for the node. Shortcut for {@link Node.updateSession}, which also stores the
     * session it gets back.
     * @param {SessionResumingOptions} options The session resuming options.
     * @returns {Promise<LavalinkSession | null>} The updated session data.
     * @example
     * ```ts
     * const session = await node.rest.updateSession({ resuming: true, timeout: 60 });
     * if (session) console.log(session); // The lavalink session data
     * ```
     */
    public updateSession(options: SessionResumingOptions): Promise<LavalinkSession | null> {
        return this.node.updateSession(options);
    }

    /**
     *
     * Get all players for the current session. Shortcut for {@link Node.getPlayers}.
     * @returns {Promise<LavalinkPlayer[]>} The players for the current session.
     * @example
     * ```ts
     * const players = await node.rest.getPlayers();
     * console.log(players); // The lavalink players for the current session
     * ```
     */
    public getPlayers(): Promise<LavalinkPlayer[]> {
        return this.node.getPlayers();
    }
}
