import { describe, expect, it, vi } from "vitest";

import type { LavalinkTrack, TrackResolvableStructure } from "../../src";
import { QueueError, StorageError } from "../../src/classes/Errors";
import { UnresolvedTrack } from "../../src/classes/Track";
import { Structures } from "../../src/types/Structures";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer } from "../helpers";

function mockedTrack(id: string) {
    return Structures.Track(
        createMockTrackData({
            encoded: id,
            info: { identifier: id, title: id, author: "author", length: 1000 },
        }) as LavalinkTrack,
        {},
    );
}

describe("Queue", () => {
    it("adds and shifts tracks", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);

        await queue.add(mockedTrack("t1") as never);
        await queue.add([mockedTrack("t2"), mockedTrack("t3")] as never);

        expect(queue.size).toBe(3);

        const first = await queue.shift();
        expect(first?.encoded).toBe("t1");
        expect(queue.size).toBe(2);
    });

    it("shuffle handles small and larger queues", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);
        vi.spyOn(Math, "random").mockReturnValue(0);

        await queue.add([mockedTrack("a"), mockedTrack("b")] as never);
        await queue.shuffle();
        expect(queue.tracks[0]?.encoded).toBe("b");

        await queue.add([mockedTrack("c"), mockedTrack("d")] as never);
        await queue.shuffle();
        expect(queue.size).toBe(4);
    });

    it("move does nothing when track is not present", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);

        await queue.add([mockedTrack("a"), mockedTrack("b")] as never);
        const snapshot = [...queue.tracks];

        await queue.move(mockedTrack("x") as never, 1);

        expect(queue.tracks).toEqual(snapshot);
    });

    it("move places the track at the given position", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);

        const [a, b, c] = [mockedTrack("a"), mockedTrack("b"), mockedTrack("c")];
        await queue.add([a, b, c] as never);

        await queue.move(c as never, 0);
        expect(queue.tracks.map((track) => track.encoded)).toEqual(["c", "a", "b"]);

        await queue.move(c as never, 1);
        expect(queue.tracks.map((track) => track.encoded)).toEqual(["a", "c", "b"]);
    });

    it("move clamps an out of range position", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);

        const [a, b, c] = [mockedTrack("a"), mockedTrack("b"), mockedTrack("c")];
        await queue.add([a, b, c] as never);

        await queue.move(a as never, 99);
        expect(queue.tracks.map((track) => track.encoded)).toEqual(["b", "c", "a"]);

        await queue.move(a as never, -5);
        expect(queue.tracks.map((track) => track.encoded)).toEqual(["a", "b", "c"]);
    });

    it("move persists and notifies exactly once", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        const save = vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);

        const [a, b] = [mockedTrack("a"), mockedTrack("b")];
        await queue.add([a, b] as never);

        const emit = vi.spyOn(manager, "emit");
        save.mockClear();

        await queue.move(b as never, 0);

        expect(save).toHaveBeenCalledTimes(1);
        expect(emit.mock.calls.filter(([event]) => event === "queueUpdate")).toHaveLength(1);
    });

    it("splice inserts into an empty queue without duplicating", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        vi.spyOn(queue.utils, "save").mockResolvedValue(undefined);

        await queue.splice(0, 0, mockedTrack("a") as never);

        expect(queue.tracks.map((track) => track.encoded)).toEqual(["a"]);
    });

    it("toJSON trims history to maxHistory without mutating it", () => {
        const manager = createRealManager({ queueOptions: { maxHistory: 2 } } as never);
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        queue.history = [mockedTrack("h1"), mockedTrack("h2"), mockedTrack("h3")];
        const json = queue.toJSON();

        expect(json.history.length).toBe(2);
        expect(queue.history.length).toBe(3);
    });
});

