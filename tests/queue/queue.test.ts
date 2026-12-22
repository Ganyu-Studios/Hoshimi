import { describe, expect, it, vi } from "vitest";
import { QueueError, StorageError } from "../../src/classes/Errors";
import { UnresolvedTrack } from "../../src/classes/Track";
import { EventNames, type HoshimiOptions } from "../../src/types/Manager";
import { TrackEndReason } from "../../src/types/Player";
import { Structures } from "../../src/types/Structures";
import { setupPlayer, titles, track } from "../helpers";

/** An idle player with these tracks queued. */
const setup = (ids = "ABCDE", options?: Partial<HoshimiOptions>) => {
    const context = setupPlayer(options);
    const { queue } = context.player;
    queue.current = null;
    queue.tracks = [...ids].map((id) => track(id));

    return {
        ...context,
        queue,
        storage: queue.utils.storage,
        updated: context.listen(EventNames.QueueUpdate),
        save: vi.spyOn(queue.utils, "save"),
        order: () => titles(queue.tracks).join(""),
    };
};

type Context = ReturnType<typeof setup>;

describe("Queue", () => {
    it.each<[string, (context: Context) => Promise<unknown>, string]>([
        ["add puts a track at the end", ({ queue }) => queue.add(track("X")), "ABCDEX"],
        ["add takes several tracks", ({ queue }) => queue.add([track("X"), track("Y")]), "ABCDEXY"],
        ["add takes a position", ({ queue }) => queue.add(track("X"), 1), "AXBCDE"],
        ["add takes several tracks at a position", ({ queue }) => queue.add([track("X"), track("Y")], 1), "AXYBCDE"],
        ["add ignores a position out of the queue", ({ queue }) => queue.add(track("X"), 9), "ABCDEX"],
        ["splice replaces tracks", ({ queue }) => queue.splice(1, 2, track("X")), "AXDE"],
        ["move puts a track earlier", ({ queue }) => queue.move(queue.tracks[2]!, 0), "CABDE"],
        ["move puts a track later", ({ queue }) => queue.move(queue.tracks[0]!, 1), "BACDE"],
        ["move stops at the end", ({ queue }) => queue.move(queue.tracks[0]!, 99), "BCDEA"],
        ["move stops at the start", ({ queue }) => queue.move(queue.tracks[4]!, -5), "EABCD"],
        ["moveRange puts tracks later", ({ queue }) => queue.moveRange(0, 2, 3), "CDEAB"],
        ["moveRange puts tracks earlier", ({ queue }) => queue.moveRange(3, 2, 0), "DEABC"],
        ["moveRange stops at the end", ({ queue }) => queue.moveRange(1, 2, 99), "ADEBC"],
        ["moveRange stops at the start", ({ queue }) => queue.moveRange(1, 2, -5), "BCADE"],
        ["moveRange takes what there is", ({ queue }) => queue.moveRange(4, 9, 1), "AEBCD"],
        ["remove takes one track", ({ queue }) => queue.remove(queue.tracks[1]!), "ACDE"],
        ["remove takes every match", ({ queue }) => queue.remove(({ info }, index) => info.title === "A" || index > 2), "BC"],
    ])("%s, and saves and announces it once", async (_, run, expected) => {
        const context = setup();
        await run(context);

        expect(context.order()).toBe(expected);
        expect(context.save).toHaveBeenCalledOnce();
        expect(context.updated.mock.calls).toEqual([[context.player, context.queue]]);
    });

    it.each<[string, (context: Context) => Promise<unknown>]>([
        ["move of a track that is not queued", ({ queue }) => queue.move(track("A"), 1)],
        ["remove of a track that is not queued", ({ queue }) => queue.remove(track("A"))],
        ["moveRange from out of the queue", ({ queue }) => queue.moveRange(9, 1, 0)],
        ["dedupe without duplicates", ({ queue }) => queue.dedupe(({ info }) => info.title)],
    ])("%s changes nothing", async (_, run) => {
        const context = setup();
        await run(context);

        expect(context.order()).toBe("ABCDE");
        expect(context.save).not.toHaveBeenCalled();
        expect(context.updated).not.toHaveBeenCalled();
    });

    it("splice and remove return the removed tracks", async () => {
        const { queue } = setup();
        const [A, B, C] = queue.tracks;

        expect(await queue.splice(0, 1)).toEqual([A]);
        expect(await queue.remove(B!)).toEqual([B]);
        expect(await queue.remove(({ info }) => info.title === "C")).toEqual([C]);
    });

    it("splice adds to an empty queue once", async () => {
        const { queue, order } = setup("");
        await queue.splice(0, 0, track("X"));

        expect(order()).toBe("X");
    });

    it("moveRange refuses a range that is not a positive one", async () => {
        const { queue } = setup();

        await expect(queue.moveRange(-1, 2, 0)).rejects.toThrow(QueueError);
        await expect(queue.moveRange(0, Number.NaN, 0)).rejects.toThrow(QueueError);
    });

    it("dedupe keeps the first track with a link, or with a key of your own", async () => {
        const { queue, order } = setup("");
        const uri = "https://example.com/A";
        queue.tracks = [track("A", { uri }), track("B", { uri }), track("C", { uri: "c" }), track("c", { uri: "d" })];

        expect(titles(await queue.dedupe())).toEqual(["B"]);
        expect(order()).toBe("ACc");
        await queue.dedupe(({ info }) => info.title.toLowerCase());
        expect(order()).toBe("AC");
    });

    it("shuffle always changes the order of two tracks, and keeps every track of more", async () => {
        const two = setup("AB");
        await two.queue.shuffle();
        expect(two.order()).toBe("BA");

        const more = setup();
        const random = vi.spyOn(Math, "random").mockReturnValue(0);
        await more.queue.shuffle();
        random.mockRestore();
        expect(more.order()).toBe("BCDEA");
        expect(more.updated).toHaveBeenCalledOnce();
    });

    it("shift and unshift work at the start", async () => {
        const { queue, order } = setup("AB");
        const A = await queue.shift();
        expect(A?.info.title).toBe("A");
        expect(order()).toBe("B");

        await queue.unshift(A!, track("X"));
        expect(order()).toBe("AXB");
        queue.tracks = [];
        expect(await queue.shift()).toBeNull();
    });

    it("previous gives the last played track, and takes it out when asked", async () => {
        const { queue } = setup("");
        const [H1, H2] = [track("H1"), track("H2")];
        queue.history = [H2, H1];

        expect(await queue.previous()).toBe(H2);
        expect(await queue.previous(true)).toBe(H2);
        expect(queue.history).toEqual([H1]);
        await queue.previous(true);
        expect(await queue.previous(true)).toBeNull();
    });

    it("counts the current track only in totalSize", () => {
        const { queue, A } = setup("");
        expect([queue.size, queue.totalSize, queue.isEmpty()]).toEqual([0, 0, true]);

        queue.current = A;
        expect([queue.size, queue.totalSize, queue.isEmpty()]).toEqual([0, 1, true]);
    });
});

