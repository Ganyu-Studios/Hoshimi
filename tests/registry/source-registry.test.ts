import { describe, expect, it } from "vitest";
import { SourceProtocol, SourceRegistry } from "../../src/registry/SourceRegistry";
import { SearchSources } from "../../src/types/Manager";
import { SourceNames } from "../../src/types/Node";

const { Raw, DoubleSlash } = SourceProtocol;

describe("SourceRegistry", () => {
    it("knows every source, by its search prefix and by its name", () => {
        for (const source of Object.values(SearchSources)) expect(SourceRegistry.resolve(source)).toBe(source);

        expect(SourceRegistry.resolve(SourceNames.Youtube)).toBe(SearchSources.Youtube);
        expect(SourceRegistry.resolve(SourceNames.Spotify)).toBe(SearchSources.Spotify);
    });

    it("registers one or many sources, skipping empty ones", () => {
        expect(SourceRegistry.register({ source: "one" }, { source: "two" })).toEqual(["one", "two"]);
        expect(SourceRegistry.register([{ source: "one" }, { source: "three" }])).toEqual(["one", "three"]);
        expect(SourceRegistry.register({ source: "  " }, { source: "" })).toEqual([]);

        const registered = SourceRegistry.getRegistered();
        expect(registered.filter((name) => ["one", "two", "three"].includes(name))).toEqual(["one", "two", "three"]);
    });

    it("finds a source by its name or alias, ignoring case and spaces", () => {
        SourceRegistry.register({ source: "found", name: "Found-Alias" });

        for (const value of ["found", "FOUND", "  found  ", "found-alias"]) expect(SourceRegistry.resolve(value)).toBe("found");
        for (const value of ["unknown", "", "  "]) expect(SourceRegistry.resolve(value)).toBeUndefined();

        expect(SourceRegistry.isRegistered("found-alias")).toBe(true);
        expect(SourceRegistry.isRegistered("unknown")).toBe(false);
    });

    it.each<[string, string, string]>([
        [SearchSources.Youtube, "  a song  ", "ytsearch:a song"],
        [SourceNames.Spotify, "a song", "spsearch:a song"],
        [SearchSources.FloweryTTS, "hello", `${SearchSources.FloweryTTS}://hello`],
        [SearchSources.HTTP, "https://files.example/track.mp3", "https://files.example/track.mp3"],
        [SearchSources.Local, "/path/to/file.mp3", "/path/to/file.mp3"],
    ])("builds the identifier of %s", (source, query, expected) => {
        expect(SourceRegistry.createIdentifier(source, query)).toBe(expected);
    });

    it("refuses an identifier for an unknown source", () => {
        expect(() => SourceRegistry.createIdentifier("unknown", "query")).toThrow(TypeError);
    });

    it("changes the protocol of a source registered again, and keeps it when none is given", () => {
        SourceRegistry.register({ source: "again" });
        SourceRegistry.register({ source: "again", protocol: DoubleSlash });
        SourceRegistry.register({ source: "again" });
        expect(SourceRegistry.createIdentifier("again", "x")).toBe("again://x");

        SourceRegistry.register({ source: "again", protocol: Raw });
        expect(SourceRegistry.createIdentifier("again", "x")).toBe("x");
    });

    it("splits a query into its source and value", () => {
        SourceRegistry.register({ source: "split" });

        expect(SourceRegistry.parseQuery("split:  a song  ")).toEqual({ source: "split", value: "a song" });
        expect(SourceRegistry.parseQuery("split://a song")).toEqual({ source: "split", value: "a song" });
        for (const query of ["nothing-here just text", "", "  "]) expect(SourceRegistry.parseQuery(query)).toBeNull();
    });
});
