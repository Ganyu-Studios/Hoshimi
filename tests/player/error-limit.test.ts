import { afterEach, describe, expect, it } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { PlayerEventType, TrackEndReason } from "../../src/types/Player";
import { connect, next, titles, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (limit: { maxAmount?: number; threshold?: number; destroy?: boolean }) => {
    context = await connect(1, { playerOptions: { onError: { limit } } });
    return context.createPlayer("g", ["A", "B", "C", "D"]);
};

const playing = (title: string) => until(() => context.server.players.get("g")?.track?.encoded === `enc-${title}`);

const fail = (): void => {
    const { server } = context;
    server.event("g", PlayerEventType.TrackException, { track: server.players.get("g")?.track, exception: { message: "boom" } });
    server.end("g", TrackEndReason.LoadFailed);
};

const stick = (): void =>
    context.server.event("g", PlayerEventType.TrackStuck, { track: context.server.players.get("g")?.track, thresholdMs: 1 });

describe("onError.limit", () => {
    it("stops and keeps the queue when errors reach the limit", async () => {
        const player = await start({ maxAmount: 2 });
        await playing("A");
        fail();
        await playing("B");
        fail();
        await until(() => !player.queue.current);

        expect(titles(player)).toEqual(["C", "D"]);
        expect(player.playing).toBe(false);
        expect(context.server.starts).toHaveLength(2);
    });

    it("counts stuck tracks together with errors", async () => {
        const player = await start({ maxAmount: 2 });
        await playing("A");
        fail();
        await playing("B");
        stick();
        await until(() => !player.queue.current);

        expect(titles(player)).toEqual(["C", "D"]);
        expect(context.server.players.get("g")?.track).toBeNull();
    });

    it("plays the next track and counts from zero after the limit was reached", async () => {
        const player = await start({ maxAmount: 2 });
        await playing("A");
        fail();
        await playing("B");
        fail();
        await until(() => !player.queue.current);

        await player.play();
        await playing("C");
        fail();
        await playing("D");

        expect(player.queue.current?.info.title).toBe("D");
    });

    it("destroys the player when destroy is set", async () => {
        const player = await start({ maxAmount: 1, destroy: true });
        const destroyed = next(context.manager, EventNames.PlayerDestroy);
        await playing("A");
        stick();

        expect((await destroyed)[1]).toBe("Player-TrackError");
        expect(player.destroyed).toBe(true);
    });

    it("forgets failures older than the threshold", async () => {
        await start({ maxAmount: 2, threshold: 20 });
        await playing("A");
        fail();
        await playing("B");
        await new Promise((resolve) => setTimeout(resolve, 40));
        fail();

        await playing("C");
    });

    it("keeps advancing by default", async () => {
        await start({});
        for (const title of ["A", "B", "C"]) {
            await playing(title);
            fail();
        }

        await playing("D");
    });
});
