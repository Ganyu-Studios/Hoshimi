import { afterEach, describe, expect, it } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { SponsorBlockCategories } from "../../src/types/Player";
import { connect, next } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const plugin = { name: "sponsorblock-plugin", version: "3.0.0" };

/** A player on a node with the plugin, and the categories the node holds. */
const start = async (plugins: object[] = [plugin], info: object = {}) => {
    context = await connect(1, {}, { plugins, ...info });
    const player = await context.createPlayer("g", ["A"]);
    let categories: string[] | null = null;
    context.server.respond = ({ method, path, body }) => {
        if (!path.endsWith("/players/g/sponsorblock/categories")) return undefined;
        if (method === "PUT") categories = body as never;
        if (method === "DELETE") categories = null;
        if (method !== "GET") return { status: 204 };
        return categories ? { status: 200, body: categories } : { status: 404, body: { status: 404, message: "none" } };
    };
    context.server.requests.length = 0;
    return player;
};

const segment = { category: SponsorBlockCategories.Sponsor, start: 1_000, end: 5_000 };

describe("player.sponsorBlock", () => {
    it("sets, reads and clears the categories", async () => {
        const player = await start();
        expect(await player.sponsorBlock.get()).toEqual([]);

        await player.sponsorBlock.set([SponsorBlockCategories.Sponsor, "intro"]);
        expect(await player.sponsorBlock.get()).toEqual(["sponsor", "intro"]);

        await player.sponsorBlock.clear();
        expect(await player.sponsorBlock.get()).toEqual([]);
    });

    it("passes on an error of the node", async () => {
        const player = await start();
        context.server.intercept = () => 500;

        await expect(player.sponsorBlock.get()).rejects.toMatchObject({ status: 500 });
    });

    it.each([
        ["does not have the plugin", [], {}],
        ["is a NodeLink node, which has its own routes", [], { isNodelink: true }],
    ])("refuses a node that %s", async (_, plugins, info) => {
        const player = await start(plugins, info);

        await expect(player.sponsorBlock.set(["sponsor"])).rejects.toThrow();
        expect(context.server.requests).toEqual([]);
    });

    it.each([
        [EventNames.SegmentsLoaded, "SegmentsLoaded", { segments: [segment] }],
        [EventNames.SegmentSkipped, "SegmentSkipped", { segment }],
        [EventNames.ChaptersLoaded, "ChaptersLoaded", { chapters: [{ name: "Intro", start: 0, end: 10, duration: 10 }] }],
        [EventNames.ChapterStarted, "ChapterStarted", { chapter: { name: "Intro", start: 0, end: 10, duration: 10 } }],
    ] as const)("emits %s", async (event, type, data) => {
        const player = await start();
        const emitted = next(context.manager, event);
        context.server.event("g", type as never, data);

        expect(await emitted).toEqual([player, player.queue.current, expect.objectContaining(data)]);
    });
});
