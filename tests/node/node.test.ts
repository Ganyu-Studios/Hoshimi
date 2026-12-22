import { once } from "node:events";
import { createServer } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OptionError } from "../../src/classes/Errors";
import { EventNames } from "../../src/types/Manager";
import { NodeDestroyReasons, type NodeOptions, State, WebsocketCloseCodes } from "../../src/types/Node";
import type { NodeStructure } from "../../src/types/Structures";
import { HoshimiDefaultOptions } from "../../src/util/constants";
import { onClose, onOpen, onPong, startHeartbeat } from "../../src/util/events/websocket";
import { toHeaderValue } from "../../src/util/functions/node";
import { createRealManager } from "../helpers";

const setup = (options: Partial<NodeOptions> = {}, client: object | undefined = { id: "123", username: "bot" }) => {
    const manager = createRealManager();
    Object.assign(manager.options, { client });
    const emit = vi.spyOn(manager, "emit");
    const node = manager.nodeManager.create({
        host: "127.0.0.1",
        port: 1,
        password: "pass",
        id: "node-1",
        retryAmount: 2,
        retryDelay: 50,
        ...options,
    });

    return { manager, node, emit };
};

/** A node with `connect` replaced, and the clock under control, to look only at the retries. */
const setupRetries = (options: Partial<NodeOptions> = {}) => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { node, emit } = setup(options);
    const connect = vi.spyOn(node, "connect").mockImplementation(() => {});
    return { node, emit, connect };
};

/** The header of the handshake that is really sent. */
const header = (node: NodeStructure, name: string): string =>
    (node.ws as unknown as { _req: { getHeader(name: string): string } })._req.getHeader(name);

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("Node", () => {
    it("builds a secure address keeping the given port", () => {
        const { node } = setup({ host: "example.com", port: 8443, secure: true });

        expect(node.address).toBe("wss://example.com:8443/v4/websocket");
        expect(node.rest.url).toBe("https://example.com:8443");
    });

    it("penalties adds the players, the load and the lost frames", () => {
        const { node } = setup();
        expect(node.penalties).toBe(0);

        node.stats = { players: 2, cpu: { systemLoad: 0.1 }, frameStats: { nulled: 2, deficit: 3 } } as never;
        expect(node.penalties).toBe(2 + Math.round(1.05 ** 10 * 10 - 10) + 3 + 2 * 2);
    });

    it("search refuses an unknown source", () => {
        expect(() => setup().node.search({ query: "hello", source: "invalid" as never })).toThrow(OptionError);
    });
});

describe("Node.connect", () => {
    it.each([
        ["client data", undefined],
        ["client id", { username: "bot" }],
    ])("throws without %s", (missing, client) => {
        const { manager, node } = setup();
        Object.assign(manager.options, { client });

        expect(() => node.connect()).toThrow(`No valid ${missing} provided.`);
    });

    it("identifies the bot, and does nothing when it is already connecting", () => {
        const { node } = setup();
        node.connect();
        const { ws } = node;

        expect(node.state).toBe(State.Connecting);
        expect(node.ready).toBe(false);
        expect(header(node, "authorization")).toBe("pass");
        expect(header(node, "user-id")).toBe("123");
        expect(header(node, "client-name")).toBe("bot");

        node.connect();
        expect(node.ws).toBe(ws);
        node.destroy();
    });

    // Discord gives the name of the bot as it is, and Node throws on a header with an emoji or a line break.
    it.each([
        ["Stelle", "Stelle"],
        ["hoshimi/v0.5.2 (https://example.com)", "hoshimi/v0.5.2 (https://example.com)"],
        ["Stelle 🌟", "Stelle"],
        ["Sténle", "Stnle"],
        ["Ste\r\nlle", "Stelle"],
        ["星見", "fallback"],
        ["   ", "fallback"],
    ])("cleans the header %j", (value, expected) => {
        expect(toHeaderValue(value, "fallback")).toBe(expected);
    });

    it("sends the default name when nothing of the name can be sent", () => {
        const { node } = setup({}, { id: "123", username: "星見" });
        node.connect();

        expect(header(node, "client-name")).toBe(HoshimiDefaultOptions.client.username);
        node.destroy();
    });

    it("can connect again after a socket that could not be built", () => {
        const { node } = setup();
        const address = vi.spyOn(node, "address", "get").mockReturnValue("not-a-valid-url");

        expect(() => node.connect()).toThrow();
        expect(node.state).toBe(State.Idle);

        address.mockRestore();
        node.connect();
        expect(node.state).toBe(State.Connecting);
        node.destroy();
    });
});

