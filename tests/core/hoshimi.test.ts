import { afterEach, describe, expect, it, vi } from "vitest";
import { HoshimiDefaultOptions } from "../../src";
import { ManagerError } from "../../src/classes/Errors";
import { Hoshimi } from "../../src/classes/Hoshimi";
import { QueueMemoryStorage } from "../../src/classes/storage/QueueMemory";
import { EventNames } from "../../src/types/Manager";
import { LoadType, State } from "../../src/types/Node";
import { createMockTrackData, createRealManager, createRealNode } from "../helpers";

afterEach(() => vi.restoreAllMocks());

describe("Hoshimi", () => {
    it("needs options", () => {
        expect(() => new Hoshimi(undefined as never)).toThrow(ManagerError);
    });

    it("gives each manager its own queue storage, and keeps a custom one", () => {
        const { storage } = createRealManager().options.queueOptions;

        expect(storage).toBeInstanceOf(QueueMemoryStorage);
        expect(createRealManager().options.queueOptions.storage).not.toBe(storage);
        expect(createRealManager({ queueOptions: { storage } }).options.queueOptions.storage).toBe(storage);
    });

    it("init needs a real client id", () => {
        const manager = createRealManager();

        for (const info of [{}, { id: "" }, { id: HoshimiDefaultOptions.client.id }])
            expect(() => manager.init(info as never)).toThrow(ManagerError);

        expect(manager.ready).toBe(false);
        expect(manager.nodeManager.nodes.size).toBe(0);
    });

    it("init reports a node that cannot connect and goes on with the others", () => {
        const node = { host: "127.0.0.1", port: 1, password: "pass" };
        const manager = createRealManager({
            nodes: [
                { ...node, id: "bad", host: "not a host" },
                { ...node, id: "good" },
            ],
        });
        const errors: string[] = [];
        manager.on(EventNames.NodeError, (failed) => errors.push(failed.id));
        manager.init({ id: "1" });

        expect(errors).toEqual(["bad"]);
        expect(manager.ready).toBe(true);
        manager.nodeManager.destroyAll();
    });

    it("isUsable needs the manager to be ready and a connected node", () => {
        const manager = createRealManager();
        const node = createRealNode(manager);
        expect(manager.isUsable()).toBe(false);

        manager.ready = true;
        expect(manager.isUsable()).toBe(true);
        expect(manager.isUseable()).toBe(true);

        node.state = State.Disconnected;
        expect(manager.isUsable()).toBe(false);
    });
});

describe("Hoshimi.search", () => {
    const data = createMockTrackData({ info: { title: "found" } });
    const playlist = { info: { name: "mix", selectedTrack: -1 }, pluginInfo: { type: "playlist" }, tracks: [data, data] };
    const exception = { message: "broken", severity: "common", cause: "cause" };
    const empty = { exception: null, playlist: null, pluginInfo: null };

    it.each([
        [{ loadType: LoadType.Search, data: [data] }, { ...empty, loadType: LoadType.Search }, 1],
        [{ loadType: LoadType.Track, data }, { ...empty, loadType: LoadType.Track, pluginInfo: {} }, 1],
        [
            { loadType: LoadType.Playlist, data: playlist },
            { ...empty, loadType: LoadType.Playlist, playlist, pluginInfo: playlist.pluginInfo },
            2,
        ],
        [{ loadType: LoadType.Error, data: exception }, { ...empty, loadType: LoadType.Error, exception }, 0],
        [{ loadType: LoadType.Empty, data: {} }, { ...empty, loadType: LoadType.Empty }, 0],
        [{ loadType: "unknown", data: {} }, { ...empty, loadType: LoadType.Empty }, 0],
        [null, { ...empty, loadType: LoadType.Empty }, 0],
    ])("gives the result of %j", async (answer, expected, amount) => {
        const manager = createRealManager();
        vi.mocked(createRealNode(manager).rest.request).mockResolvedValue(answer);
        const requester = { id: "1" };
        const { tracks, ...result } = await manager.search({ query: "a", requester });

        expect(result).toEqual(expected);
        expect(tracks.map((track) => [track.info.title, track.requester])).toEqual(Array(amount).fill(["found", requester]));
    });

    it("uses the node it is asked for, and refuses an unknown one", async () => {
        const manager = createRealManager();
        createRealNode(manager, { id: "a" });
        const node = createRealNode(manager, { id: "b" });
        const search = vi.spyOn(node, "search");

        await manager.search({ query: "a", node: "b", requester: {} });
        await manager.search({ query: "a", node, requester: {} });
        expect(search).toHaveBeenCalledTimes(2);

        await expect(manager.search({ query: "a", node: "c", requester: {} })).rejects.toThrow(ManagerError);
    });
});
