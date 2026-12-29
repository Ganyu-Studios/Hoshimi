import { describe, expect, it, vi } from "vitest";
import { NodeManagerError } from "../../src/classes/Errors";
import { EventNames } from "../../src/types/Manager";
import { NodeSortTypes, State } from "../../src/types/Node";
import { createRealManager, createRealNode } from "../helpers";

const setup = () => {
    const manager = createRealManager();
    return { manager, nodeManager: manager.nodeManager };
};

describe("NodeManager", () => {
    it("creates, finds and deletes a node by id or by the node itself", () => {
        const { manager, nodeManager } = setup();
        const emit = vi.spyOn(manager, "emit");
        const options = { host: "localhost", port: 2333, password: "pass" };
        const node = nodeManager.create(options);

        expect(node.id).toBe("localhost:2333");
        expect(nodeManager.create({ ...options, id: node.id })).toBe(node);
        expect(emit.mock.calls).toEqual([[EventNames.NodeCreate, node]]);

        expect(nodeManager.get(node.id)).toBe(node);
        expect(nodeManager.get(node)).toBe(node);
        expect(nodeManager.delete(node)).toBe(true);
        expect(nodeManager.get(node.id)).toBeUndefined();
    });

    it.each([
        ["connect", [State.Idle, State.Disconnected]],
        ["reconnect", [State.Idle, State.Disconnected]],
        ["disconnect", [State.Idle, State.Connected]],
        ["destroy", [State.Idle, State.Connected, State.Disconnected]],
    ] as const)("%s reaches one node, and its All version every node it applies to", (method, states) => {
        const { manager, nodeManager } = setup();
        const called: string[] = [];
        for (const state of [State.Idle, State.Connected, State.Disconnected]) {
            const node = createRealNode(manager, { id: state.toString() });
            node.state = state;
            vi.spyOn(node, method).mockImplementation(() => void called.push(node.id));
        }

        nodeManager[method](State.Idle.toString());
        nodeManager[method]("unknown");
        expect(called.splice(0)).toEqual([State.Idle.toString()]);

        nodeManager[`${method}All`]();
        expect(called).toEqual(states.map(String));
    });
});

describe("NodeManager.getLeastUsed", () => {
    /** Three nodes with the regions of the real world and a different amount of players. */
    const setupNodes = () => {
        const { manager, nodeManager } = setup();
        const node = (id: string, players: number, regions?: string[]) => {
            const created = createRealNode(manager, { id, regions });
            created.stats = { players, cpu: { systemLoad: 0 } } as never;
            return created;
        };

        return {
            manager,
            nodeManager,
            eu: node("eu", 50, ["rotterdam", "Frankfurt"]),
            eu2: node("eu2", 20, ["rotterdam"]),
            us: node("us", 1),
        };
    };

    it("throws when no node is connected", () => {
        const { manager, nodeManager } = setup();
        createRealNode(manager).state = State.Disconnected;

        expect(() => nodeManager.getLeastUsed()).toThrow(NodeManagerError);
    });

    it("skips a disconnected node", () => {
        const { nodeManager, us } = setupNodes();
        expect(nodeManager.getLeastUsed()).toBe(us);

        us.state = State.Disconnected;
        expect(nodeManager.getLeastUsed().id).toBe("eu2");
    });

    // The best node of each type is the worst one of the others.
    it.each([
        [NodeSortTypes.Players, { players: 1 }],
        [NodeSortTypes.PlayingPlayers, { playingPlayers: 1 }],
        [NodeSortTypes.SystemLoad, { cpu: { systemLoad: 0.1, lavalinkLoad: 0.9 } }],
        [NodeSortTypes.LavalinkLoad, { cpu: { systemLoad: 0.9, lavalinkLoad: 0.1 } }],
        [NodeSortTypes.Cpu, { cpu: { systemLoad: 0.4, lavalinkLoad: 0.4 } }],
        [NodeSortTypes.Memory, { memory: { used: 1, allocated: 10 } }],
        [NodeSortTypes.Penalties, { players: 1 }],
    ])("sorts by %s", (type, better) => {
        const { manager, nodeManager } = setup();
        const stats = {
            players: 9,
            playingPlayers: 9,
            cpu: { systemLoad: 0.5, lavalinkLoad: 0.5 },
            memory: { used: 9, allocated: 10 },
            frameStats: null,
        };
        createRealNode(manager, { id: "a" }).stats = stats as never;
        createRealNode(manager, { id: "b" }).stats = { ...stats, ...better } as never;
        createRealNode(manager, { id: "c" }).stats = stats as never;

        expect(nodeManager.getLeastUsed(type).id).toBe("b");
    });

    it("chooses the least used node of a region, or of all when the region has none", () => {
        const { nodeManager, eu, eu2 } = setupNodes();

        expect(nodeManager.getLeastUsed(undefined, "rotterdam").id).toBe("eu2");
        expect(nodeManager.getLeastUsed(undefined, "frankfurt").id).toBe("eu");
        expect(nodeManager.getLeastUsed(undefined, "japan").id).toBe("us");

        eu.state = State.Disconnected;
        eu2.state = State.Disconnected;
        expect(nodeManager.getLeastUsed(undefined, "rotterdam").id).toBe("us");
    });

    it("gives a new player the node it asks for, then the one of its region", () => {
        const { manager } = setupNodes();
        const options = { voiceId: "v", region: "rotterdam" };

        expect(manager.playerManager.create({ ...options, guildId: "a" }).node.id).toBe("eu2");
        expect(manager.playerManager.create({ ...options, guildId: "b", node: "us" }).node.id).toBe("us");
    });
});
