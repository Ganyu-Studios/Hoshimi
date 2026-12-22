import { afterEach, describe, expect, it } from "vitest";
import type { HoshimiOptions } from "../../src/types/Manager";
import { connect } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const searches = async (urlFilter: HoshimiOptions["urlFilter"], ...queries: string[]): Promise<string[]> => {
    context = await connect(1, { urlFilter });
    context.server.requests.length = 0;
    const results: string[] = [];

    for (const query of queries) {
        const before = context.server.requests.length;
        await context.manager.search({ query, requester: {} }).then(
            () => results.push(context.server.requests.length > before ? "sent" : "nothing"),
            (error) => results.push(context.server.requests.length > before ? "sent" : error.name),
        );
    }

    return results;
};

const refused = "Hoshimi [UrlFilterError]";

describe("urlFilter", () => {
    it("refuses a blocked host and its subdomains before anything is sent", async () => {
        expect(
            await searches(
                { block: ["example.com"] },
                "https://example.com/a",
                "https://EXAMPLE.com./a",
                "https://cdn.example.com/a",
                "https://user@example.com:8080/a",
                "https://notexample.com/a",
                "https://other.org/?u=example.com",
            ),
        ).toEqual([refused, refused, refused, refused, "sent", "sent"]);
    });

    it("refuses every other host with an allow list", async () => {
        expect(
            await searches(
                { allow: ["youtube.com"] },
                "https://www.youtube.com/watch?v=1",
                "https://youtube.com@evil.com/",
                "http://127.0.0.1/",
            ),
        ).toEqual(["sent", refused, refused]);
    });

    it("lets the block list win over the allow list", async () => {
        expect(
            await searches({ allow: ["example.com"], block: ["cdn.example.com"] }, "https://example.com/", "https://cdn.example.com/"),
        ).toEqual(["sent", refused]);
    });

    it("tests a regular expression on the whole link, every time", async () => {
        expect(await searches({ block: [/\.m3u8$/g] }, "https://a.com/x.m3u8", "https://a.com/x.m3u8", "https://a.com/x.mp3")).toEqual([
            refused,
            refused,
            "sent",
        ]);
    });

    it("checks a link behind a source prefix", async () => {
        expect(await searches({ block: ["example.com"] }, "http:icy://example.com/live", "ytsearch:https://example.com/a")).toEqual([
            refused,
            refused,
        ]);
    });

    it("refuses a link it cannot read", async () => {
        expect(await searches({ block: ["example.com"] }, "http:icy://exa mple.com:port/")).toEqual([refused]);
    });

    it("never refuses a normal search", async () => {
        expect(await searches({ allow: ["youtube.com"] }, "never gonna give you up", "AC/DC: live")).toEqual(["sent", "sent"]);
    });

    it("refuses nothing by default", async () => {
        expect(await searches(undefined, "https://example.com/a")).toEqual(["sent"]);
    });
});
