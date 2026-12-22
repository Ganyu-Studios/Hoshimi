import { afterEach, describe, expect, it, vi } from "vitest";
import { RestError } from "../../src/classes/Errors";
import type { HoshimiOptions } from "../../src/types/Manager";
import { PluginNames, State } from "../../src/types/Node";
import type { NodeStructure } from "../../src/types/Structures";
import { createRealManager } from "../helpers";

/** A connected node whose requests are answered in order, and with `{ ok: true }` after the last one. */
const setup = (answers: Array<Response | Error> = [], options?: Partial<HoshimiOptions>) => {
    const manager = createRealManager(options);
    const node = manager.nodeManager.create({ host: "localhost", port: 2333, password: "secret", id: "node-1" });
    node.state = State.Connected;
    node.sessionId = "s";
    node.info = { plugins: [{ name: PluginNames.LavaLyrics }, { name: PluginNames.LavaSrc }] } as never;

    const fetch = vi.fn(async (_url: string, _options: RequestInit): Promise<Response> => {
        const answer = answers.shift() ?? Response.json({ ok: true });
        if (answer instanceof Error) throw answer;
        return answer;
    });
    vi.stubGlobal("fetch", fetch);

    /** What was sent, as `METHOD /path?query` and the body. */
    const sent = () =>
        fetch.mock.calls.map(([url, { method, body }]) => {
            const { pathname, search } = new URL(url);
            return [`${method} ${pathname}${search.replace(/[?&]trace=true$/, "")}`, body && JSON.parse(body as string)];
        });

    return { manager, node, fetch, sent };
};

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** Each method that needs a session, the request it sends, and its result when it cannot send it. */
const methods: Array<[string, (node: NodeStructure) => Promise<unknown>, [string, unknown?], unknown]> = [
    [
        "updatePlayer",
        (node) => node.updatePlayer({ guildId: "g", noReplace: true, playerOptions: { paused: true } }),
        ["PATCH /v4/sessions/s/players/g?noReplace=true", { paused: true }],
        null,
    ],
    [
        "updatePlayer without noReplace",
        (node) => node.updatePlayer({ guildId: "g", playerOptions: { volume: 50 } }),
        ["PATCH /v4/sessions/s/players/g?noReplace=false", { volume: 50 }],
        null,
    ],
    [
        "stopPlayer",
        (node) => node.stopPlayer("g"),
        ["PATCH /v4/sessions/s/players/g?noReplace=false", { paused: false, track: { encoded: null } }],
        null,
    ],
    ["destroyPlayer", (node) => node.destroyPlayer("g"), ["DELETE /v4/sessions/s/players/g"], undefined],
    ["getPlayers", (node) => node.getPlayers(), ["GET /v4/sessions/s/players"], []],
    [
        "updateSession",
        (node) => node.updateSession({ resuming: true, timeout: 60 }),
        ["PATCH /v4/sessions/s", { resuming: true, timeout: 60 }],
        null,
    ],
    [
        "lyrics.current",
        (node) => node.lyricsManager.current("g", true),
        ["GET /v4/sessions/s/players/g/track/lyrics?skipTrackSource=true"],
        null,
    ],
    ["lyrics.get", (node) => node.lyricsManager.get({ encoded: "abc" } as never), ["GET /v4/lyrics?track=abc&skipTrackSource=false"], null],
    [
        "lyrics.subscribe",
        (node) => node.lyricsManager.subscribe("g", true),
        ["POST /v4/sessions/s/players/g/lyrics/subscribe?skipTrackSource=true"],
        undefined,
    ],
    ["lyrics.unsubscribe", (node) => node.lyricsManager.unsubscribe("g"), ["DELETE /v4/sessions/s/players/g/lyrics/subscribe"], undefined],
];

