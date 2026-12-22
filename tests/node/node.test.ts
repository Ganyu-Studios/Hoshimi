import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("ws", () => {
    class MockWS {
        static OPEN = 1;
        static CONNECTING = 0;
        static instances: MockWS[] = [];

        public readyState = MockWS.CONNECTING;
        public listeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
        public closedWith: { code?: number; reason?: string } = {};
        public url: string;
        public options: unknown;

        constructor(url: string, options?: unknown) {
            this.url = url;
            this.options = options;
            MockWS.instances.push(this);
        }

        on(event: string, handler: (...args: unknown[]) => unknown): this {
            this.listeners[event] ??= [];
            this.listeners[event].push(handler);
            return this;
        }

        close(code?: number, reason?: string): void {
            this.closedWith = { code, reason };
        }

        removeAllListeners(): void {
            this.listeners = {};
        }
    }

    return { WebSocket: MockWS };
});

import { WebSocket } from "ws";
import { NodeError, OptionError } from "../../src/classes/Errors";
import { LyricsManager } from "../../src/classes/node/Lyrics";
import { Node } from "../../src/classes/node/Node";
import { createRoute } from "../../src/classes/node/Route";
import { EventNames, type HoshimiOptions, SearchSources } from "../../src/types/Manager";
import { NodeDestroyReasons, type NodeOptions, PluginNames, State, WebsocketCloseCodes } from "../../src/types/Node";
import { HttpMethods } from "../../src/types/Rest";
import type { LavalinkRoutes } from "../../src/types/Route";
import { onOpen } from "../../src/util/events/websocket";

function createNode(client?: { id?: string; username?: string }, overrides: Partial<NodeOptions> = {}) {
    const emit = vi.fn();
    const nodeManager = {
        manager: {
            emit,
            debug: vi.fn(),
            options: {
                client,
                sendPayload: vi.fn(),
                nodes: [],
                defaultSearchSource: SearchSources.Youtube,
                urlFilter: { allow: [], block: [] },
                searchCache: { ttl: 0 },
                playerOptions: {
                    requesterFn: <T>(requester: unknown) => requester as T,
                },
                nodeOptions: {
                    userAgent: "hoshimi-test/v1 (https://example.com)",
                    closeOnError: true,
                    breaker: { maxAmount: 0, delay: 30000 },
                    sessionOptions: {
                        resumable: false,
                        timeout: 120,
                        byLibrary: false,
                    },
                    heartbeatOptions: {
                        interval: 30000,
                    },
                },
                restOptions: {
                    restTimeout: 120,
                },
            } satisfies HoshimiOptions,
        },
        delete: vi.fn(),
    };

    const node = new Node(nodeManager as never, {
        host: "localhost",
        port: 2333,
        password: "pass",
        id: "node-1",
        retryAmount: 2,
        retryDelay: 50,
        ...overrides,
    });

    return { node, nodeManager, emit };
}

function createLyricsNode(
    sessionId: string | null = "session-1",
    plugins: string[] = [PluginNames.LavaLyrics, PluginNames.JavaLyrics, PluginNames.LavaSrc],
) {
    const request = vi.fn().mockResolvedValue({ lines: [] });

    const node = {
        id: "node-1",
        sessionId,
        state: State.Connected,
        rest: { request, route: createRoute<LavalinkRoutes>(request as never) },
        info: {
            plugins: plugins.map((name) => ({ name })),
            filters: [],
            isNodelink: false,
        },
        isNodelink: () => false,
        nodeManager: {
            manager: {
                emit: vi.fn(),
                debug: vi.fn(),
            },
        },
    };

    return { node, request };
}

