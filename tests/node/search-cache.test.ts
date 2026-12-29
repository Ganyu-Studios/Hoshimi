import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchCacheOptions } from "../../src/types/Manager";
import { LoadType } from "../../src/types/Node";
import { connect } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(async () => {
    vi.restoreAllMocks();
    await context.close();
});

const start = async (searchCache?: SearchCacheOptions, nodes = 1): Promise<void> => {
    context = await connect(nodes, { searchCache });
    for (const server of context.servers) server.requests.length = 0;
};

const search = (query: string, params?: Record<string, string>, node?: string) =>
    context.manager.search({ query, params, node, requester: {} });

const sent = () => context.servers.reduce((sum, server) => sum + server.requests.length, 0);

describe("searchCache", () => {
    it("answers a repeated search without the node", async () => {
        await start({ ttl: 1_000 });
        const first = await search("a");

        expect(await search(" a ")).toEqual(first);
        expect(sent()).toBe(1);
    });

    it("sends identical searches at the same time once", async () => {
        await start({ ttl: 1_000 });
        const results = await Promise.all([search("a"), search("a"), search("b")]);

        expect(results[0]).toEqual(results[1]);
        expect(sent()).toBe(2);
    });

    it("gives every caller its own tracks", async () => {
        await start({ ttl: 1_000 });
        const [first, second] = await Promise.all([search("a"), search("a")]);
        const third = await search("a");
        first.tracks[0]!.info.title = "changed";

        expect(second.tracks[0]!.info.title).not.toBe("changed");
        expect(third.tracks[0]!.info.title).not.toBe("changed");
        expect((await search("a")).tracks[0]!.info.title).not.toBe("changed");
    });

    it("keeps searches with other parameters apart", async () => {
        await start({ ttl: 1_000 });
        await search("a", { x: "1", y: "2" });
        await search("a", { y: "2", x: "1" });
        await search("a", { x: "2" });

        expect(sent()).toBe(2);
    });

    it("asks the node again after the result expired", async () => {
        await start({ ttl: 1_000 });
        await search("a");
        const now = Date.now();
        vi.spyOn(Date, "now").mockReturnValue(now + 1_001);
        await search("a");

        expect(sent()).toBe(2);
    });

    it("forgets the result used the longest ago when it is full", async () => {
        await start({ ttl: 1_000, maxSize: 2 });
        for (const query of ["a", "b", "a", "c", "a"]) await search(query);
        expect(sent()).toBe(3);

        await search("b");
        expect(sent()).toBe(4);
    });

    it.each([LoadType.Empty, LoadType.Error])("does not keep a result of the type %s", async (loadType) => {
        await start({ ttl: 1_000 });
        vi.spyOn(context.server, "load").mockReturnValue({
            loadType,
            data: loadType === LoadType.Error ? { message: "x" } : {},
        } as never);
        await search("a");
        await search("a");

        expect(sent()).toBe(2);
    });

    it("does not keep a failed search", async () => {
        await start({ ttl: 1_000 });
        context.server.intercept = () => 500;
        await expect(Promise.all([search("a"), search("a")])).rejects.toMatchObject({ status: 500 });
        context.server.intercept = null;

        expect((await search("a")).tracks).not.toHaveLength(0);
    });

    it("does not make one node wait for another", async () => {
        await start({ ttl: 1_000 }, 2);
        await Promise.all([search("a", undefined, "node-1"), search("a", undefined, "node-2")]);

        expect(sent()).toBe(2);
    });

    it("uses a custom storage with the time to live", async () => {
        const saved = new Map<string, any>();
        const set = vi.fn((key: string, value: unknown) => void saved.set(key, value));
        await start({ ttl: 1_000, storage: { get: async (key) => saved.get(key), set } });
        await search("a");
        await search("a");

        expect(sent()).toBe(1);
        expect(set).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ loadType: LoadType.Search }), 1_000);
    });

    it("still searches when the storage fails", async () => {
        const fail = () => Promise.reject(new Error("storage"));
        await start({ ttl: 1_000, storage: { get: fail, set: fail } });

        expect((await search("a")).tracks).not.toHaveLength(0);
        expect(sent()).toBe(1);
    });

    it("keeps nothing by default", async () => {
        await start();
        await Promise.all([search("a"), search("a")]);

        expect(sent()).toBe(2);
    });
});
