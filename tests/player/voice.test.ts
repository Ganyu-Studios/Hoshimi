import { describe, expect, it, vi } from "vitest";
import { DestroyReasons, EventNames, type HoshimiOptions } from "../../src/types/Manager";
import type { WebSocketClosedEvent } from "../../src/types/Player";
import { socketClosed } from "../../src/util/events/player";
import { createRealPlayer, setupPlayer, titles } from "../helpers";

type DisconnectOptions = NonNullable<NonNullable<HoshimiOptions["playerOptions"]>["onDisconnect"]>;

const connection = { endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" };

/** A player in the channel `voice-1`, with the messages of Discord about it. */
const setup = (onDisconnect: DisconnectOptions = {}) => {
    const context = setupPlayer({ playerOptions: { onDisconnect } });
    const { manager, player } = context;
    manager.ready = true;
    manager.options.client.id = "bot";
    player.connected = true;
    player.voice.patch(connection);

    const update = (t: string, d: object) => manager.updateVoiceState({ t, d: { guild_id: player.guildId, ...d } } as never);
    const state = (channel_id: string | null, user_id = "bot") => update("VOICE_STATE_UPDATE", { user_id, channel_id, session_id: "new" });
    const server = (token: string, endpoint: string | null) => update("VOICE_SERVER_UPDATE", { token, endpoint });

    return {
        ...context,
        sendPayload: vi.mocked(manager.options.sendPayload),
        disconnected: context.listen(EventNames.PlayerDisconnect),
        destroyed: context.listen(EventNames.PlayerDestroy),
        failed: context.listen(EventNames.PlayerError),
        play: vi.spyOn(player, "play").mockResolvedValue(),
        state,
        server,
        left: () => state(null),
        close: (code: number) => socketClosed.call(player, { code, reason: "", byRemote: true } as WebSocketClosedEvent),
    };
};

/** The message to Discord that joins a channel, or leaves it with `null`. */
const join = (channel_id: string | null, state: object = {}) => [
    "guild-1",
    { op: 4, d: { guild_id: "guild-1", self_deaf: true, self_mute: false, channel_id, ...state } },
];

describe("PlayerVoiceState", () => {
    it("is only sent to the node when it is complete", () => {
        const { voice } = setup().player;
        expect(voice.toJSON()).toEqual(connection);
        expect(voice.toNode()).toEqual(connection);

        voice.token = null;
        expect(voice.toNode()).toBeNull();
        voice.reset();
        expect(voice.toJSON()).toEqual({ endpoint: null, sessionId: null, token: null, channelId: null });
    });

    it("sends each change to Discord and keeps the rest", async () => {
        const { player, sendPayload, listen } = setup();
        const moved = listen(EventNames.PlayerMove);
        const { voice } = player;

        await voice.mute();
        await voice.deaf();
        await voice.move("voice-2");
        await voice.move("voice-2");
        await voice.setState({ voiceId: null });

        const state = { self_mute: true, self_deaf: false };
        expect(sendPayload.mock.calls).toEqual([
            join("voice-1", { self_mute: true }),
            join("voice-1", state),
            join("voice-2", state),
            join("voice-2", state),
            join(null, state),
        ]);
        expect(moved.mock.calls).toEqual([[player, "voice-1", "voice-2"]]);
        expect(player).toMatchObject({ selfMute: true, selfDeaf: false, voiceId: undefined });
    });

    it("connects only when it is out of a channel and has one to join", async () => {
        const { player, sendPayload } = setup();
        await player.connect();
        expect(sendPayload).not.toHaveBeenCalled();

        player.connected = false;
        await player.connect();
        expect(sendPayload.mock.calls).toEqual([join("voice-1")]);
        expect(player.connected).toBe(true);

        Object.assign(player, { connected: false, voiceId: undefined });
        await player.connect();
        expect(sendPayload).toHaveBeenCalledOnce();
    });

    it("does not take the player for connected when Discord cannot be reached", async () => {
        const { player, sendPayload } = setup();
        player.connected = false;
        sendPayload.mockRejectedValueOnce(new Error("shard down"));

        await expect(player.connect()).rejects.toThrow("shard down");
        expect(player.connected).toBe(false);
    });
});

describe("a new voice server", () => {
    // Discord moves the voice server of a guild on its own: first an update without an endpoint, as the
    // current one goes away, then another with the new one.
    it("is ignored until it has an endpoint, and then sent to the node", async () => {
        const { node, player, server } = setup();
        await server("token-B", null);

        expect(node.updatePlayer).not.toHaveBeenCalled();
        expect(player.voice.toNode()).toEqual(connection);

        await server("token-B", "new.discord.media:443");
        const voice = { ...connection, token: "token-B", endpoint: "new.discord.media:443" };
        expect(node.updatePlayer).toHaveBeenCalledExactlyOnceWith({ guildId: "guild-1", playerOptions: { voice } });
    });
});

describe("a new voice channel", () => {
    it("is taken over when someone moves the bot, and not when it stays in its own", async () => {
        const { player, sendPayload, listen, state } = setup();
        const moved = listen(EventNames.PlayerMove);
        await state("voice-1");
        expect(player.voice.sessionId).toBe("new");

        await state("voice-2");
        await state("voice-3", "someone");

        expect(moved.mock.calls).toEqual([[player, "voice-1", "voice-2"]]);
        expect(player.voiceId).toBe("voice-2");
        expect(sendPayload).not.toHaveBeenCalled();
    });
});

describe("playerDisconnect", () => {
    it.each([
        ["the bot is kicked", false],
        ["the bot leaves on its own", true],
    ])("is emitted once with the old channel when %s", async (_, isOwn) => {
        const { player, disconnected, left } = setup();
        if (isOwn) await player.disconnect();
        await left();
        await left();

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
        expect(player.connected).toBe(false);
    });

    it("is emitted once, before the player is destroyed, with autoDestroy", async () => {
        const { player, disconnected, destroyed, left } = setup({ autoDestroy: true });
        await left();

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
        expect(destroyed.mock.calls).toEqual([[player, DestroyReasons.VoiceChannelLeft]]);
        expect(disconnected.mock.invocationCallOrder[0]).toBeLessThan(destroyed.mock.invocationCallOrder[0]!);
    });

    it.each([
        ["without options", {}, DestroyReasons.Stop],
        ["with autoDestroy", { autoDestroy: true }, DestroyReasons.VoiceChannelLeft],
    ])("is emitted once when a listener destroys the player, %s", async (_, options, reason) => {
        const { player, disconnected, destroyed, left } = setup(options);
        disconnected.mockImplementation(() => player.destroy());
        await left();
        await vi.waitFor(() => expect(destroyed).toHaveBeenCalled());

        expect(disconnected.mock.calls).toEqual([[player, "voice-1"]]);
        expect(destroyed.mock.calls).toEqual([[player, reason]]);
    });

    it("is not emitted when another member leaves", async () => {
        const { disconnected, state } = setup();
        await state(null, "someone");

        expect(disconnected).not.toHaveBeenCalled();
    });
});

describe("onDisconnect.autoReconnect", () => {
    const start = () => setup({ autoReconnect: true });

    it("joins the channel again and plays the current track where it was", async () => {
        const { player, A, sendPayload, disconnected, play, left } = start();
        Object.assign(player, { paused: true, lastPosition: 42_000, lastPositionUpdate: null });
        await left();

        expect(sendPayload.mock.calls).toEqual([join("voice-1")]);
        expect(player.connected).toBe(true);
        expect(disconnected).not.toHaveBeenCalled();
        // The join brings a new session, token and endpoint.
        expect(player.voice.toNode()).toBeNull();
        expect(play).toHaveBeenCalledExactlyOnceWith({ track: A, paused: true, position: 42_000 });
    });

    it("does not undo a disconnect of our own", async () => {
        const { player, sendPayload, play, left } = start();
        await player.disconnect();
        sendPayload.mockClear();
        await left();

        expect(sendPayload).not.toHaveBeenCalled();
        expect(play).not.toHaveBeenCalled();
        expect(player.connected).toBe(false);
    });

    it("joins again but does not start the queue when nothing was playing", async () => {
        const { player, sendPayload, play, left } = start();
        player.queue.current = null;
        await left();

        expect(sendPayload.mock.calls).toEqual([join("voice-1")]);
        expect(play).not.toHaveBeenCalled();
        expect(titles(player)).toEqual(["B"]);
    });

    it.each(["connect", "play"] as const)("reports the error and destroys the player when %s() fails", async (method) => {
        const { player, disconnected, failed, left } = start();
        const error = new Error("no permission");
        vi.spyOn(player, method).mockRejectedValueOnce(error);
        await left();

        expect(failed).toHaveBeenCalledExactlyOnceWith(player, error);
        expect(disconnected).toHaveBeenCalledOnce();
        expect(player.destroyed).toBe(true);
    });
});

describe("onDisconnect.voiceRecovery", () => {
    const start = (voiceRecovery: DisconnectOptions["voiceRecovery"] = { maxAmount: 2 }) => setup({ voiceRecovery });

    it.each([4006, 4009, 4015])("joins the channel again after the code %i", async (code) => {
        const { sendPayload, close } = start();
        await close(code);

        expect(sendPayload.mock.calls).toEqual([join("voice-1")]);
    });

    it.each([1000, 4004, 4014, 4017, 4021, 4022])("does nothing after the code %i", async (code) => {
        const { sendPayload, close } = start();
        await close(code);

        expect(sendPayload).not.toHaveBeenCalled();
    });

    it("gives up at the limit and reports it", async () => {
        const { player, sendPayload, failed, close } = start();
        for (let index = 0; index < 3; index++) await close(4006);

        expect(sendPayload).toHaveBeenCalledTimes(2);
        expect(failed).toHaveBeenCalledWith(player, expect.objectContaining({ message: expect.stringContaining("4006") }));
    });

    it.each([
        ["after the bot was kicked", ({ left }: ReturnType<typeof setup>) => left()],
        ["for a destroyed player", ({ player }: ReturnType<typeof setup>) => player.destroy()],
    ])("does not join again %s", async (_, leave) => {
        const context = start();
        await leave(context);
        context.sendPayload.mockClear();
        await context.close(4006);

        expect(context.sendPayload).not.toHaveBeenCalled();
    });

    it("reports a join that could not be sent", async () => {
        const { player, sendPayload, failed, close } = start();
        const error = new Error("shard down");
        sendPayload.mockRejectedValueOnce(error);
        await close(4006);

        expect(failed).toHaveBeenCalledExactlyOnceWith(player, error);
    });

    it("is off by default", async () => {
        const { sendPayload, close } = start({});
        await close(4006);

        expect(sendPayload).not.toHaveBeenCalled();
    });
});

it("each player has its own voice state", () => {
    const { manager, player } = setup();

    expect(createRealPlayer(manager, { guildId: "guild-2" }).voice.toNode()).toBeNull();
    expect(player.voice.toNode()).toEqual(connection);
});
