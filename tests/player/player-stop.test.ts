import { describe, expect, it, vi } from "vitest";
import { PlayerError } from "../../src/classes/Errors";
import { EventNames } from "../../src/types/Manager";
import { State } from "../../src/types/Node";
import { LoopMode, TrackEndReason } from "../../src/types/Player";
import { setupPlayer, titles, track, unresolved } from "../helpers";

const { Finished, Stopped } = TrackEndReason;

describe("stop({ destroy: false })", () => {
    it("stops the track and keeps the queue instead of playing the next one", async () => {
        const { player, A, listen, end } = setupPlayer();
        const [ended, queueEnd] = [listen(EventNames.TrackEnd), listen(EventNames.QueueEnd)];
        const play = vi.spyOn(player, "play");
        await player.stop({ destroy: false });
        await end(A, Stopped);

        expect(play).not.toHaveBeenCalled();
        expect(player.queue.current).toBeNull();
        expect(player.playing).toBe(false);
        expect(titles(player)).toEqual(["B"]);
        expect(ended).toHaveBeenCalledWith(player, A, expect.anything());
        expect(queueEnd).not.toHaveBeenCalled();
    });

    it("does not run the autoplay when the last track is stopped", async () => {
        const autoplayFn = vi.fn();
        const { player, A, listen, end } = setupPlayer({ queueOptions: { autoPlay: true, autoplayFn } });
        const queueEnd = listen(EventNames.QueueEnd);
        player.queue.tracks = [];
        await player.stop({ destroy: false });
        await end(A, Stopped);

        expect(autoplayFn).not.toHaveBeenCalled();
        expect(queueEnd).not.toHaveBeenCalled();
        expect(player.queue.current).toBeNull();
    });

    it("also stops when the end arrives before the answer of the request", async () => {
        const { node, player, A, end } = setupPlayer();
        const play = vi.spyOn(player, "play");
        vi.mocked(node.stopPlayer).mockImplementationOnce(async () => {
            await end(A, Stopped);
            return {} as never;
        });
        await player.stop({ destroy: false });

        expect(play).not.toHaveBeenCalled();
        expect(player.queue.current).toBeNull();
    });

    it("leaves a track played right after it alone", async () => {
        const { player, A, B, end } = setupPlayer();
        await player.stop({ destroy: false });
        player.queue.current = B; // play() ran before the end of the stopped track arrived
        await end(A, Stopped);

        expect(player.queue.current).toBe(B);
        expect(await player.data.get("internal_stopPlaying")).toBeUndefined();
    });

    it("leaves nothing current when the next track was being searched, so skip() plays it", async () => {
        const { player, A, end } = setupPlayer();
        const next = unresolved("N");
        player.queue.tracks = [next];
        const resolve = vi.spyOn(next, "resolve").mockImplementation(async () => {
            await player.stop({ destroy: false });
            return track("N");
        });
        await end(A);
        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["N"]);

        resolve.mockResolvedValue(track("N"));
        await player.skip();
        expect(player.queue.current?.info.title).toBe("N");
    });

    // Otherwise the end of a later track is taken for this stop, and the queue does not go on.
    it.each([
        [
            "its end was handled",
            async ({ player, A, end }: ReturnType<typeof setupPlayer>) => {
                await player.stop({ destroy: false });
                await end(A, Stopped);
            },
        ],
        [
            "nothing was playing",
            async ({ player }: ReturnType<typeof setupPlayer>) => {
                player.queue.current = null;
                await player.stop({ destroy: false });
            },
        ],
        [
            "its request failed",
            async ({ node, player }: ReturnType<typeof setupPlayer>) => {
                vi.mocked(node.stopPlayer).mockRejectedValueOnce(new Error("node down"));
                await expect(player.stop({ destroy: false })).rejects.toThrow("node down");
            },
        ],
    ])("is forgotten by the next play() after %s", async (_, stop) => {
        const context = setupPlayer();
        const { player, B, end } = context;
        await stop(context);
        await player.play();
        expect(player.queue.current).toBe(B);

        await end(B, Finished);
        expect(titles(player.queue.history)).toContain("B");
    });
});

