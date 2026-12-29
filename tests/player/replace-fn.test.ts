import { afterEach, describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { LoopMode, PlayerEventType, TrackEndReason } from "../../src/types/Player";
import { connect, next, titles, track, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (replaceFn: () => unknown, queued = ["A", "B"]) => {
    context = await connect(1, { playerOptions: { onError: { replaceFn: replaceFn as never } } });
    const player = await context.createPlayer("g", queued);
    await playing("A");
    return player;
};

const playing = (title: string) => until(() => context.server.players.get("g")?.track?.encoded === `enc-${title}`);
const fail = () => context.server.end("g", TrackEndReason.LoadFailed);

describe("onError.replaceFn", () => {
    it("plays the replacement and keeps the queue", async () => {
        const replaceFn = vi.fn(() => track("A2"));
        const player = await start(replaceFn);
        const failed = player.queue.current;
        fail();
        await playing("A2");

        expect(replaceFn).toHaveBeenCalledWith(player, failed);
        expect(titles(player)).toEqual(["B"]);
    });

    it("replaces a stuck track", async () => {
        const player = await start(() => track("A2"));
        context.server.event("g", PlayerEventType.TrackStuck, { track: context.server.players.get("g")?.track, thresholdMs: 1 });
        await playing("A2");

        expect(titles(player)).toEqual(["B"]);
    });

    it("replaces the last track of the queue", async () => {
        await start(() => track("A2"), ["A"]);
        fail();
        await playing("A2");
    });

    it("repeats the replacement, not the failed track, with the track loop", async () => {
        const player = await start(() => track("A2"));
        player.setLoop(LoopMode.Track);
        fail();
        await playing("A2");
        context.server.end("g");
        await until(() => context.server.starts.length === 3);

        expect(context.server.starts.map((start) => start.encoded)).toEqual(["enc-A", "enc-A2", "enc-A2"]);
        expect(titles(player)).toEqual(["B"]);
    });

    it("plays the next track when there is no replacement", async () => {
        await start(() => null);
        fail();
        await playing("B");
    });

    it("reports an error of the function and plays the next track", async () => {
        const error = new Error("lookup failed");
        await start(() => Promise.reject(error));
        const reported = next(context.manager, EventNames.PlayerError);
        fail();

        expect((await reported)[1]).toBe(error);
        await playing("B");
    });

    it("plays nothing when the player is stopped during the lookup", async () => {
        let answer = (_: unknown): void => {};
        const player = await start(() => new Promise((resolve) => (answer = resolve)));
        fail();
        await new Promise((resolve) => setTimeout(resolve, 20));
        await player.stop({ destroy: false });
        answer(track("A2"));
        await until(() => !player.queue.current);
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(context.server.starts).toHaveLength(1);
        expect(titles(player)).toEqual(["B"]);
    });

    it("is not asked for a track that ended normally or was skipped", async () => {
        const replaceFn = vi.fn(() => null);
        const player = await start(replaceFn, ["A", "B", "C"]);
        context.server.end("g");
        await playing("B");
        await player.skip();
        await playing("C");

        expect(replaceFn).not.toHaveBeenCalled();
    });

    it("is not asked for a stuck track that went on and ended on another node", async () => {
        const replaceFn = vi.fn(() => null);
        context = await connect(2, {
            nodeOptions: { moveOptions: { move: true } },
            playerOptions: { onError: { replaceFn } },
        });
        const [first, second] = context.servers;
        await context.createPlayer("g", ["A", "B"]);
        await playing("A");

        // The node goes away while it is asked to stop the stuck track.
        first!.intercept = async (request) => {
            if (request.body?.track?.encoded !== null) return undefined;

            first!.drop({ refuse: true });
            await until(() => second!.starts.length === 1);
            return 503;
        };
        first!.event("g", PlayerEventType.TrackStuck, { track: { encoded: "enc-A" }, thresholdMs: 1 });
        await until(() => second!.starts.length === 1);
        await new Promise((resolve) => setTimeout(resolve, 20));
        second!.end("g");
        await until(() => second!.starts.length === 2);

        expect(replaceFn).not.toHaveBeenCalled();
    });
});
