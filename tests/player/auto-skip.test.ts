import { afterEach, describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { LoopMode, PlayerEventType } from "../../src/types/Player";
import { connect, next, titles, track, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (queued: string[]) => {
    context = await connect(1, { playerOptions: { autoSkip: false } });
    const player = await context.createPlayer("g", queued);
    await playing(queued[0]!);
    return player;
};

const playing = (title: string) => until(() => context.server.players.get("g")?.track?.encoded === `enc-${title}`);
const ended = () => next(context.manager, EventNames.TrackEnd);

describe("autoSkip: false", () => {
    it("stops after a track ends, with the event and the history", async () => {
        const player = await start(["A", "B"]);
        player.setLoop(LoopMode.Queue);
        const end = ended();
        context.server.end("g");
        const [, last] = await end;
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(last?.info.title).toBe("A");
        expect(player.queue.history[0]?.info.title).toBe("A");
        expect(titles(player)).toEqual(["B"]);
        expect(player.queue.current).toBeNull();
        expect(player.playing).toBe(false);
        expect(context.server.starts).toHaveLength(1);
    });

    it("stops after a stuck track", async () => {
        const player = await start(["A", "B"]);
        const end = ended();
        context.server.event("g", PlayerEventType.TrackStuck, { track: context.server.players.get("g")?.track, thresholdMs: 1 });
        await end;

        expect(titles(player)).toEqual(["B"]);
        expect(player.queue.current).toBeNull();
    });

    it("lets the bot play any track from the trackEnd event", async () => {
        const player = await start(["A"]);
        const queueEnd = vi.fn();
        context.manager.on(EventNames.QueueEnd, queueEnd);
        context.manager.on(EventNames.TrackEnd, () => void player.play({ track: track("Z") }));
        context.server.end("g");
        await playing("Z");

        expect(player.queue.current?.info.title).toBe("Z");
        expect(queueEnd).not.toHaveBeenCalled();
    });

    it("still advances on skip()", async () => {
        const player = await start(["A", "B"]);
        await player.skip();
        await playing("B");

        expect(player.queue.current?.info.title).toBe("B");
    });

    it("advances on skip() after a stuck track that the node had already ended", async () => {
        const player = await start(["A", "B", "C"]);
        await player.data.set("internal_stuck", true);
        await player.play();
        await player.skip();
        await playing("C");
    });
});
