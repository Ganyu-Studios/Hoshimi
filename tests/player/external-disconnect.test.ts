import { describe, expect, it, vi } from "vitest";
import { DestroyReasons, EventNames } from "../../src/types/Manager";
import { createRealManager, createRealNode, createRealPlayer } from "../helpers";

function setup(onDisconnect = {}) {
    const manager = createRealManager({ playerOptions: { onDisconnect } });
    createRealNode(manager);
    const player = createRealPlayer(manager);
    manager.ready = true;
    manager.options.client.id = "bot";
    player.connected = true;

    const disconnected = vi.fn();
    manager.on(EventNames.PlayerDisconnect, disconnected);

    const left = () =>
        manager.updateVoiceState({
            t: "VOICE_STATE_UPDATE",
            d: { guild_id: player.guildId, user_id: "bot", channel_id: null, session_id: "session" },
        } as never);

    return { manager, player, disconnected, left };
}

describe("playerDisconnect", () => {
    it("is emitted once with the old channel when the bot is kicked", async () => {
        const { player, disconnected, left } = setup();
        await left();
        await left();

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
    });

    it("is emitted once for our own disconnect", async () => {
        const { player, disconnected, left } = setup();
        await player.disconnect();
        await left();

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
    });

    it("is emitted once, before the player is destroyed, with autoDestroy", async () => {
        const { manager, player, disconnected, left } = setup({ autoDestroy: true });
        const destroyed = vi.fn();
        manager.on(EventNames.PlayerDestroy, destroyed);
        await left();

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
        expect(destroyed).toHaveBeenCalledOnce();
        expect(disconnected.mock.invocationCallOrder[0]).toBeLessThan(destroyed.mock.invocationCallOrder[0]!);
    });

    it("is not emitted with autoReconnect, which rejoins", async () => {
        const { player, disconnected, left } = setup({ autoReconnect: true });
        await left();

        expect(disconnected).not.toHaveBeenCalled();
        expect(player.voiceId).toBe("voice-1");
        expect(player.connected).toBe(true);
    });

    it("is emitted once when autoReconnect cannot rejoin", async () => {
        const { player, disconnected, left } = setup({ autoReconnect: true });
        vi.spyOn(player, "connect").mockRejectedValueOnce(new Error("no permission"));
        await left();

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
        expect(player.destroyed).toBe(true);
    });

    it.each([
        ["without options", {}, DestroyReasons.Stop],
        ["with autoDestroy", { autoDestroy: true }, DestroyReasons.VoiceChannelLeft],
    ])("is emitted once when a listener destroys the player, %s", async (_, options, reason) => {
        const { manager, player, disconnected, left } = setup(options);
        const destroyed = vi.fn();
        manager.on(EventNames.PlayerDestroy, destroyed);
        disconnected.mockImplementation(() => player.destroy());
        await left();
        await vi.waitFor(() => expect(destroyed).toHaveBeenCalled());

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
        expect(destroyed.mock.calls).toEqual([[player, reason]]);
    });

    it("is not emitted when another member leaves", async () => {
        const { manager, player, disconnected } = setup();
        await manager.updateVoiceState({
            t: "VOICE_STATE_UPDATE",
            d: { guild_id: player.guildId, user_id: "someone", channel_id: null, session_id: "session" },
        } as never);

        expect(disconnected).not.toHaveBeenCalled();
    });
});
