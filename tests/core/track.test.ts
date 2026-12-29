import { describe, expect, it, vi } from "vitest";
import { ResolveError } from "../../src/classes/Errors";
import { Track, UnresolvedTrack } from "../../src/classes/Track";
import { LoadType, SourceNames } from "../../src/types/Node";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer } from "../helpers";

/** A player on a node that gives the same answer to every request. */
const setup = (answer: unknown = null) => {
    const manager = createRealManager();
    const node = createRealNode(manager);
    const request = vi.mocked(node.rest.request).mockResolvedValue(answer);
    return { player: createRealPlayer(manager), request };
};

const unresolved = (info: object, encoded?: string) => new UnresolvedTrack({ info, encoded } as never, { id: "1" } as never);

const found = (...infos: object[]) => ({
    loadType: LoadType.Search,
    data: infos.map((info) => createMockTrackData({ info: { title: "Other", author: "Other", length: 60_000, ...info } })),
});

describe("Track", () => {
    it("needs the data of a track", () => {
        expect(() => new Track(null, {})).toThrow(ResolveError);
    });

    it("builds a link, with or without an embed", () => {
        const track = new Track(createMockTrackData() as never, {});

        expect(track.toHyperlink()).toBe("[Track Title](https://example.com/track)");
        expect(track.toHyperlink(false)).toBe("[Track Title](<https://example.com/track>)");
    });
});

describe("UnresolvedTrack", () => {
    it.each([
        ["the encoded track", { title: "Song", uri: "https://example.com" }, "abc", { encodedTrack: "abc" }],
        ["the link", { title: "Song", uri: "https://example.com/a" }, undefined, { identifier: "https://example.com/a" }],
        [
            "a search in its source",
            { title: "Song", author: "Artist", sourceName: SourceNames.Spotify },
            undefined,
            { identifier: "spsearch:Song by Artist" },
        ],
        [
            "a search in the default source when its own has none",
            { title: "Song", sourceName: SourceNames.Twitch },
            undefined,
            { identifier: "ytsearch:Song" },
        ],
    ])("resolves with %s", async (_, info, encoded, params) => {
        const answer = found({ identifier: "found" });
        const { player, request } = setup(encoded ? answer.data[0] : answer);
        const track = await unresolved(info, encoded).resolve(player);

        expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params }));
        expect(track.info.identifier).toBe("found");
        expect(track.requester).toEqual({ id: "1" });
    });

    it.each([
        ["the ISRC", { isrc: "ISRC1", author: "Artist" }, "isrc"],
        ["the author", { author: "Artist", length: 200_000 }, "author"],
        ["the title", { title: "Same", author: "Nobody" }, "title"],
        ["the duration", { length: 200_000 }, "length"],
        ["nothing, taking the first one", { author: "Nobody", isrc: "NOPE", length: 1 }, "first"],
    ])("prefers a search result by %s", async (_, info, expected) => {
        const { player } = setup(
            found(
                { identifier: "first", length: 90_000 },
                { identifier: "length", length: 200_500 },
                { identifier: "title", title: "Same" },
                { identifier: "author", author: "artist - Topic" },
                { identifier: "isrc", isrc: "ISRC1" },
            ),
        );

        expect((await unresolved({ title: "Song", ...info }).resolve(player)).info.identifier).toBe(expected);
    });

    it("throws when it has nothing to search, no requester or no player, and when nothing is found", async () => {
        const { player } = setup({ loadType: LoadType.Empty, data: {} });
        const anonymous = unresolved({ title: "Song" });
        anonymous.requester = null as never;

        await expect(unresolved({ title: "" }).resolve(player)).rejects.toThrow("missing required properties");
        await expect(anonymous.resolve(player)).rejects.toThrow(ResolveError);
        await expect(unresolved({ title: "Song" }).resolve(undefined as never)).rejects.toThrow("Player is not defined");
        await expect(unresolved({ title: "Song", uri: "https://example.com" }).resolve(player)).rejects.toThrow("from URI");
        await expect(unresolved({ title: "Song" }).resolve(player)).rejects.toThrow("from search query");
    });
});

describe("queue.utils.build", () => {
    it("builds a complete track of the node without asking for it again", async () => {
        const { player, request } = setup();
        const built = await player.queue.utils.build(createMockTrackData({ info: { identifier: "raw" } }) as never);

        expect(built).toBeInstanceOf(Track);
        expect(built?.info.identifier).toBe("raw");
        expect(request).not.toHaveBeenCalled();
    });

    it("decodes an encoded track with incomplete info", async () => {
        const { player, request } = setup(createMockTrackData({ info: { identifier: "decoded" } }));
        const built = await player.queue.utils.build({ encoded: "abc", info: { title: "Only a title" } } as never);

        expect(built?.info.identifier).toBe("decoded");
        expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ endpoint: "/decodetrack" }));
    });
});
