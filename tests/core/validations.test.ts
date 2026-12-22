import { describe, expect, it } from "vitest";
import { OptionError } from "../../src/classes/Errors";
import { type HoshimiOptions, SearchSources } from "../../src/types/Manager";
import type { NodeOptions } from "../../src/types/Node";
import { Validations } from "../../src/util/functions/validations";

describe("Validations.validateQuery", () => {
    it.each([
        // A link goes to the node as it is.
        ["https://www.youtube.com/watch?v=1", "https://www.youtube.com/watch?v=1"],
        ["http://localhost:8080/a.mp3", "http://localhost:8080/a.mp3"],
        ["http://192.168.1.5/a.mp3", "http://192.168.1.5/a.mp3"],
        ["cdn.example.com:8080/a.mp3", "cdn.example.com:8080/a.mp3"],
        // Also behind the prefix of a source.
        ["spsearch:https://open.spotify.com/track/abc", "https://open.spotify.com/track/abc"],
        ["spsearch:http://localhost:8080/a.mp3", "http://localhost:8080/a.mp3"],
        // The rest is a search in the given source, unless it names another one.
        ["  never gonna give you up  ", "ytsearch:never gonna give you up"],
        ["artist: song", "ytsearch:artist: song"],
        ["scsearch:some song", "scsearch:some song"],
    ])("reads %j as %j", (query, expected) => {
        expect(Validations.validateQuery({ query, source: SearchSources.Youtube })).toBe(expected);
    });

    it.each(["query", { query: 1, source: "ytsearch" }, { query: "a" }, { query: "a", source: "nope" }])("refuses %j", (query) => {
        expect(() => Validations.validateQuery(query as never)).toThrow(OptionError);
    });
});

/** Values that are not a non-negative integer. */
const badNumbers = [Number.NaN, -1, 2.5, Number.POSITIVE_INFINITY, "25"];
const requesterFn = (requester: unknown) => requester;

/** The options of a manager with one of them, given by its path, changed. */
const withOption = (path: string, value: unknown): HoshimiOptions => {
    const options = { sendPayload: () => {}, nodes: [{ host: "localhost", port: 2333, password: "pass" }], playerOptions: { requesterFn } };
    const keys = path.split(".");
    const last = keys.pop()!;
    let target: any = options;
    for (const key of keys) target = target[key] ??= {};
    target[last] = value;

    return options as never;
};

