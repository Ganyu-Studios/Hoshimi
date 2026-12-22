import { afterEach, describe, expect, it } from "vitest";
import { connect, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const node = (id: number) => context.manager.nodeManager.get(`node-${id}`)!;

describe("drain", () => {
    it("moves every player off the node and resolves when it is empty", async () => {
        context = await connect(2);
        await context.createPlayers(
            Array.from({ length: 30 }, (_, index) => `g${index}`),
            ["A"],
        );
        await node(1).drain();

        expect(context.servers[0]!.players.size).toBe(0);
        expect(context.servers[1]!.players.size).toBe(30);
        expect(context.servers[1]!.starts).toHaveLength(30);
    });

    it("keeps new players off the node, even when they ask for it", async () => {
        context = await connect(2);
        await node(1).drain();

        expect(context.manager.playerManager.create({ guildId: "g", voiceId: "v", node: "node-1" }).node.id).toBe("node-2");
        expect(context.manager.nodeManager.getLeastUsed().id).toBe("node-2");
    });

    it("refuses players that are moved to the node", async () => {
        context = await connect(2);
        const player = await context.createPlayer("g", ["A"]);
        await node(2).drain();

        await expect(player.move("node-2")).rejects.toThrow("draining");
        expect(player.node.id).toBe("node-1");
    });

    it("takes players again when draining is set to false", async () => {
        context = await connect(2);
        await node(1).drain();
        node(1).draining = false;

        expect(context.manager.playerManager.create({ guildId: "g", voiceId: "v", node: "node-1" }).node.id).toBe("node-1");
    });

    it("rejects and keeps taking players when there is no other node", async () => {
        context = await connect(1);
        const player = await context.createPlayer("g", ["A"]);

        await expect(node(1).drain()).rejects.toThrow("No connected nodes");
        expect(node(1).draining).toBe(false);
        expect(player.node.id).toBe("node-1");
    });

    it("rejects with the amount of players that could not be moved", async () => {
        context = await connect(2);
        await context.createPlayer("g", ["A"]);
        const stuck = await context.createPlayer("h", ["A"]);
        await until(() => stuck.playing);
        stuck.voice.reset();

        await expect(node(1).drain()).rejects.toThrow("1 player");
        expect(node(1).draining).toBe(true);
        expect(context.servers[1]!.players.has("g")).toBe(true);
    });
});
