import { describe, expect, it } from "vitest";
import { State } from "../../src/types/Node";
import { createRealManager, createRealNode } from "../helpers";

function setup() {
    const manager = createRealManager();
    const node = (id: string, players: number, regions?: string[]) => {
        const created = createRealNode(manager, { id, regions });
        created.stats = { players, cpu: { systemLoad: 0 } } as never;
        return created;
    };

    return { manager, eu: node("eu", 50, ["rotterdam", "Frankfurt"]), eu2: node("eu2", 20, ["rotterdam"]), us: node("us", 1) };
}

describe("node regions", () => {
    it("chooses the least used node of the region", () => {
        const { manager } = setup();

        expect(manager.nodeManager.getLeastUsed(undefined, "rotterdam").id).toBe("eu2");
        expect(manager.nodeManager.getLeastUsed(undefined, "frankfurt").id).toBe("eu");
    });

    it("falls back to every node when none has the region", () => {
        const { manager, eu, eu2 } = setup();

        expect(manager.nodeManager.getLeastUsed(undefined, "japan").id).toBe("us");

        eu.state = State.Disconnected;
        eu2.state = State.Disconnected;
        expect(manager.nodeManager.getLeastUsed(undefined, "rotterdam").id).toBe("us");
    });

    it("chooses the node of a new player by its region", () => {
        const { manager } = setup();

        expect(manager.createPlayer({ guildId: "a", voiceId: "v", region: "rotterdam" }).node.id).toBe("eu2");
        expect(manager.createPlayer({ guildId: "b", voiceId: "v" }).node.id).toBe("us");
    });

    it("prefers a node that was asked for by id", () => {
        const { manager } = setup();

        expect(manager.createPlayer({ guildId: "a", voiceId: "v", region: "rotterdam", node: "us" }).node.id).toBe("us");
    });
});
