import { afterEach, describe, expect, it } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { PlayerEventType, TrackEndReason } from "../../src/types/Player";
import { connect, next, titles, track, until } from "./harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const encoded = (guildId: string) => context.server.players.get(guildId)?.track?.encoded;

describe("against a mock Lavalink server", () => {
    it("plays through the queue as tracks end", async () => {
        context = await connect();
        await context.createPlayer("g", ["A", "B"]);
        const ended = next(context.manager, EventNames.QueueEnd);

        await until(() => encoded("g") === "enc-A");
        context.server.end("g");
        await until(() => encoded("g") === "enc-B");
        context.server.end("g");
        await ended;

        expect(context.server.starts.map((start) => start.encoded)).toEqual(["enc-A", "enc-B"]);
    });

    it("resumes every player once after the node restarts with a new session", async () => {
        context = await connect(1, { nodeOptions: { sessionOptions: { byLibrary: true } } });
        const { server, manager, createPlayers } = context;
        const guilds = Array.from({ length: 1_000 }, (_, index) => `g${index}`);
        await createPlayers(guilds, ["A", "B"]);
        const ready = next(manager, EventNames.NodeReady);
        server.starts.length = 0;

        server.drop();
        await ready;

        expect(server.starts.map((start) => start.guildId).sort()).toEqual(guilds.sort());
        expect(server.starts.every((start) => start.encoded === "enc-A")).toBe(true);
        expect([...manager.players.values()].every((player) => titles(player).join() === "B")).toBe(true);
    }, 30_000);

    it("moves 200 players to another node when theirs goes away", async () => {
        context = await connect(2, { nodeOptions: { moveOptions: { move: true } } });
        const { servers, createPlayers } = context;
        await createPlayers(
            Array.from({ length: 200 }, (_, index) => `g${index}`),
            ["A"],
        );

        servers[0]!.drop({ refuse: true });
        await until(() => servers[1]!.starts.length === 200);

        expect(new Set(servers[1]!.starts.map((start) => start.guildId)).size).toBe(200);
    });

    it("advances once when the node reports an end twice", async () => {
        context = await connect();
        const { server, createPlayer } = context;
        const player = await createPlayer("g", ["A", "B", "C"]);
        const ended = server.players.get("g")!.track;

        server.event("g", PlayerEventType.TrackEnd, { track: ended, reason: TrackEndReason.LoadFailed });
        server.end("g", TrackEndReason.LoadFailed);
        await until(() => server.starts.length === 2);
        await next(context.manager, EventNames.TrackStart);

        expect(player.queue.current?.info.title).toBe("B");
        expect(titles(player)).toEqual(["C"]);
    });

    it("advances once past a stuck track", async () => {
        context = await connect();
        const { server, createPlayer } = context;
        const player = await createPlayer("g", ["A", "B", "C"]);

        server.event("g", PlayerEventType.TrackStuck, { track: server.players.get("g")!.track, thresholdMs: 10_000 });
        await until(() => encoded("g") === "enc-B");

        expect(titles(player)).toEqual(["C"]);
    });

    it("rejects a play the node refuses", async () => {
        context = await connect();
        const { server, createPlayer } = context;
        const player = await createPlayer("g");
        server.intercept = ({ body }) => (body?.track ? 500 : undefined);
        await player.queue.add(track("A"));

        await expect(player.play()).rejects.toThrow("500");
    });
});
