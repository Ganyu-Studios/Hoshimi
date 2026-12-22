import { afterEach, describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { type PlayerStructure, Structures } from "../../src/types/Structures";
import { resumeByLibrary } from "../../src/util/events/player";
import { createMockTrackData, createRealManager, createRealNode, createRealPlayer } from "../helpers";

const track = (id: string) =>
    Structures.Track(createMockTrackData({ encoded: `enc-${id}`, info: { identifier: id, title: id } }) as never, {});

function setup(amount: number = 1) {
    const manager = createRealManager();
    const node = createRealNode(manager);

    const players = Array.from({ length: amount }, (_, index): PlayerStructure => {
        const player = createRealPlayer(manager, { guildId: `guild-${index}` });
        player.voice.patch({ endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" });
        player.connected = true;
        player.playing = true;
        player.queue.current = track("A");
        return player;
    });

    return { manager, node, players, player: players[0]! };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("resumeByLibrary", () => {
    it("keeps the queue and the history as they were", async () => {
        const { node, player } = setup();
        player.queue.history = [track("H")];
        await player.queue.add([track("B"), track("C")]);

        await resumeByLibrary(node, [player]);

        expect(player.queue.current?.info.identifier).toBe("A");
        expect(player.queue.tracks.map((t) => t.info.identifier)).toEqual(["B", "C"]);
        expect(player.queue.history.map((t) => t.info.identifier)).toEqual(["H"]);
    });

    it("restores the voice, volume, filters, position and pause", async () => {
        const { node, player } = setup();
        player.volume = 40;
        player.paused = true;
        player.lastPosition = 30_000;
        player.filterManager.data = { timescale: { speed: 1.2 } };

        await resumeByLibrary(node, [player]);

        const sent = Object.assign({}, ...vi.mocked(node.updatePlayer).mock.calls.map(([data]) => data.playerOptions));
        expect(sent).toMatchObject({
            voice: { endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" },
            volume: 40,
            filters: { timescale: { speed: 1.2 } },
            position: 30_000,
            paused: true,
            track: { encoded: "enc-A" },
        });
    });

    it("resumes the other players when one fails", async () => {
        const { manager, node, players } = setup(3);
        const nodeError = vi.fn();
        manager.on(EventNames.NodeError, nodeError);
        vi.mocked(node.updatePlayer).mockRejectedValueOnce(new Error("rest down"));

        await resumeByLibrary(node, players);

        const resumed = vi.mocked(node.updatePlayer).mock.calls.filter(([data]) => data.playerOptions?.track);
        expect(resumed.map(([data]) => data.guildId)).toEqual(["guild-1", "guild-2"]);
        expect(nodeError).toHaveBeenCalledOnce();
    });
});