describe("the stored queue", () => {
    const stored = (tracks: string[], history: string[] = []) => ({
        tracks: tracks.map((id) => track(id).toJSON()),
        history: history.map((id) => track(id).toJSON()),
        current: null,
    });

    it("has the newest tracks of the history, up to maxHistory", async () => {
        const { player, queue, storage } = setup("AB", { queueOptions: { maxHistory: 2 } });
        queue.history = [track("H3"), track("H2"), track("H1")];

        expect(titles(queue.toJSON().history as never)).toEqual(["H3", "H2"]);
        expect(queue.history).toHaveLength(3);

        await queue.utils.save();
        expect(titles(queue.history)).toEqual(["H3", "H2"]);
        expect(await storage.get(player.guildId)).toEqual(queue.toJSON());
    });

    it("refuses tracks that are not of the library", () => {
        const { queue } = setup("A");
        queue.tracks.push({ encoded: "track" } as never);

        expect(() => queue.toJSON()).toThrow(QueueError);
    });

    it("is deleted when nothing is left, and with destroy()", async () => {
        const { player, queue, storage } = setup();
        await queue.utils.save();
        expect(await storage.has(player.guildId)).toBe(true);

        queue.tracks = [];
        await queue.utils.save();
        expect(await storage.has(player.guildId)).toBe(false);

        await queue.add(track("X"));
        await queue.utils.destroy();
        expect(await storage.has(player.guildId)).toBe(false);
    });

    it("does not come back after clear() when the stopped track ends", async () => {
        const { player, A, queue, storage, end } = setup();
        queue.current = A;
        await queue.utils.save();
        await player.stop({ clearQueue: true, destroy: false });
        await end(A, TrackEndReason.Stopped);

        expect(player.destroyed).toBe(false);
        expect(await storage.has(player.guildId)).toBe(false);
    });

    it("sync needs something stored", async () => {
        await expect(setup().queue.utils.sync()).rejects.toThrow(StorageError);
    });

    it("sync replaces the whole queue, or adds to it when override is false", async () => {
        const { player, queue, storage, order } = setup("A");
        queue.history = [track("H1"), track("H2"), track("H3")];
        await storage.set(player.guildId, stored(["S"], ["SH"]));
        await queue.utils.sync({ override: true });
        expect([order(), titles(queue.history)]).toEqual(["S", ["SH"]]);

        await storage.set(player.guildId, stored(["T"], ["TH"]));
        await queue.utils.sync({ override: false });
        expect(order()).toBe("ST");
        expect(titles((await storage.get(player.guildId))!.tracks as never)).toEqual(["S", "T"]);
    });

    it("sync restores unresolved tracks in order, with their requester and user data", async () => {
        const { queue, storage } = setup("");
        const unresolved = Structures.UnresolvedTrack({ info: { title: "U" }, userData: { note: "keep" } }, { id: "user-1" });
        queue.tracks = [track("A"), unresolved, track("B")];
        // A storage such as Redis gives plain JSON.
        vi.spyOn(storage, "get").mockReturnValue(JSON.parse(JSON.stringify(queue.toJSON())));
        queue.tracks = [];
        await queue.utils.sync();

        expect(titles(queue.tracks)).toEqual(["A", "U", "B"]);
        expect(queue.tracks[1]).toBeInstanceOf(UnresolvedTrack);
        expect(queue.tracks[1]).toMatchObject({ requester: { id: "user-1" }, userData: { note: "keep" } });
    });

    it("sync stores nothing when the player is destroyed while it reads", async () => {
        const { player, queue, storage } = setup();
        storage.get = vi.fn(async () => {
            await player.destroy();
            return stored(["S"]);
        }) as never;
        await queue.utils.sync();

        expect(await storage.has(player.guildId)).toBe(false);
    });

    it("sync keeps a track that is added while it reads, when override is false", async () => {
        const { queue, storage, order } = setup("");
        storage.get = vi.fn(async () => {
            await queue.add(track("X"));
            return stored(["S"]);
        }) as never;
        await queue.utils.sync({ override: false });

        expect(order()).toBe("XS");
    });
});
