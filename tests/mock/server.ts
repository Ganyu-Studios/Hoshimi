import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type WebSocket, WebSocketServer } from "ws";
import { type NodeOptions, OpCodes } from "../../src/types/Node";
import { PlayerEventType, TrackEndReason } from "../../src/types/Player";

export interface MockRequest {
    method: string;
    path: string;
    guildId?: string;
    body?: Record<string, any>;
}

export interface MockPlayer {
    guildId: string;
    track: { encoded: string } | null;
    position: number;
    paused: boolean;
    volume: number;
    filters: Record<string, unknown>;
    voice: Record<string, unknown>;
}

/** A mock server and what it saw. Created by `startMockLavalink`. */
export interface MockLavalink {
    readonly id: string;
    readonly players: Map<string, MockPlayer>;
    readonly requests: MockRequest[];
    /** Every track the server started, in order. */
    readonly starts: { guildId: string; encoded: string }[];
    /** The starts of a track that the same player had already started. */
    readonly duplicates: { guildId: string; encoded: string }[];
    info: Record<string, unknown>;
    /** Runs before each request: return a status to fail it, or wait to slow it down. */
    intercept: ((request: MockRequest) => number | undefined | Promise<number | undefined>) | null;
    /** Answers a request the mock does not know, such as the ones of a plugin. */
    respond: ((request: MockRequest) => { status: number; body?: unknown } | undefined) | null;
    /** The options that point a node at this server, reconnecting quickly. */
    readonly options: NodeOptions;
    /** Answers a search. */
    load(identifier: string): Record<string, unknown>;
    send(payload: Record<string, unknown>): void;
    event(guildId: string, type: PlayerEventType | string, data?: Record<string, unknown>): void;
    /** End the current track of a player, as when it finishes or fails. */
    end(guildId: string, reason?: TrackEndReason): void;
    /** Close the connection. The session is forgotten unless `keepSession` is set. */
    drop(options?: { keepSession?: boolean; refuse?: boolean; lag?: number }): void;
    /** Accept connections again after `drop({ refuse: true })`. */
    accept(): void;
    stop(): Promise<void>;
}

/**
 * Start a Lavalink v4 server inside the test process. It keeps the state a real node keeps, reports track
 * starts and ends the way a real node does, and can be told to drop, forget its session or fail.
 */
