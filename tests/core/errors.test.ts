import { describe, expect, it } from "vitest";
import {
    ManagerError,
    NodeError,
    NodeManagerError,
    OptionError,
    PlayerError,
    ResolveError,
    RestError,
    StorageError,
} from "../../src/classes/Errors";

describe("Errors", () => {
    it.each([
        [new ManagerError("failed"), "ManagerError"],
        [new OptionError("failed"), "OptionError"],
        [new PlayerError("failed"), "PlayerError"],
        [new StorageError("failed"), "StorageError"],
        [new NodeManagerError("failed"), "NodeManagerError"],
        [new ResolveError("failed"), "ResolveError"],
        [new NodeError({ id: "node-1", message: "failed" }), "NodeError | node-1"],
    ])("%s has its name and message", (error, name) => {
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe(`Hoshimi [${name}]`);
        expect(error.message).toBe("failed");
    });

    it("RestError keeps the answer of the node, with or without a message", () => {
        const data = { timestamp: 1, status: 404, error: "Not Found", path: "/v4/loadtracks", trace: "trace" };

        const error = new RestError({ ...data, message: "Track not found" });
        expect(error).toMatchObject({ ...data, name: "Hoshimi [RestError]" });
        expect(error.message).toBe("Rest request failed with response code: 404 | message: Track not found");

        expect(new RestError({ ...data, message: "" }).message).toBe("Rest request failed with response code: 404");
    });
});
