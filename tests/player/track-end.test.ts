import { describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { PlayerEventType, TrackEndReason } from "../../src/types/Player";
import type { PlayerStructure } from "../../src/types/Structures";
import { createRealPlayer, setupPlayer, titles, track } from "../helpers";

/** What the /play of a bot does: add the track, and start it when nothing is playing. */
const userPlays = async (player: PlayerStructure, id: string): Promise<void> => {
    await player.queue.add(track(id));
    if (!player.playing) await player.play();
};

describe("the end of a track", () => {
    it("plays the next one and keeps the ended one in the history", async () => {
        const { player, A, listen, end } = setupPlayer();
        const ended = listen(EventNames.TrackEnd);
        await end();

        expect(player.queue.current?.info.title).toBe("B");
        expect(player.queue.history).toEqual([A]);
        expect(ended).toHaveBeenCalledExactlyOnceWith(player, A, expect.anything());
    });

    it("puts a repeated one first in the history again", async () => {
        const { player, A, B, end } = setupPlayer();
        await player.queue.add([A, track("C")]);
        await end(A);
        await end(B);
        await end(A);

        expect(titles(player.queue.history)).toEqual(["A", "B"]);
        expect(await player.queue.previous()).toBe(A);
    });

    it("ends the queue after the last one, before it waits for the storage", async () => {
        const { player, A, listen, end } = setupPlayer();
        player.queue.tracks = [];
        const queueEnd = listen(EventNames.QueueEnd);
        const { storage } = player.queue.utils;
        const set = storage.set.bind(storage);
        vi.spyOn(storage, "set").mockImplementation((key, value) => {
            expect(player.queue.current).toBeNull();
            expect(player.playing).toBe(false);
            return set(key, value);
        });
        await end();

        expect(storage.set).toHaveBeenCalled();
        expect(queueEnd).toHaveBeenCalledOnce();
        expect(player.queue.history).toEqual([A]);
    });

    it("changes nothing when the track was replaced", async () => {
        const { player, B, listen, end } = setupPlayer();
        const ended = listen(EventNames.TrackEnd);
        await player.play({ track: B });
        await end(undefined, TrackEndReason.Replaced);

        expect(player.queue.current).toBe(B);
        expect(player.queue.history).toEqual([]);
        expect(ended).toHaveBeenCalledOnce();
    });

    it("is ignored when the track is not the current one, or nothing is", async () => {
        const { player, A, listen, end } = setupPlayer();
        const events = [listen(EventNames.TrackEnd), listen(EventNames.QueueEnd)];
        await end(track("other"));
        expect(player.queue.current).toBe(A);

        player.queue.current = null;
        await end();
        expect(player.queue.current).toBeNull();
        for (const event of events) expect(event).not.toHaveBeenCalled();
    });

    it("survives the current track being cleared while the history is saved", async () => {
        const { player, listen, end } = setupPlayer();
        player.queue.tracks = [];
        const queueEnd = listen(EventNames.QueueEnd);
        const save = player.queue.utils.save.bind(player.queue.utils);
        vi.spyOn(player.queue.utils, "save").mockImplementationOnce(async () => {
            await save();
            player.queue.current = null;
        });
        await end();

        expect(queueEnd).toHaveBeenCalledOnce();
        expect(titles(player.queue.history)).toEqual(["A"]);
    });

    it("is handled once when two handlers run at the same time", async () => {
        const { player, end } = setupPlayer();
        player.queue.tracks = [];
        await Promise.all([end(), end()]);

        expect(player.queue.current).toBeNull();
        expect(titles(player.queue.history)).toEqual(["A"]);
    });
});

describe("the events of a player", () => {
    const setup = () => {
        const context = setupPlayer();
        context.player.queue.tracks = [];
        const queueEnd = context.listen(EventNames.QueueEnd);
        const nodeError = context.listen(EventNames.NodeError);
        const sendEnd = (guildId?: string) =>
            context.send(PlayerEventType.TrackEnd, { reason: TrackEndReason.Finished, track: context.A.toJSON() }, guildId);
        return { ...context, queueEnd, nodeError, sendEnd };
    };

    it("wait for each other, so an end that is reported twice ends the queue once", async () => {
        const { player, queueEnd, nodeError, sendEnd, duringSave } = setup();
        duringSave();
        await Promise.all([sendEnd(), sendEnd()]);

        expect(nodeError).not.toHaveBeenCalled();
        expect(queueEnd).toHaveBeenCalledOnce();
        expect(titles(player.queue.history)).toEqual(["A"]);
    });

    it("go on after one fails", async () => {
        const { player, A, queueEnd, nodeError, send, sendEnd } = setup();
        const error = new Error("storage down");
        vi.spyOn(player.queue.utils, "save").mockRejectedValueOnce(error);
        await Promise.all([send(PlayerEventType.TrackStart, { track: A.toJSON() }), sendEnd()]);

        expect(nodeError).toHaveBeenCalledExactlyOnceWith(expect.anything(), error);
        expect(queueEnd).toHaveBeenCalledOnce();
    });

    it("go on after one that is unknown, such as the ones of NodeLink", async () => {
        const { queueEnd, nodeError, send, sendEnd } = setup();
        await Promise.all([send("PlayerCreatedEvent"), sendEnd()]);

        expect(nodeError).not.toHaveBeenCalled();
        expect(queueEnd).toHaveBeenCalledOnce();
    });

    it("do not wait for the ones of another player", async () => {
        const { manager, player, A, queueEnd, sendEnd } = setup();
        createRealPlayer(manager, { guildId: "guild-2" }).queue.current = A;

        let release = (): void => {};
        const gate = new Promise<void>((resolve) => (release = resolve));
        const { storage } = player.queue.utils;
        const set = storage.set.bind(storage);
        vi.spyOn(storage, "set").mockImplementation(async (key, value) => {
            if (key === player.guildId) await gate;
            return set(key, value);
        });

        const first = sendEnd();
        await sendEnd("guild-2");
        expect(queueEnd.mock.calls.map(([{ guildId }]) => guildId)).toEqual(["guild-2"]);

        release();
        await first;
        expect(queueEnd.mock.calls.map(([{ guildId }]) => guildId)).toEqual(["guild-2", player.guildId]);
    });
});

describe("the autoplay", () => {
    /** The last track of a player, with a function that runs when its queue ends. */
    const setup = (autoplayFn: (player: PlayerStructure) => Promise<void>, autoPlay = true) => {
        const search = vi.fn(autoplayFn);
        const context = setupPlayer({ queueOptions: { autoPlay, autoplayFn: search } });
        context.player.queue.tracks = [];
        return { ...context, search, queueEnd: context.listen(EventNames.QueueEnd), play: vi.spyOn(context.player, "play") };
    };

    it.each([
        ["one track", ["R1"], "R1", []],
        ["two tracks, one after the other", ["R1", "R2"], "R1", ["R2"]],
        ["nothing, and ends the queue", [], undefined, []],
    ])("plays %s", async (_, found, current, queued) => {
        const { player, end, queueEnd } = setup(async ({ queue }) => {
            for (const id of found) await queue.add(track(id));
        });
        await end();

        expect(player.queue.current?.info.title).toBe(current);
        expect(titles(player)).toEqual(queued);
        expect(queueEnd).toHaveBeenCalledTimes(current ? 0 : 1);
    });

    it("ends the queue when it fails", async () => {
        const error = new Error("search failed");
        const { player, end, listen, queueEnd } = setup(() => Promise.reject(error));
        const reported = listen(EventNames.PlayerError);
        await end();

        expect(reported).toHaveBeenCalledExactlyOnceWith(player, error);
        expect(queueEnd).toHaveBeenCalledOnce();
    });

    it("does not run when it is off", async () => {
        const { end, search, queueEnd } = setup(async () => {}, false);
        await end();

        expect(search).not.toHaveBeenCalled();
        expect(queueEnd).toHaveBeenCalledOnce();
    });

    it("does not play over a function that plays on its own", async () => {
        const { player, end, play } = setup(async (player) => {
            await player.queue.add([track("R1"), track("R2")]);
            await player.play();
        });
        await end();

        expect(play).toHaveBeenCalledOnce();
        expect(player.queue.current?.info.title).toBe("R1");
        expect(titles(player)).toEqual(["R2"]);
    });

    it("keeps the song of a /play made during the search", async () => {
        const { player, end, queueEnd } = setup(async (player) => {
            await userPlays(player, "T");
            await player.queue.add(track("R"));
        });
        await end();

        expect(player.queue.current?.info.title).toBe("T");
        expect(titles(player)).toEqual(["R"]);
        expect(queueEnd).not.toHaveBeenCalled();
    });

    it("plays nothing after a stop() during the search", async () => {
        const { player, end, play, queueEnd } = setup(async (player) => {
            await player.stop({ destroy: false });
            await player.queue.add(track("R"));
        });
        await end();

        expect(play).not.toHaveBeenCalled();
        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["R"]);
        expect(queueEnd).not.toHaveBeenCalled();
        expect(await player.data.get("internal_stopPlaying")).toBeUndefined();
    });

    it("sends nothing to the node after a destroy() during the search", async () => {
        const { node, end, queueEnd } = setup(async (player) => {
            await player.destroy();
            vi.mocked(node.updatePlayer).mockClear();
            await player.queue.add(track("R"));
        });
        await end();

        expect(node.updatePlayer).not.toHaveBeenCalled();
        expect(queueEnd).not.toHaveBeenCalled();
    });
});

describe("a command while the end of a track is saved", () => {
    it("a /play keeps the new song, and the queue does not end", async () => {
        const { player, listen, end, duringSave } = setupPlayer();
        player.queue.tracks = [];
        const queueEnd = listen(EventNames.QueueEnd);
        const command = duringSave(() => userPlays(player, "T"));
        await end();
        await command();

        expect(player.queue.current?.info.title).toBe("T");
        expect(queueEnd).not.toHaveBeenCalled();
    });

    it("a stop() keeps the next track from playing", async () => {
        const { player, listen, end, duringSave } = setupPlayer();
        const queueEnd = listen(EventNames.QueueEnd);
        const play = vi.spyOn(player, "play");
        const command = duringSave(() => player.stop({ destroy: false }));
        await end();
        await command();

        expect(play).not.toHaveBeenCalled();
        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["B"]);
        expect(queueEnd).not.toHaveBeenCalled();
        expect(await player.data.get("internal_stopPlaying")).toBeUndefined();
    });
});
