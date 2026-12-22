import { afterEach, describe, expect, it, vi } from "vitest";
import { DestroyReasons, EventNames, type HoshimiOptions } from "../../src/types/Manager";
import { LoopMode, PlayerEventType, TrackEndReason } from "../../src/types/Player";
import { setupPlayer } from "../helpers";
import { connect, next, titles, until } from "../mock/harness";

type ErrorOptions = NonNullable<NonNullable<HoshimiOptions["playerOptions"]>["onError"]>;

describe("onError", () => {
    const setup = (onError?: ErrorOptions) => {
        const context = setupPlayer({ playerOptions: { onError } });
        const fail = async (): Promise<void> => {
            const track = context.A.toJSON();
            await context.send(PlayerEventType.TrackException, { track, exception: { message: "boom", severity: "common" } });
            await context.send(PlayerEventType.TrackEnd, { track, reason: TrackEndReason.LoadFailed });
        };
        return { ...context, fail };
    };

    it("plays the next track by default", async () => {
        const { player, B, listen, fail } = setup();
        const failed = listen(EventNames.TrackError);
        await fail();

        expect(failed).toHaveBeenCalledOnce();
        expect(player.queue.current).toBe(B);
    });

    it("autoDestroy destroys the player", async () => {
        const { player, listen, fail } = setup({ autoDestroy: true });
        const destroyed = listen(EventNames.PlayerDestroy);
        await fail();

        expect(destroyed).toHaveBeenCalledExactlyOnceWith(player, DestroyReasons.TrackError);
    });

    it("autoStop stops and keeps the queue, and the next play() goes on", async () => {
        const { player, B, fail } = setup({ autoStop: true });
        await fail();

        expect(player.playing).toBe(false);
        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["B"]);

        await player.play();
        expect(player.queue.current).toBe(B);
        expect(await player.data.get("internal_errorStopped")).toBeUndefined();
    });
});

describe("a stuck track", () => {
    const setup = () => {
        const context = setupPlayer();
        const stuck = () => context.send(PlayerEventType.TrackStuck, { track: context.A.toJSON(), thresholdMs: 10_000 });
        return { ...context, stuck };
    };

    it.each([
        ["without a loop", LoopMode.Off, []],
        ["with the track loop", LoopMode.Track, []],
        ["with the queue loop, which applies once", LoopMode.Queue, ["A"]],
    ])("is stopped, and its end plays the next one %s", async (_, loop, queued) => {
        const { node, player, A, B, stuck, end } = setup();
        player.setLoop(loop);
        await stuck();

        expect(node.updatePlayer).toHaveBeenCalledExactlyOnceWith({ guildId: "guild-1", playerOptions: { track: { encoded: null } } });
        expect(player.queue.current).toBe(A);

        await end(A, TrackEndReason.Stopped);
        expect(player.queue.current).toBe(B);
        expect(titles(player)).toEqual(queued);
        expect(titles(player.queue.history)).toEqual(["A"]);
    });

    it("does not stop the one that already replaced it", async () => {
        const { node, player, B, stuck, end } = setup();
        await end();
        vi.mocked(node.updatePlayer).mockClear();
        await stuck();

        expect(player.queue.current).toBe(B);
        expect(node.updatePlayer).not.toHaveBeenCalled();
    });
});

describe("onError.limit", () => {
    let context: Awaited<ReturnType<typeof connect>>;

    afterEach(() => context.close());

    const start = async (limit: ErrorOptions["limit"]) => {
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

    it.each([
        ["errors", fail],
        ["errors and stuck tracks together", stick],
    ])("stops and keeps the queue when %s reach it, then counts from zero", async (_, last) => {
        const player = await start({ maxAmount: 2 });
        await playing("A");
        fail();
        await playing("B");
        last();
        await until(() => !player.queue.current);

        expect(titles(player)).toEqual(["C", "D"]);
        expect(player.playing).toBe(false);
        expect(context.server.starts).toHaveLength(2);
        await until(() => !context.server.players.get("g")?.track);

        await player.play();
        await playing("C");
        fail();
        await playing("D");
    });

    it("destroys the player when destroy is set", async () => {
        const player = await start({ maxAmount: 1, destroy: true });
        const destroyed = next(context.manager, EventNames.PlayerDestroy);
        await playing("A");
        stick();

        expect((await destroyed)[1]).toBe(DestroyReasons.TrackError);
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

    it("is off by default", async () => {
        await start({});
        for (const title of ["A", "B", "C"]) {
            await playing(title);
            fail();
        }

        await playing("D");
    });
});