describe("Node", () => {
    beforeEach(() => {
        (WebSocket as unknown as { instances: unknown[] }).instances = [];
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("builds a secure address keeping the given port", () => {
        const { node } = createNode({ id: "1", username: "bot" });
        const secureNode = new Node(node.nodeManager, {
            host: "example.com",
            port: 8443,
            password: "pass",
            secure: true,
            id: "secure-1",
        });

        expect(secureNode.options.port).toBe(8443);
        expect(secureNode.address).toBe("wss://example.com:8443/v4/websocket");
        expect(secureNode.rest.url).toBe("https://example.com:8443");
    });

    it("throws when connect is called without client data", () => {
        const { node } = createNode(undefined);

        expect(() => node.connect()).toThrow("No valid client data provided.");
    });

    it("throws when connect is called without client id", () => {
        const { node } = createNode({ username: "bot" });

        expect(() => node.connect()).toThrow("No valid client id provided.");
    });

    it("connect creates websocket and registers handlers", () => {
        const { node } = createNode({ id: "123", username: "bot" });

        node.connect();

        const instances = WebSocket as unknown as { instances: Array<Record<string, unknown>> };
        const ws = instances.instances[0]!;

        expect(node.state).toBe(State.Connecting);
        expect(ws.url).toBe("ws://localhost:2333/v4/websocket");
        expect(Object.keys(ws.listeners as Record<string, unknown>)).toEqual(
            expect.arrayContaining(["upgrade", "close", "error", "message"]),
        );

        const headers = (ws.options as { headers: Record<string, string> }).headers;
        expect(headers.Authorization).toBe("pass");
        expect(headers["User-Id"]).toBe("123");
        expect(headers["Client-Name"]).toBe("bot");
        expect(headers["User-Agent"]).toContain("hoshimi-test");
    });

    it("connect is a no-op when node is already connected", () => {
        const { node } = createNode({ id: "123", username: "bot" });
        node.state = State.Connected;

        node.connect();

        const instances = WebSocket as unknown as { instances: unknown[] };
        expect(instances.instances.length).toBe(0);
    });

    it("ready getter reflects websocket OPEN state", () => {
        const { node } = createNode({ id: "123", username: "bot" });

        node.connect();

        const instances = WebSocket as unknown as { OPEN: number; instances: Array<{ readyState: number }> };
        instances.instances[0]!.readyState = instances.OPEN;

        expect(node.ready).toBe(true);
    });

    it("penalties returns 0 without stats and computes value with stats", () => {
        const { node } = createNode({ id: "123", username: "bot" });

        expect(node.penalties).toBe(0);

        node.stats = {
            players: 2,
            playingPlayers: 1,
            uptime: 10,
            memory: { free: 1, used: 1, allocated: 2, reservable: 3 },
            cpu: { cores: 1, systemLoad: 0.1, lavalinkLoad: 0.1 },
            frameStats: { sent: 0, nulled: 2, deficit: 3 },
        } as never;

        const cpuPenalty = Math.round(1.05 ** (100 * 0.1) * 10 - 10);
        const framePenalty = 3 + 2 * 2;

        expect(node.penalties).toBe(2 + cpuPenalty + framePenalty);
    });

    it("search builds identifier and delegates request to rest", async () => {
        const { node } = createNode({ id: "123", username: "bot" });
        const requestSpy = vi.spyOn(node.rest, "request").mockResolvedValue(null);

        await node.search({ query: "hello world", source: SearchSources.Youtube });

        expect(requestSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                endpoint: "/loadtracks",
                method: HttpMethods.Get,
                params: { identifier: "ytsearch:hello world" },
            }),
        );
    });

    it("search throws OptionError for invalid source", async () => {
        const { node } = createNode({ id: "123", username: "bot" });

        expect(() => node.search({ query: "hello", source: "invalid-source" as never })).toThrow(OptionError);
    });

    it("disconnect closes websocket, clears listeners and emits event", () => {
        const { node, emit } = createNode({ id: "123", username: "bot" });

        node.connect();
        node.disconnect({ code: 1000, reason: "bye" });

        const instances = WebSocket as unknown as { instances: Array<{ closedWith: { code?: number; reason?: string } }> };
        const ws = instances.instances[0]!;

        expect(ws.closedWith).toEqual({ code: 1000, reason: "bye" });
        expect(node.ws).toBeNull();
        expect(node.state).toBe(State.Disconnected);
        expect(emit).toHaveBeenCalledWith(EventNames.NodeDisconnect, node);
    });

    it("destroy closes websocket, emits event and deletes from manager", () => {
        const { node, emit, nodeManager } = createNode({ id: "123", username: "bot" });

        node.connect();
        node.destroy({ code: 4000, reason: "destroy-test" });

        expect(node.ws).toBeNull();
        expect(node.state).toBe(State.Destroyed);
        expect(node.retryAmount).toBe(0);
        expect(emit).toHaveBeenCalledWith(EventNames.NodeDestroy, node, { code: 4000, reason: "destroy-test" });
        expect(nodeManager.delete).toHaveBeenCalledWith("node-1");
    });

    it("reconnect retries and calls connect when retries remain", () => {
        vi.useFakeTimers();

        const { node, emit } = createNode({ id: "123", username: "bot" }, { retryBackoff: false });
        node.state = State.Connected;
        node.ws = { removeAllListeners: vi.fn() } as never;

        const connectSpy = vi.spyOn(node, "connect").mockImplementation(() => undefined);

        node.reconnect();

        expect(emit).toHaveBeenCalledWith(EventNames.NodeReconnecting, node, 2, 50);

        vi.advanceTimersByTime(60);

        expect(node.retryAmount).toBe(1);
        expect(connectSpy).toHaveBeenCalledTimes(1);
    });

    it("reconnect brings back a node left disconnected on purpose, but never a destroyed one", () => {
        vi.useFakeTimers();

        const { node } = createNode({ id: "123", username: "bot" }, { retryBackoff: false });
        const connectSpy = vi.spyOn(node, "connect").mockImplementation(() => undefined);

        node.state = State.Connected;
        node.disconnect();
        expect(node.state).toBe(State.Disconnected);

        node.reconnect();
        vi.advanceTimersByTime(60);
        expect(connectSpy).toHaveBeenCalledTimes(1);

        node.state = State.Destroyed;
        node.reconnect();
        vi.advanceTimersByTime(60);
        expect(connectSpy).toHaveBeenCalledTimes(1);
    });

    it("reconnect works again after a disconnect during a pending retry", () => {
        vi.useFakeTimers();

        const { node } = createNode({ id: "123", username: "bot" }, { retryBackoff: false });
        const connectSpy = vi.spyOn(node, "connect").mockImplementation(() => undefined);

        node.reconnect();
        node.disconnect();
        node.reconnect();
        vi.advanceTimersByTime(60);

        expect(connectSpy).toHaveBeenCalledOnce();
    });

    it("reconnect emits error and destroys when retries are exhausted", () => {
        vi.useFakeTimers();

        const { node, emit } = createNode({ id: "123", username: "bot" }, { retryBackoff: false });
        node.state = State.Connected;
        node.retryAmount = 0;

        const destroySpy = vi.spyOn(node, "destroy").mockImplementation(() => undefined);

        node.reconnect();
        vi.advanceTimersByTime(60);

        expect(destroySpy).toHaveBeenCalledWith({
            code: WebsocketCloseCodes.NormalClosure,
            reason: NodeDestroyReasons.Destroy,
        });
        expect(emit).toHaveBeenCalledWith(EventNames.NodeError, node, expect.any(Error));
    });

    it("reconnect grows the delay with exponential backoff and jitter", () => {
        vi.useFakeTimers();
        // Equal jitter with random() === 0 collapses to exactly half the target, making it deterministic.
        const random = vi.spyOn(Math, "random").mockReturnValue(0);

        const { node, emit } = createNode({ id: "123", username: "bot" }); // backoff on by default
        node.state = State.Connected;
        node.ws = { removeAllListeners: vi.fn() } as never;
        vi.spyOn(node, "connect").mockImplementation(() => undefined);

        // attempt 0: target = base (50), delay = 25
        node.reconnect();
        expect(emit).toHaveBeenLastCalledWith(EventNames.NodeReconnecting, node, 2, 25);
        vi.advanceTimersByTime(25);
        expect(node.retryAmount).toBe(1);

        // attempt 1: target = base * 2 (100), delay = 50
        node.reconnect();
        expect(emit).toHaveBeenLastCalledWith(EventNames.NodeReconnecting, node, 1, 50);

        random.mockRestore();
    });

    it("reconnect grows the delay up to the cap with an infinite retryAmount", () => {
        vi.useFakeTimers();
        const random = vi.spyOn(Math, "random").mockReturnValue(0);

        const { node, emit } = createNode({ id: "123", username: "bot" }, { retryAmount: Number.POSITIVE_INFINITY, retryDelayMax: 200 });
        vi.spyOn(node, "connect").mockImplementation(() => undefined);

        for (const delay of [25, 50, 100, 100]) {
            node.reconnect();
            expect(emit).toHaveBeenLastCalledWith(EventNames.NodeReconnecting, node, Number.POSITIVE_INFINITY, delay);
            vi.advanceTimersByTime(delay);
        }

        random.mockRestore();
    });

    it("reconnect connects once when it is called twice", () => {
        vi.useFakeTimers();

        const { node } = createNode({ id: "123", username: "bot" }, { retryAmount: Number.POSITIVE_INFINITY, retryBackoff: false });
        const connectSpy = vi.spyOn(node, "connect").mockImplementation(() => undefined);

        node.reconnect();
        node.reconnect();
        vi.advanceTimersByTime(500);

        expect(connectSpy).toHaveBeenCalledOnce();
    });

    it.each(["destroy", "disconnect"] as const)("%s ends an infinite retry", (method) => {
        vi.useFakeTimers();

        const { node } = createNode({ id: "123", username: "bot" }, { retryAmount: Number.POSITIVE_INFINITY });
        const connectSpy = vi.spyOn(node, "connect").mockImplementation(() => undefined);

        node.reconnect();
        node[method]();
        vi.advanceTimersByTime(60_000);

        expect(connectSpy).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("reconnect starts the backoff over after a successful connection", () => {
        vi.useFakeTimers();
        const random = vi.spyOn(Math, "random").mockReturnValue(0);

        const { node, emit } = createNode({ id: "123", username: "bot" }, { retryAmount: Number.POSITIVE_INFINITY });
        vi.spyOn(node, "connect").mockImplementation(() => undefined);

        node.reconnect();
        vi.advanceTimersByTime(25);
        onOpen.call(node, { headers: {} } as never);
        node.reconnect();

        expect(emit).toHaveBeenLastCalledWith(EventNames.NodeReconnecting, node, Number.POSITIVE_INFINITY, 25);

        node.destroy();
        random.mockRestore();
    });
});

describe("LyricsManager", () => {
    it("current returns null when there is no session", async () => {
        const { node, request } = createLyricsNode(null);
        const manager = new LyricsManager(node as never);

        const result = await manager.current("guild-1");

        expect(result).toBeNull();
        expect(request).not.toHaveBeenCalled();
    });

    it("sends nothing while the node is not connected, even with a session", async () => {
        const { node, request } = createLyricsNode("sess-1");
        node.state = State.Disconnected;
        const manager = new LyricsManager(node as never);

        expect(await manager.current("guild-1")).toBeNull();
        expect(await manager.get({ encoded: "abc" } as never)).toBeNull();
        await manager.subscribe("guild-1");
        await manager.unsubscribe("guild-1");

        expect(request).not.toHaveBeenCalled();
    });

    it("current requests current lyrics with params", async () => {
        const { node, request } = createLyricsNode("sess-1");
        const manager = new LyricsManager(node as never);

        await manager.current("guild-1", true);

        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                endpoint: "/sessions/sess-1/players/guild-1/track/lyrics",
                method: HttpMethods.Get,
                params: { skipTrackSource: "true" },
            }),
        );
    });

    it("get requests track lyrics", async () => {
        const { node, request } = createLyricsNode("sess-1");
        const manager = new LyricsManager(node as never);

        await manager.get({ encoded: "abc" } as never, false);

        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                endpoint: "/lyrics",
                method: HttpMethods.Get,
                params: { track: "abc", skipTrackSource: "false" },
            }),
        );
    });

    it("subscribe and unsubscribe call expected REST endpoints", async () => {
        const { node, request } = createLyricsNode("sess-1");
        const manager = new LyricsManager(node as never);

        await manager.subscribe("guild-1", true);
        await manager.unsubscribe("guild-1");

        expect(request).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                endpoint: "/sessions/sess-1/players/guild-1/lyrics/subscribe",
                method: HttpMethods.Post,
                params: { skipTrackSource: "true" },
            }),
        );
        expect(request).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ endpoint: "/sessions/sess-1/players/guild-1/lyrics/subscribe", method: HttpMethods.Delete }),
        );
    });

    it("throws NodeError when required plugins are missing", async () => {
        const { node } = createLyricsNode("sess-1", []);
        const manager = new LyricsManager(node as never);

        await expect(manager.current("guild-1")).rejects.toThrow(NodeError);
    });
});