describe("Node.disconnect and Node.destroy", () => {
    const info = { code: 4000, reason: "bye" };

    it.each([
        ["disconnect", State.Disconnected, 2, [EventNames.NodeDisconnect]],
        ["destroy", State.Destroyed, 0, [EventNames.NodeDestroy, info]],
    ] as const)("%s closes the socket and emits once", (method, state, retryAmount, [event, ...data]) => {
        const { manager, node, emit } = setup();
        const close = vi.fn();
        node.ws = { removeAllListeners: vi.fn(), on: vi.fn(), close } as never;
        node.sessionId = "s";
        node.session.resuming = true;
        emit.mockClear();

        node[method](info);
        node[method](info);

        expect(close).toHaveBeenCalledExactlyOnceWith(4000, "bye");
        expect(node).toMatchObject({ ws: null, state, retryAmount, sessionId: null, session: { resuming: false } });
        expect(emit.mock.calls.filter(([name]) => name !== EventNames.Debug)).toEqual([[event, node, ...data]]);
        expect(manager.nodeManager.nodes.has("node-1")).toBe(method === "disconnect");
    });

    it.each(["destroy", "disconnect"] as const)("%s reports the error of a node that is still connecting", async (method) => {
        // Accepts the connection and never answers the handshake, so the socket stays connecting.
        const server = createServer().listen(0, "127.0.0.1");
        await once(server, "listening");
        const { node, manager } = setup({ port: (server.address() as { port: number }).port });
        const errors: unknown[] = [];
        manager.on(EventNames.NodeError, (_, error) => errors.push(error));
        node.connect();

        const uncaught: unknown[] = [];
        const listeners = process.listeners("uncaughtException");
        process.removeAllListeners("uncaughtException");
        process.once("uncaughtException", (error) => uncaught.push(error));

        node[method]();
        await new Promise(setImmediate);

        process.removeAllListeners("uncaughtException");
        for (const listener of listeners) process.on("uncaughtException", listener);
        server.close();

        expect(uncaught).toEqual([]);
        expect(errors).toEqual([expect.objectContaining({ message: expect.stringContaining("before the connection was established") })]);
    });
});

