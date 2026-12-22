import { describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import type { WebSocketClosedEvent } from "../../src/types/Player";
import { socketClosed } from "../../src/util/events/player";
import { createRealManager, createRealNode, createRealPlayer } from "../helpers";

function setup(voiceRecovery: object = { maxAmount: 2 }) {
    const manager = createRealManager({ playerOptions: { onDisconnect: { voiceRecovery } } });
    createRealNode(manager);
    const player = createRealPlayer(manager);
    manager.ready = true;
    manager.options.client.id = "bot";
    player.connected = true;

    const failed = vi.fn();
    manager.on(EventNames.PlayerError, failed);

    const close = (code: number) => socketClosed.call(player, { code, reason: "", byRemote: true } as WebSocketClosedEvent);

    return { manager, player, failed, close, sendPayload: vi.mocked(manager.options.sendPayload) };
}

const join = expect.objectContaining({ op: 4, d: expect.objectContaining({ channel_id: "voice-1" }) });

describe("onDisconnect.voiceRecovery", () => {
    it.each([4006, 4009, 4015])("joins the channel again after code %i", async (code) => {
        const { player, sendPayload, close } = setup();
        await close(code);

        expect(sendPayload.mock.calls).toEqual([[player.guildId, join]]);
    });

    it.each([1000, 4004, 4014, 4017, 4021, 4022])("does nothing after code %i", async (code) => {
        const { sendPayload, close } = setup();
        await close(code);

        expect(sendPayload).not.toHaveBeenCalled();
    });

    it("gives up at the limit and reports it", async () => {
        const { player, sendPayload, failed, close } = setup();
        await close(4006);
        await close(4006);
        await close(4006);

        expect(sendPayload).toHaveBeenCalledTimes(2);
        expect(failed).toHaveBeenCalledWith(player, expect.objectContaining({ message: expect.stringContaining("4006") }));
    });

    it("does not rejoin after the bot was kicked", async () => {
        const { manager, player, sendPayload, close } = setup();
        await manager.updateVoiceState({
            t: "VOICE_STATE_UPDATE",
            d: { guild_id: player.guildId, user_id: "bot", channel_id: null, session_id: "session" },
        } as never);
        sendPayload.mockClear();
        await close(4006);

        expect(sendPayload).not.toHaveBeenCalled();
    });

    it("does not rejoin for a destroyed player", async () => {
        const { player, sendPayload, close } = setup();
        await player.destroy();
        sendPayload.mockClear();
        await close(4006);

        expect(sendPayload).not.toHaveBeenCalled();
    });

    it("reports a join that could not be sent", async () => {
        const { player, sendPayload, failed, close } = setup();
        const error = new Error("shard down");
        sendPayload.mockRejectedValueOnce(error);
        await close(4006);

        expect(failed).toHaveBeenCalledWith(player, error);
    });

    it("does nothing by default", async () => {
        const { sendPayload, close } = setup({});
        await close(4006);

        expect(sendPayload).not.toHaveBeenCalled();
    });
});