describe("node requests", () => {
    it.each(methods)("%s sends its request", async (_, run, [line, body]) => {
        const { node, sent } = setup();
        await run(node);

        expect(sent()).toEqual([[line, body]]);
    });

    it.each(methods)("%s sends nothing without a session or a connection", async (_, run, __, result) => {
        const { node, sent } = setup();

        node.state = State.Disconnected;
        expect(await run(node)).toEqual(result);

        Object.assign(node, { state: State.Connected, sessionId: null });
        expect(await run(node)).toEqual(result);

        expect(sent()).toEqual([]);
    });

    it("updates the local player before the request goes out", async () => {
        const { manager, node, fetch } = setup();
        const player = { paused: false, playing: true, volume: 100 };
        vi.spyOn(manager.playerManager, "get").mockReturnValue(player as never);

        const update = node.updatePlayer({ guildId: "g", playerOptions: { paused: true, volume: 30 } });
        expect(player).toMatchObject({ paused: true, playing: false, volume: 30 });

        await update;
        expect(fetch).toHaveBeenCalledOnce();
    });

    it("returns the players of the node, and none for an empty answer", async () => {
        const { node } = setup([Response.json([{ guildId: "g" }]), new Response(null, { status: 204 })]);

        expect(await node.getPlayers()).toEqual([{ guildId: "g" }]);
        expect(await node.getPlayers()).toEqual([]);
    });

    it("stores the session the node answers, and keeps it when it answers nothing", async () => {
        const session = { resuming: true, timeout: 60 };
        const { node } = setup([Response.json(session), new Response(null, { status: 204 })]);

        expect(await node.updateSession(session)).toEqual(session);
        expect(await node.updateSession({ resuming: false })).toBeNull();
        expect(node.session).toEqual(session);
    });

    it.each(methods.filter(([name]) => name.startsWith("lyrics")))("%s needs a lyrics plugin", async (_, run) => {
        const { node, sent } = setup();
        node.info!.plugins = [];

        await expect(run(node)).rejects.toThrow("plugin capabilities: lyrics");
        expect(sent()).toEqual([]);
    });
});

describe("Rest", () => {
    it("sends the password and the user agent, and never logs the password", async () => {
        const { manager, node, fetch } = setup([], { nodeOptions: { userAgent: "hoshimi-test/v1 (https://example.com)" } });
        const messages: string[] = [];
        manager.on("debug", (_, message) => void messages.push(message));

        await node.updatePlayer({ guildId: "g", playerOptions: { paused: true } });

        expect(fetch.mock.calls[0]![0]).toBe("http://localhost:2333/v4/sessions/s/players/g?noReplace=false&trace=true");
        expect(fetch.mock.calls[0]![1].headers).toMatchObject({
            Authorization: "secret",
            "User-Agent": "hoshimi-test/v1 (https://example.com)",
        });
        expect(messages.join("\n")).toContain('Body: {"paused":true}');
        expect(messages.join("\n")).not.toContain("secret");
    });

    it("exposes the url and the session of the node", () => {
        const { node } = setup();

        expect(node.rest.restUrl).toBe("http://localhost:2333");
        expect(node.rest.sessionId).toBe("s");
    });

    it("sends a GET to /v4 unless told otherwise", async () => {
        const { node, sent } = setup();
        await node.rest.request({ endpoint: "/info" });

        expect(sent()).toEqual([["GET /v4/info", undefined]]);
    });

    it("sends raw routes outside /v4 and reads a plain text answer", async () => {
        const { node, sent } = setup([new Response("4.0.8")]);

        expect(await node.rest.raw.version.get()).toBe("4.0.8");
        expect(sent()).toEqual([["GET /version", undefined]]);
    });

    it.each(["application/json", "application/json; charset=utf-8", null])("reads an answer of the type %s as JSON", async (type) => {
        const answer = new Response('{"version":"4"}');
        answer.headers.delete("content-type");
        if (type) answer.headers.set("content-type", type);
        const { node } = setup([answer]);

        expect(await node.rest.route.info.get()).toEqual({ version: "4" });
    });

    it("throws the error of the node, or one of its own when the node gives none", async () => {
        const error = { timestamp: 1, status: 400, error: "Bad Request", message: "invalid", path: "/v4/info" };
        const { node } = setup([Response.json(error, { status: 400 }), new Response("<html>", { status: 500 }), new Error("network down")]);

        const failure: RestError = await node.rest.route.info.get().then(
            () => expect.unreachable(),
            (reason) => reason,
        );
        expect(failure).toBeInstanceOf(RestError);
        expect(failure).toMatchObject({ status: 400, error: "Bad Request", path: "/v4/info" });

        await expect(node.rest.route.info.get()).rejects.toMatchObject({ status: 500, error: "Unknown Error" });
        await expect(node.rest.route.info.get()).rejects.toThrow("network down");
    });

    it("keeps the player and session shortcuts of the node", async () => {
        const { node, sent } = setup([], {});
        await node.rest.updatePlayer({ guildId: "g", playerOptions: { paused: true } });
        await node.rest.stopPlayer("g");
        await node.rest.destroyPlayer("g");
        await node.rest.getPlayers();
        await node.rest.updateSession({ resuming: true });

        expect(sent().map(([line]) => line)).toEqual([
            "PATCH /v4/sessions/s/players/g?noReplace=false",
            "PATCH /v4/sessions/s/players/g?noReplace=false",
            "DELETE /v4/sessions/s/players/g",
            "GET /v4/sessions/s/players",
            "PATCH /v4/sessions/s",
        ]);
    });
});