describe("Node.reconnect", () => {
    // `Math.random` gives 0, so each delay is half of its target.
    it.each([
        ["always waits the same without backoff", { retryBackoff: false }, [50, 50]],
        ["waits twice as long each time with backoff", {}, [25, 50]],
        ["never waits longer than the limit", { retryAmount: Number.POSITIVE_INFINITY, retryDelayMax: 200 }, [25, 50, 100, 100]],
    ])("%s", (_, options, delays) => {
        const { node, emit, connect } = setupRetries(options);

        for (const [index, delay] of delays.entries()) {
            const left = node.retryAmount;
            node.reconnect();
            expect(emit).toHaveBeenLastCalledWith(EventNames.NodeReconnecting, node, left, delay);

            vi.advanceTimersByTime(delay - 1);
            expect(connect).toHaveBeenCalledTimes(index);
            vi.advanceTimersByTime(1);
            expect(connect).toHaveBeenCalledTimes(index + 1);
            expect(node.retryAmount).toBe(left - 1);
        }
    });

    it("forgets the socket and the session of the lost connection", () => {
        const { node } = setupRetries();
        const removeAllListeners = vi.fn();
        Object.assign(node, { ws: { readyState: 1, removeAllListeners }, sessionId: "old" });
        expect(node.ready).toBe(true);
        node.reconnect();
        vi.advanceTimersByTime(60);

        expect(removeAllListeners).toHaveBeenCalledOnce();
        expect(node).toMatchObject({ ws: null, sessionId: null });
    });

    it("starts over after a successful connection", () => {
        const { node, emit } = setupRetries();
        node.reconnect();
        vi.advanceTimersByTime(25);
        onOpen.call(node, { headers: {} } as never);
        node.reconnect();

        expect(emit).toHaveBeenLastCalledWith(EventNames.NodeReconnecting, node, 2, 25);
        node.destroy();
    });

    it("reports the error and destroys the node when no retries are left", () => {
        const { node, emit } = setupRetries({ retryAmount: 0 });
        const destroy = vi.spyOn(node, "destroy");
        node.reconnect();
        vi.advanceTimersByTime(60);

        expect(emit).toHaveBeenCalledWith(EventNames.NodeError, node, expect.any(Error));
        expect(destroy).toHaveBeenCalledWith({ code: WebsocketCloseCodes.NormalClosure, reason: NodeDestroyReasons.Destroy });
        expect(node.state).toBe(State.Destroyed);
    });

    it("connects once when it is called twice", () => {
        const { node, connect } = setupRetries();
        node.reconnect();
        node.reconnect();
        vi.advanceTimersByTime(500);

        expect(connect).toHaveBeenCalledOnce();
    });

    it.each(["destroy", "disconnect"] as const)("%s ends an infinite retry", (method) => {
        const { node, connect } = setupRetries({ retryAmount: Number.POSITIVE_INFINITY });
        node.reconnect();
        node[method]();
        vi.advanceTimersByTime(60_000);

        expect(connect).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it("brings back a node that was disconnected on purpose, even during a retry, but not a destroyed one", () => {
        const { node, connect } = setupRetries();
        node.reconnect();
        node.disconnect();
        node.reconnect();
        vi.advanceTimersByTime(60);
        expect(connect).toHaveBeenCalledOnce();

        node.destroy();
        node.reconnect();
        vi.advanceTimersByTime(60);
        expect(connect).toHaveBeenCalledOnce();
    });

    it.each([
        ["does not follow a destroy", WebsocketCloseCodes.NormalClosure, NodeDestroyReasons.Destroy, 0],
        ["follows a normal close with another reason", WebsocketCloseCodes.NormalClosure, "", 1],
        ["follows any other close", WebsocketCloseCodes.AbnormalClosure, "", 1],
    ])("%s", async (_, code, reason, times) => {
        const { node } = setup();
        const reconnect = vi.spyOn(node, "reconnect").mockImplementation(() => {});

        // `ws` gives the reason as a Buffer.
        await onClose.call(node, code, Buffer.from(reason));

        expect(reconnect).toHaveBeenCalledTimes(times);
    });
});

describe("heartbeat", () => {
    const start = (interval: number) => {
        vi.useFakeTimers();
        const { node } = setup({ heartbeat: { interval } });
        const ws = { readyState: 1, terminate: vi.fn(), ping: vi.fn(), removeAllListeners: vi.fn(), on: vi.fn(), close: vi.fn() };
        node.ws = ws as never;
        startHeartbeat.call(node);
        return { node, ws };
    };

    it("pings on every interval and ends the connection when no pong answers", () => {
        const { node, ws } = start(1000);

        vi.advanceTimersByTime(1000);
        expect(ws.ping).toHaveBeenCalledTimes(1);
        onPong.call(node);

        vi.advanceTimersByTime(1000);
        expect(ws.ping).toHaveBeenCalledTimes(2);
        expect(ws.terminate).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1000);
        expect(ws.terminate).toHaveBeenCalledTimes(1);
        node.destroy();
    });

    it("is off when the interval is 0, and stops with the node", () => {
        start(0);
        expect(vi.getTimerCount()).toBe(0);

        const { node } = start(1000);
        expect(vi.getTimerCount()).toBe(1);
        node.disconnect();
        expect(vi.getTimerCount()).toBe(0);
    });
});