describe("skip", () => {
    it.each([
        ["without a loop", LoopMode.Off, []],
        ["with the track loop, which it keeps", LoopMode.Track, []],
        ["with the queue loop, which queues the skipped one again", LoopMode.Queue, ["A"]],
    ])("plays the next track %s", async (_, loop, queued) => {
        const { player, A, B, end } = setupPlayer();
        const play = vi.spyOn(player, "play");
        player.setLoop(loop);
        await player.skip();
        await end(A, Stopped);

        expect(play).toHaveBeenCalledOnce();
        expect(player.queue.current).toBe(B);
        expect(titles(player)).toEqual(queued);
        expect(player.loop).toBe(loop);
    });

    it("jumps to the given position, and refuses one that does not exist", async () => {
        const { player, A, end } = setupPlayer();
        player.queue.tracks = ["B", "C", "D"].map((id) => track(id));

        await expect(player.skip({ to: 4 })).rejects.toThrow(PlayerError);
        await expect(player.skip({ to: -1 })).rejects.toThrow(PlayerError);
        await player.skip({ to: 2 });
        await end(A, Stopped);

        expect(player.queue.current?.info.title).toBe("C");
        expect(titles(player)).toEqual(["D"]);
    });

    it("refuses an empty queue unless throwError is false", async () => {
        const { node, player } = setupPlayer();
        Object.assign(player.queue, { current: null, tracks: [] });
        player.playing = false;

        await expect(player.skip()).rejects.toThrow(PlayerError);
        await player.skip({ throwError: false });
        expect(node.stopPlayer).not.toHaveBeenCalled();
    });

    it("plays the next track right away when nothing is playing", async () => {
        const { node, player, B } = setupPlayer();
        Object.assign(player, { playing: false });
        player.queue.current = null;
        await player.skip();

        expect(node.stopPlayer).not.toHaveBeenCalled();
        expect(player.queue.current).toBe(B);
    });

    it("stops the track first when it is paused", async () => {
        const { node, player } = setupPlayer();
        const play = vi.spyOn(player, "play");
        Object.assign(player, { playing: false, paused: true });
        await player.skip();

        expect(node.stopPlayer).toHaveBeenCalledOnce();
        expect(play).not.toHaveBeenCalled();
    });

    it("ends the queue when the last track is skipped with the track loop", async () => {
        const { player, A, listen, end } = setupPlayer();
        const queueEnd = listen(EventNames.QueueEnd);
        player.queue.tracks = [];
        player.setLoop(LoopMode.Track);
        await player.skip({ throwError: false });
        await end(A, Stopped);

        expect(player.queue.current).toBeNull();
        expect(queueEnd).toHaveBeenCalledOnce();
    });

    it("repeats the next track when it ends with the track loop", async () => {
        const { player, A, B, end } = setupPlayer();
        player.setLoop(LoopMode.Track);
        await player.skip();
        await end(A, Stopped);
        await end(B, Finished);

        expect(player.queue.current).toBe(B);
    });

    it("keeps repeating the track when its request fails", async () => {
        const { node, player, A, end } = setupPlayer();
        player.setLoop(LoopMode.Track);
        vi.mocked(node.stopPlayer).mockRejectedValueOnce(new Error("node down"));
        await expect(player.skip()).rejects.toThrow("node down");
        await end(A, Finished);

        expect(player.queue.current).toBe(A);
        expect(titles(player)).toEqual(["B"]);
    });

    it("plays nothing when the player is destroyed meanwhile", async () => {
        const { node, player, A, end } = setupPlayer();
        const play = vi.spyOn(player, "play");
        vi.mocked(node.stopPlayer).mockImplementationOnce(async () => {
            await player.destroy();
            return null;
        });
        await player.skip();
        await end(A, Stopped);

        expect(play).not.toHaveBeenCalled();
    });

    it("advances once when two overlap with the track loop", async () => {
        const { player, A, B, end } = setupPlayer();
        player.setLoop(LoopMode.Track);
        await player.queue.add(track("C"));
        await Promise.all([player.skip(), player.skip()]);
        await end(A, Stopped);
        await end(A, Stopped);

        expect(player.queue.current).toBe(B);
        expect(titles(player)).toEqual(["C"]);
    });

    it("changes nothing while the node is disconnected", async () => {
        const { node, player, A } = setupPlayer();
        vi.mocked(node.stopPlayer).mockRestore();
        node.state = State.Idle;
        await player.skip();

        expect(player.queue.current).toBe(A);
        expect(titles(player)).toEqual(["B"]);
    });
});
