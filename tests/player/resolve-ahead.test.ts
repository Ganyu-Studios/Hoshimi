import { afterEach, describe, expect, it } from "vitest";
import { UnresolvedTrack } from "../../src/classes/Track";
import { EventNames } from "../../src/types/Manager";
import { OpCodes } from "../../src/types/Node";
import { LoopMode } from "../../src/types/Player";
import type { PlayerStructure } from "../../src/types/Structures";
import { TrackResolution } from "../../src/util/functions/track";
import { connect, next, track, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const unresolved = (title: string) => new UnresolvedTrack({ info: { title } } as never, { id: "user" } as never);

const start = async (resolveAhead: number | undefined, title = "B"): Promise<PlayerStructure> => {
    context = await connect(1, { queueOptions: { resolveAhead } });
    const player = await context.createPlayer("g", ["A"]);
    await player.queue.add([unresolved(title), unresolved("C")]);
    await until(() => player.playing);
    Object.assign(player.queue.current!.info, { length: 180_000 });
    context.server.requests.length = 0;
    return player;
};

/** The node reports how far the 180 seconds long track is. */
const report = async (position: number): Promise<void> => {
    const updated = next(context.manager, EventNames.PlayerUpdate);
    context.server.send({ op: OpCodes.PlayerUpdate, guildId: "g", state: { position, connected: true, time: 1, ping: 1 } });
    await updated;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const sent = () => context.server.requests.length;
const isResolved = (player: PlayerStructure, index = 0) => TrackResolution.isResolved(player.queue.tracks[index]!);

describe("queueOptions.resolveAhead", () => {
    it("resolves only the next track once the current one is about to end", async () => {
        const player = await start(20_000);
        await report(150_000);
        await settle();
        expect(sent()).toBe(0);

        await report(165_000);
        await until(() => isResolved(player));
        expect(isResolved(player, 1)).toBe(false);
        expect(player.queue.tracks[0]!.requester).toEqual({ id: "user" });

        await report(170_000);
        await settle();
        expect(sent()).toBe(1);
    });

    it("drops the result when the queue changed meanwhile", async () => {
        const player = await start(20_000);
        context.server.intercept = async () => {
            await player.queue.unshift(track("Z"));
            return undefined;
        };
        await report(165_000);
        await until(() => sent());
        await settle();

        expect(player.queue.tracks.map(({ info }) => info.title)).toEqual(["Z", "B", "C"]);
        expect(isResolved(player, 1)).toBe(false);
    });

    it("tries a track that fails once, and leaves it to play()", async () => {
        const player = await start(20_000);
        context.server.intercept = ({ method }) => (method === "GET" ? 500 : undefined);
        await report(165_000);
        await until(() => sent());
        await report(170_000);
        await settle();

        expect(sent()).toBe(1);
        expect(isResolved(player)).toBe(false);
        expect(context.errors).toEqual([]);
    });

    it("does nothing while the current track repeats", async () => {
        const player = await start(20_000);
        player.setLoop(LoopMode.Track);
        await report(165_000);
        await settle();

        expect(sent()).toBe(0);
    });

    it("does nothing during a stream, which has no end", async () => {
        const player = await start(20_000);
        Object.assign(player.queue.current!.info, { isStream: true });
        await report(165_000);
        await settle();

        expect(sent()).toBe(0);
    });

    it("does nothing by default", async () => {
        await start(undefined);
        await report(179_000);
        await settle();

        expect(sent()).toBe(0);
    });
});