describe("QueueUtils", () => {
    it("save trims history and persists queue", async () => {
        const manager = createRealManager({ queueOptions: { maxHistory: 2 } } as never);
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        queue.utils.storage.set = vi.fn();

        queue.tracks = [mockedTrack("t1"), mockedTrack("t2"), mockedTrack("t3")] as TrackResolvableStructure[];
        queue.history = [mockedTrack("h1"), mockedTrack("h2"), mockedTrack("h3")];

        await queue.utils.save();

        // Newest first: the oldest entry is the one dropped.
        expect(queue.history.map((track) => track.encoded)).toEqual(["h1", "h2"]);
        expect(queue.utils.storage.set).toHaveBeenCalledWith("guild-1", queue.toJSON());
    });

    it("destroy delegates to storage delete", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        queue.utils.storage.delete = vi.fn().mockResolvedValue(true);

        await queue.utils.destroy();

        expect(queue.utils.storage.delete).toHaveBeenCalledWith("guild-1");
    });

    it("sync throws StorageError when no saved data exists", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        queue.utils.storage.get = vi.fn().mockResolvedValue(undefined);

        await expect(queue.utils.sync()).rejects.toThrow(StorageError);
    });

    it("sync with override replaces the whole history, not as many entries as there are tracks", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        const stored = (id: string) => ({ ...mockedTrack(id).toJSON(), requester: {} });
        queue.utils.storage.get = vi.fn().mockResolvedValue({ tracks: [stored("s-t")], history: [stored("s-h")], current: null });

        queue.tracks = [mockedTrack("t1")];
        queue.history = [mockedTrack("h1"), mockedTrack("h2"), mockedTrack("h3")];

        await queue.utils.sync({ override: true });

        expect(queue.tracks.map((track) => track.encoded)).toEqual(["s-t"]);
        expect(queue.history.map((track) => track.encoded)).toEqual(["s-h"]);
    });

    it("sync restores unresolved tracks in order, with their requester and user data", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const { queue } = createRealPlayer(manager);
        const unresolved = Structures.UnresolvedTrack({ info: { title: "t2" }, userData: { note: "keep" } }, { id: "user-1" });

        await queue.add([mockedTrack("t1"), unresolved, mockedTrack("t3")]);
        // A persistent storage hands back plain JSON.
        queue.utils.storage.get = vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(queue.toJSON())));
        queue.tracks = [];

        await queue.utils.sync();

        expect(queue.tracks.map((track) => track.info.title)).toEqual(["t1", "t2", "t3"]);
        expect(queue.tracks[1]).toBeInstanceOf(UnresolvedTrack);
        expect(queue.tracks[1]).toMatchObject({ requester: { id: "user-1" }, userData: { note: "keep" } });
    });

    it("sync stores nothing when the player is destroyed while it reads the storage", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const { storage } = player.queue.utils;
        const stored = { tracks: [mockedTrack("s").toJSON()], history: [], current: null };
        storage.get = vi.fn(async () => {
            await player.destroy();
            return stored;
        });

        await player.queue.utils.sync();

        expect(await storage.has(player.guildId)).toBe(false);
    });

    it("sync keeps a track added while it reads the storage when override is false", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const { queue } = createRealPlayer(manager);
        const stored = { tracks: [mockedTrack("s").toJSON()], history: [], current: null };
        queue.utils.storage.get = vi.fn(async () => {
            await queue.add(mockedTrack("added"));
            return stored;
        });

        await queue.utils.sync({ override: false });

        expect(queue.tracks.map((track) => track.encoded)).toEqual(["added", "s"]);
    });

    it("sync merges queue when override is false", async () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;
        queue.utils.storage.get = vi.fn().mockResolvedValue(undefined);
        queue.utils.storage.set = vi.fn();

        queue.tracks = [mockedTrack("c")];
        queue.utils.storage.get = vi.fn().mockResolvedValue({
            tracks: [mockedTrack("s")],
            history: [mockedTrack("h1"), mockedTrack("h2")],
            current: null,
        });

        await queue.utils.sync({ override: false });

        expect(queue.tracks.length).toBe(2);
        expect(queue.utils.storage.set).toHaveBeenCalled();
    });

    it("throws when json contains invalid tracks", () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        queue.tracks.push({ encoded: "track" } as TrackResolvableStructure);

        expect(() => queue.toJSON()).toThrow(QueueError);
    });

    it("throws when only some tracks are invalid", () => {
        const manager = createRealManager();
        createRealNode(manager);
        const player = createRealPlayer(manager);
        const queue = player.queue;

        queue.tracks.push(mockedTrack("valid"));
        queue.tracks.push({ encoded: "track" } as TrackResolvableStructure);

        expect(() => queue.toJSON()).toThrow(QueueError);
    });
});
