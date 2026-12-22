import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { type PlayerStructure, Structures } from "../../src/types/Structures";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer } from "../helpers";

let player: PlayerStructure;

const track = (title: string, uri = `https://example.com/${title}`) => {
    const data = createMockTrackData();
    return Structures.Track({ ...data, info: { ...data.info, title, uri } }, {});
};

const titles = () => player.queue.tracks.map(({ info }) => info.title).join("");

beforeEach(async () => {
    const manager = createRealManager();
    createRealNode(manager);
    player = createRealPlayer(manager);
    await player.queue.add([..."ABCDE"].map((title) => track(title)));
});

describe("queue helpers", () => {
    it("removes one track and returns it", async () => {
        const [, second] = player.queue.tracks;

        expect(await player.queue.remove(second!)).toEqual([second]);
        expect(titles()).toBe("ACDE");
    });

    it("removes every track that matches", async () => {
        const removed = await player.queue.remove(({ info }, index) => info.title === "A" || index > 2);

        expect(removed.map(({ info }) => info.title)).toEqual(["A", "D", "E"]);
        expect(titles()).toBe("BC");
    });

    it("saves and announces a removal once", async () => {
        const updated = vi.fn();
        player.manager.on(EventNames.QueueUpdate, updated);
        const save = vi.spyOn(player.queue.utils, "save");
        await player.queue.remove(() => true);

        expect(updated).toHaveBeenCalledOnce();
        expect(save).toHaveBeenCalledOnce();
    });

    it("does nothing when no track matches", async () => {
        const save = vi.spyOn(player.queue.utils, "save");

        expect(await player.queue.remove(track("A"))).toEqual([]);
        expect(titles()).toBe("ABCDE");
        expect(save).not.toHaveBeenCalled();
    });

    it("keeps the first of the tracks with the same link", async () => {
        await player.queue.add([track("F", "https://example.com/A"), track("G")]);
        const removed = await player.queue.dedupe();

        expect(removed.map(({ info }) => info.title)).toEqual(["F"]);
        expect(titles()).toBe("ABCDEG");
    });

    it("compares tracks by a custom key", async () => {
        await player.queue.add(track("a"));
        await player.queue.dedupe(({ info }) => info.title.toLowerCase());

        expect(titles()).toBe("ABCDE");
    });

    it.each([
        [0, 2, 3, "CDEAB"],
        [3, 2, 0, "DEABC"],
        [1, 2, 99, "ADEBC"],
        [1, 2, -5, "BCADE"],
        [4, 9, 1, "AEBCD"],
        [9, 1, 0, "ABCDE"],
    ])("moves the range at %i of %i tracks to %i", async (start, amount, to, expected) => {
        await player.queue.moveRange(start, amount, to);

        expect(titles()).toBe(expected);
    });

    it("refuses a range that is not a positive one", async () => {
        await expect(player.queue.moveRange(-1, 2, 0)).rejects.toThrow("range");
        await expect(player.queue.moveRange(0, Number.NaN, 0)).rejects.toThrow("range");
    });
});
