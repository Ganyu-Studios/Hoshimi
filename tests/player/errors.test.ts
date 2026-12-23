import { afterEach, describe, expect, it, vi } from "vitest";
import { DestroyReasons, EventNames, type HoshimiOptions } from "../../src/types/Manager";
import { LoopMode, PlayerEventType, TrackEndReason } from "../../src/types/Player";
import { setupPlayer } from "../helpers";
import { connect, next, titles, track, unresolved, until } from "../mock/harness";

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

describe("a next track that cannot be played", () => {
    let context: Awaited<ReturnType<typeof connect>>;

    afterEach(() => context.close());

    const playing = (title: string) => until(() => context.server.players.get("g")?.track?.encoded === `enc-${title}`);

    /** Plays A with these queued. A search finds nothing, and the node refuses the tracks whose name starts with "bad". */
    const start = async (queued: string[], options: Partial<HoshimiOptions> = {}) => {
        context = await connect(1, options);
        const { manager, server } = context;
        const player = await context.createPlayer("g", ["A"]);
        await playing("A");
        await player.queue.add(queued.map((id) => (id.startsWith("lost") ? unresolved(id) : track(id))));

        server.respond = ({ path }) => (path.includes("loadtracks") ? { status: 200, body: { loadType: "empty", data: {} } } : undefined);
        server.intercept = ({ body }) => (String(body?.track?.encoded).startsWith("enc-bad") ? 500 : undefined);

        const events: string[] = [];
        for (const event of [EventNames.TrackEnd, EventNames.PlayerError, EventNames.QueueEnd] as const)
            manager.on(event, () => events.push(event));

        return { player, events, server };
    };

    it.each([
        ["is not found", ["lost", "C"]],
        ["is refused by the node", ["bad", "C"]],
        ["and the one after it fail", ["lost", "bad", "C"]],
    ])("is reported and passed over when it %s", async (_, queued) => {
        const { player, events, server } = await start(queued);
        server.end("g");
        await playing("C");
        await until(() => player.playing);

        expect(player.queue.current?.info.title).toBe("C");
        expect(titles(player.queue.history)).toEqual(["A"]);
        expect(events).toEqual(["trackEnd", ...queued.slice(1).map(() => "playerError")]);
        expect(context.errors).toEqual([]);
    });

    it.each(["lost", "bad"])("ends the queue when it is the last one (%s)", async (last) => {
        const { player, events, server } = await start([last]);
        server.end("g");
        await until(() => events.includes("queueEnd"));

        expect(events).toEqual(["trackEnd", "playerError", "queueEnd"]);
        expect(player.queue.current).toBeNull();
        expect(player.playing).toBe(false);
        expect(titles(player.queue.history)).toEqual(["A"]);
    });

    it("still lets the autoplay go on from the last track that played", async () => {
        const autoplayFn = vi.fn(async (player) => void (await player.queue.add(track("R"))));
        const { player, events, server } = await start(["lost"], { queueOptions: { autoPlay: true, autoplayFn } });
        const { current } = player.queue;
        server.end("g");
        await playing("R");

        expect(autoplayFn).toHaveBeenCalledExactlyOnceWith(player, current);
        expect(events).toEqual(["trackEnd", "playerError"]);
    });

    it("ends the queue when what the autoplay found cannot be played, without asking again", async () => {
        const autoplayFn = vi.fn(async (player) => void (await player.queue.add(unresolved("lost"))));
        const { player, events, server } = await start([], { queueOptions: { autoPlay: true, autoplayFn } });
        server.end("g");
        await until(() => events.includes("queueEnd"));

        expect(autoplayFn).toHaveBeenCalledOnce();
        expect(events).toEqual(["trackEnd", "playerError", "queueEnd"]);
        expect(player.queue.current).toBeNull();
    });

    it.each([
        ["the limit is reached", ["lost1", "lost2", "C", "D"], { maxAmount: 2 }, ["C", "D"]],
        ["the node keeps failing", ["bad1", "bad2", "bad3", "C", "D"], {}, ["C", "D"]],
    ])("stops and keeps the queue when %s", async (_, queued, limit, left) => {
        const { player, events, server } = await start(queued, { playerOptions: { onError: { limit } } });
        server.end("g");
        await until(() => !player.queue.current);
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(titles(player)).toEqual(left);
        expect(player.playing).toBe(false);
        expect(events).not.toContain("queueEnd");

        await player.skip();
        await playing("C");
    });

    it("destroys the player at the limit when destroy is set", async () => {
        const { player, server } = await start(["lost", "C"], { playerOptions: { onError: { limit: { maxAmount: 1, destroy: true } } } });
        const destroyed = next(context.manager, EventNames.PlayerDestroy);
        server.end("g");

        expect(await destroyed).toEqual([player, DestroyReasons.TrackError]);
        expect(server.starts).toHaveLength(1);
    });

    it("is kept when the node started it without answering", async () => {
        const { player, server } = await start(["B", "C"]);
        const { node } = player;
        const updatePlayer = node.updatePlayer.bind(node);
        vi.spyOn(node, "updatePlayer").mockImplementationOnce(async (data) => {
            await updatePlayer(data);
            throw new Error("timeout");
        });
        server.end("g");
        await until(() => vi.mocked(node.updatePlayer).mock.calls.length === 2);
        await until(() => player.playing);

        expect(player.queue.current?.info.title).toBe("B");
        expect(server.starts).toHaveLength(2);
        expect(titles(player)).toEqual(["C"]);
    });

    it.each(["B", "lost"])("is sent again when the node did not answer (%s)", async (title) => {
        const { player, events, server } = await start([title, "C"]);
        server.respond = null;
        const { rest } = player.node;
        vi.spyOn(rest, "request").mockRejectedValueOnce(new TypeError("fetch failed"));
        server.end("g");
        await until(() => server.starts.length === 2);

        expect(titles(player)).toEqual(["C"]);
        expect(events).toEqual(["trackEnd"]);
    });

    it.each([
        ["continued by the recovery", "B", "B", ["C"]],
        ["back in the queue when it was still searched", "lost", undefined, ["lost", "C"]],
    ])("is %s when the request fails before the node is known to be gone", async (_, title, current, left) => {
        const { player, server } = await start([title, "C"]);
        vi.spyOn(player.node.rest, "request").mockImplementation(() => {
            setTimeout(() => server.drop({ refuse: true }), 20);
            return Promise.reject(new TypeError("fetch failed"));
        });
        server.end("g");
        await until(() => context.errors.some((error) => String(error).includes("fetch failed")));

        expect(player.queue.current?.info.title).toBe(current);
        expect(titles(player)).toEqual(left);
    });

    it("goes back to the queue after a stop() while the node does not answer", async () => {
        const { player, server } = await start(["lost", "C"]);
        vi.spyOn(player.node.rest, "request").mockImplementationOnce(async () => {
            await player.stop({ destroy: false });
            throw new TypeError("fetch failed");
        });
        server.end("g");
        await until(() => player.queue.size === 1);
        await until(() => player.queue.size === 2);

        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["lost", "C"]);
        expect(server.starts).toHaveLength(1);
    });

    it("keeps a track played from the event", async () => {
        const { player, server } = await start(["lost", "C"]);
        context.manager.once(EventNames.PlayerError, () => void player.play({ track: track("Z") }));
        server.end("g");
        await playing("Z");
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(player.queue.current?.info.title).toBe("Z");
        expect(titles(player)).toEqual(["C"]);
    });

    it("plays nothing after a stop() while it is searched", async () => {
        const { player, events, server } = await start(["lost", "C"]);
        server.intercept = async ({ path }) => {
            if (path.includes("loadtracks")) await player.stop({ destroy: false });
            return undefined;
        };
        server.end("g");
        await until(() => !player.queue.current);
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(server.starts).toHaveLength(1);
        expect(titles(player)).toEqual(["C"]);
        expect(events).not.toContain("queueEnd");
    });

    it("is not passed over when it plays and only saving the queue fails", async () => {
        const { player, server } = await start(["B", "C"]);
        const { storage } = player.queue.utils;
        const set = storage.set.bind(storage);
        vi.spyOn(storage, "set").mockImplementation((key, value) => {
            if (player.queue.current?.info.title === "B" && context.errors.length === 0) throw new Error("storage down");
            return set(key, value);
        });
        server.end("g");
        await until(() => context.errors.length);
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(server.starts.map(({ encoded }) => encoded)).toEqual(["enc-A", "enc-B"]);
        expect(player.queue.current?.info.title).toBe("B");
        expect(titles(player)).toEqual(["C"]);
    });

    it("is not queued twice when the node is lost while it repeats", async () => {
        const { player, server } = await start(["B"]);
        player.setLoop(LoopMode.Track);
        server.intercept = async ({ body }) => {
            if (body?.track?.encoded !== "enc-A") return undefined;
            server.drop({ refuse: true });
            await until(() => !player.node.sessionId);
            return 500;
        };
        server.end("g");
        await until(() => context.errors.length);

        expect(player.queue.current?.info.title).toBe("A");
        expect(titles(player)).toEqual(["B"]);
    });

    it("goes back to the queue when the node is lost while it is searched", async () => {
        const { player, server } = await start(["lost", "C"]);
        server.intercept = async ({ path }) => {
            if (!path.includes("loadtracks")) return undefined;
            server.drop({ refuse: true });
            await until(() => !player.node.sessionId);
            return 500;
        };
        server.end("g");
        await until(() => context.errors.length);

        expect(titles(player)).toEqual(["lost", "C"]);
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