export async function startMockLavalink(id = "node-1"): Promise<MockLavalink> {
    const http = createServer((request, response) => void handle(request, response));
    const sockets = new WebSocketServer({ noServer: true });
    const started: WeakMap<MockPlayer, Set<string>> = new WeakMap();
    let current: WebSocket | null = null;
    let sessions = 0;
    let session: string | null = null;
    let accepting = true;

    const server: MockLavalink = {
        id,
        players: new Map(),
        requests: [],
        starts: [],
        duplicates: [],
        info: { sourceManagers: ["youtube", "http"], filters: ["timescale", "volume"], plugins: [] },
        intercept: null,
        load,
        respond: null,
        get options() {
            const { port } = http.address() as AddressInfo;
            return { id: server.id, host: "127.0.0.1", port, password: "pass", retryAmount: 1_000, retryDelay: 10, retryBackoff: false };
        },
        send(payload) {
            current?.send(JSON.stringify(payload));
        },
        event(guildId, type, data = {}) {
            server.send({ op: OpCodes.Event, guildId, type, ...data });
        },
        end(guildId, reason = TrackEndReason.Finished) {
            const player = server.players.get(guildId);
            if (!player?.track) return;

            const { track } = player;
            player.track = null;
            server.event(guildId, PlayerEventType.TrackEnd, { track, reason });
        },
        drop({ keepSession = false, refuse = false, lag = 0 } = {}) {
            accepting = !refuse;
            if (!keepSession) {
                session = null;
                server.players.clear();
            }
            const socket = current;
            current = null;

            if (lag) setTimeout(() => socket?.terminate(), lag);
            else socket?.terminate();
        },
        accept() {
            accepting = true;
        },
        async stop() {
            server.drop({ refuse: true });
            sockets.close();
            http.closeAllConnections();
            http.close();
            await once(http, "close");
        },
    };

    async function handle(message: IncomingMessage, response: ServerResponse): Promise<void> {
        const chunks: Buffer[] = [];
        for await (const chunk of message) chunks.push(chunk as Buffer);

        const url = new URL(message.url ?? "/", "http://localhost");
        const [, , , sessionId, , guildId] = url.pathname.split("/");
        const request: MockRequest = {
            method: message.method ?? "GET",
            path: url.pathname,
            guildId,
            body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined,
        };
        server.requests.push(request);

        const reply = (status: number, body?: unknown): void => {
            response.writeHead(status, { "Content-Type": "application/json" });
            response.end(body === undefined ? undefined : JSON.stringify(body));
        };

        const failure = await server.intercept?.(request);
        if (failure) return reply(failure, { timestamp: Date.now(), status: failure, error: "Error", message: "mock", path: url.pathname });

        const answer = server.respond?.(request);
        if (answer) return reply(answer.status, answer.body);

        if (url.pathname === "/v4/info") return reply(200, server.info);
        if (url.pathname === "/v4/loadtracks") return reply(200, server.load(url.searchParams.get("identifier") ?? ""));
        if (!url.pathname.startsWith("/v4/sessions/")) return reply(404, {});
        if (sessionId !== session)
            return reply(404, { timestamp: 0, status: 404, error: "Not Found", message: "Session not found", path: "" });

        if (!guildId) {
            if (request.method === "PATCH") return reply(200, request.body);
            return reply(200, [...server.players.values()]);
        }
        if (request.method === "DELETE") {
            server.players.delete(guildId);
            return reply(204);
        }

        reply(200, update(guildId, request.body ?? {}, url.searchParams.get("noReplace") === "true"));
    }

    function update(guildId: string, body: Record<string, any>, noReplace: boolean): MockPlayer {
        const player = server.players.get(guildId) ?? {
            guildId,
            track: null,
            position: 0,
            paused: false,
            volume: 100,
            filters: {},
            voice: {},
        };
        server.players.set(guildId, player);

        const { track, ...state } = body;

        // Like Lavalink: a new track resumes the player unless told otherwise, and an ignored one changes nothing.
        if (track) {
            const isIgnored: boolean = noReplace && player.track !== null;
            state.paused = isIgnored ? player.paused : (state.paused ?? false);
        }

        Object.assign(player, state);

        if (track?.encoded === null) server.end(guildId, TrackEndReason.Stopped);
        else if (track && !(noReplace && player.track)) {
            server.end(guildId, TrackEndReason.Replaced);
            player.track = track;
            server.starts.push({ guildId, encoded: track.encoded });

            const previous = started.get(player) ?? new Set();
            if (previous.has(track.encoded)) server.duplicates.push({ guildId, encoded: track.encoded });
            started.set(player, previous.add(track.encoded));
            server.event(guildId, PlayerEventType.TrackStart, { track });
        }

        return player;
    }

    http.on("upgrade", (request, socket, head) => {
        if (!accepting) return socket.destroy();

        const resumed = session !== null && request.headers["session-id"] === session;
        sockets.once("headers", (headers) => headers.push(`Session-Resumed: ${resumed}`));
        sockets.handleUpgrade(request, socket, head, (ws) => {
            current = ws;
            if (!resumed) {
                server.players.clear();
                session = `${server.id}-session-${++sessions}`;
            }
            server.send({ op: OpCodes.Ready, resumed, sessionId: session });
        });
    });

    http.listen(0, "127.0.0.1");
    await once(http, "listening");

    return server;
}

function load(identifier: string): Record<string, unknown> {
    const title = identifier.replace(/^\w+:/, "");
    const info = { identifier: title, title, author: "Artist", length: 180_000, isStream: false, isSeekable: true, position: 0 };
    return {
        loadType: "search",
        data: [{ encoded: `enc-${title}`, info: { ...info, uri: null, sourceName: "youtube" }, pluginInfo: {}, userData: {} }],
    };
}