describe("Validations.validateManagerOptions", () => {
    it.each([
        ["sendPayload", ["nope"], [() => {}]],
        ["defaultSearchSource", ["nope"], [SearchSources.Spotify]],
        ["onMetric", ["nope"], [() => {}]],
        ["client.id", [1], ["1"]],
        ["client.username", [1], ["bot"]],
        ["urlFilter.allow", [[1]], [["example.com", /a/]]],
        ["urlFilter.block", [[1]], [[]]],
        ["searchCache.ttl", badNumbers, [0]],
        ["searchCache.maxSize", badNumbers, [10]],
        ["searchCache.storage", [null, {}, { get() {} }], [new Map()]],
        ["queueOptions.maxHistory", badNumbers, [0, 10]],
        ["queueOptions.resolveAhead", badNumbers, [0]],
        ["queueOptions.autoplayFn", ["nope"], [() => {}]],
        ["queueOptions.storage", [{}], []],
        ["queueOptions.autoPlay", ["nope"], [true]],
        ["playerOptions.requesterFn", ["nope"], [requesterFn]],
        ["playerOptions.autoSkip", ["nope"], [true]],
        ["playerOptions.onDisconnect.voiceRecovery.maxAmount", badNumbers, [3]],
        ["playerOptions.onDisconnect.voiceRecovery.threshold", badNumbers, [3]],
        ["playerOptions.onError.autoDestroy", ["nope"], [true]],
        ["playerOptions.onError.autoStop", ["nope"], [true]],
        ["playerOptions.onError.replaceFn", ["nope"], [() => {}]],
        ["playerOptions.onError.limit.maxAmount", badNumbers, [3]],
        ["playerOptions.onError.limit.threshold", badNumbers, [3]],
        ["playerOptions.onError.limit.destroy", ["nope"], [true]],
        ["playerOptions.onStall.threshold", badNumbers, [3]],
        ["playerOptions.onStall.recover", ["nope"], [true]],
        ["nodeOptions.closeOnError", ["nope"], [true]],
        ["nodeOptions.userAgent", [1], ["bot/v1 (https://example.com)"]],
        ["nodeOptions.sessionOptions.resumable", ["nope"], [true]],
        ["nodeOptions.sessionOptions.timeout", badNumbers, [60]],
        ["nodeOptions.sessionOptions.byLibrary", ["nope"], [true]],
        ["nodeOptions.sessionOptions.resumeFn", ["nope"], [() => {}]],
        ["nodeOptions.sessionOptions.store", [null, {}, { get() {} }], [new Map()]],
        ["nodeOptions.moveOptions.move", ["nope"], [true]],
        ["nodeOptions.moveOptions.recover", ["nope"], [true]],
        ["nodeOptions.moveOptions.filterBy", [1], ["players", () => 0]],
        ["nodeOptions.breaker.maxAmount", badNumbers, [3]],
        ["nodeOptions.breaker.delay", badNumbers, [3]],
        ["nodeOptions.heartbeatOptions.interval", badNumbers, [0]],
        ["restOptions.restTimeout", badNumbers, [5000]],
        ["restOptions.retry.maxAmount", [...badNumbers, 11], [0, 10]],
        ["restOptions.retry.delay", badNumbers, [3]],
    ])("checks %s", (path, bad, good) => {
        for (const value of bad)
            expect(() => Validations.validateManagerOptions(withOption(path, value)), String(value)).toThrow(`'options.${path}'`);
        for (const value of good) expect(() => Validations.validateManagerOptions(withOption(path, value)), String(value)).not.toThrow();
    });

    it("needs at least one node", () => {
        for (const nodes of [undefined, {}, []])
            expect(() => Validations.validateManagerOptions(withOption("nodes", nodes))).toThrow("'options.nodes'");
    });

    it.each<[keyof NodeOptions, unknown[], unknown[]]>([
        ["host", [undefined, 1], ["localhost"]],
        ["port", [undefined, 0, 70_000, 2333.5, Number.NaN], [1, 443, 65_535]],
        ["password", [undefined, 1], ["pass"]],
        ["id", [1], ["node-1"]],
        ["secure", ["nope"], [true]],
        ["regions", ["rotterdam", [1]], [["rotterdam"], []]],
        ["sessionId", [1], ["session"]],
        ["retryAmount", [Number.NaN, -1, 2.5], [0, Number.POSITIVE_INFINITY]],
        ["retryDelay", badNumbers, [20_000]],
        ["restTimeout", badNumbers, [5000]],
        ["heartbeat", ["nope", { interval: Number.NaN }], [{ interval: 0 }]],
        ["closeOnError", ["nope"], [true]],
    ])("checks the %s of a node", (key, bad, good) => {
        const validate = (value: unknown) => () => Validations.validateManagerOptions(withOption(`nodes.0.${key}`, value));

        for (const value of bad) expect(validate(value), String(value)).toThrow("'options.nodes'");
        for (const value of good) expect(validate(value), String(value)).not.toThrow();
    });
});

describe("Validations.validatePlayerOptions", () => {
    it.each([
        ["guildId", [undefined, 1], ["1"]],
        ["voiceId", [undefined, 1], ["1"]],
        ["textId", [1], ["1"]],
        ["region", [1], ["rotterdam"]],
        ["selfDeaf", ["nope"], [true]],
        ["selfMute", ["nope"], [true]],
        // A fraction is fine, since `setVolume` rounds it.
        ["volume", [Number.NaN, Number.POSITIVE_INFINITY, -1, "50"], [0, 50.5]],
    ])("checks %s", (key, bad, good) => {
        const validate = (value: unknown) => () =>
            Validations.validatePlayerOptions({ guildId: "guild", voiceId: "voice", [key]: value } as never);

        for (const value of bad) expect(validate(value), String(value)).toThrow(`'options.${key}'`);
        for (const value of good) expect(validate(value), String(value)).not.toThrow();
    });
});
