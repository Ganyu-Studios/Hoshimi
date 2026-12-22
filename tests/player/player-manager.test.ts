import { afterEach, describe, expect, it, vi } from "vitest";
import { PlayerManager } from "../../src/classes/player/Manager";
import { EventNames } from "../../src/types/Manager";
import { type PlayerStructure, Structures } from "../../src/types/Structures";
import { createRealManager, createRealNode } from "../helpers";

function setup() {
    const manager = createRealManager();
    createRealNode(manager);
    createRealNode(manager, { id: "node-2" });

    return { manager, playerManager: manager.playerManager };
}

describe("PlayerManager", () => {
    it("creates one player per guild and announces it once", () => {
        const { manager, playerManager } = setup();
        const created = vi.fn();
        manager.on(EventNames.PlayerCreate, created);

        const player = playerManager.create({ guildId: "g", voiceId: "voice-1" });

        expect(playerManager.create({ guildId: "g", voiceId: "voice-2" })).toBe(player);
        expect(playerManager.get("g")).toBe(player);
        expect(created.mock.calls).toEqual([[player]]);
    });

    it("forgets a deleted player", () => {
        const { playerManager } = setup();
        playerManager.create({ guildId: "g", voiceId: "voice-1" });

        expect(playerManager.delete("g")).toBe(true);
        expect(playerManager.delete("g")).toBe(false);
        expect(playerManager.get("g")).toBeUndefined();
    });

    it("gets the players of a node, by node or by id", () => {
        const { manager, playerManager } = setup();
        const a = playerManager.create({ guildId: "a", voiceId: "voice-1", node: "node-1" });
        const b = playerManager.create({ guildId: "b", voiceId: "voice-1", node: "node-2" });

        expect(playerManager.getByNode("node-1")).toEqual([a]);
        expect(playerManager.getByNode(manager.nodeManager.get("node-2")!)).toEqual([b]);
        expect(playerManager.getByNode("missing")).toEqual([]);
    });

    it("shares its players with the shortcuts of the manager", async () => {
        const { manager, playerManager } = setup();
        const player = manager.createPlayer({ guildId: "g", voiceId: "voice-1" });

        expect(manager.players).toBe(playerManager.players);
        expect(playerManager.get("g")).toBe(player);
        expect(manager.getPlayer("g")).toBe(player);
        await expect(manager.restorePlayer(player.snapshot())).rejects.toThrow("already");

        expect(manager.deletePlayer("g")).toBe(true);
        expect(manager.players.size).toBe(0);
    });
});

describe("a custom PlayerManager", () => {
    const original = Structures.PlayerManager;

    afterEach(() => {
        Structures.PlayerManager = original;
    });

    it("is used by the shortcuts and by the players", async () => {
        const deleted: string[] = [];

        class CustomPlayerManager extends PlayerManager {
            public override create(options: Parameters<PlayerManager["create"]>[0]): PlayerStructure {
                return super.create({ ...options, volume: 30 });
            }

            public override delete(guildId: string): boolean {
                deleted.push(guildId);
                return super.delete(guildId);
            }
        }

        Structures.PlayerManager = (...args) => new CustomPlayerManager(...args);

        const { manager } = setup();
        const player = manager.createPlayer({ guildId: "g", voiceId: "voice-1" });
        await player.destroy();

        expect(player.volume).toBe(30);
        expect(deleted).toEqual(["g"]);
    });
});
