import { afterEach, describe, expect, it } from "vitest";
import { EventNames } from "../../src/types/Manager";
import type { PlayerStructure } from "../../src/types/Structures";
import { connect, next, track, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (options = {}): Promise<PlayerStructure> => {
    context = await connect(1, options);
    const player = await context.createPlayer("g", ["A", "B"]);
    await until(() => player.playing);
    return player;
};

const remote = () => context.server.players.get("g");
const started = () => next(context.manager, EventNames.TrackStart);

describe("a track that starts paused", () => {
    it("leaves the player paused", async () => {
        const player = await start();
        const event = started();
        await player.play({ track: track("C"), paused: true });
        await event;

        expect(remote()?.paused).toBe(true);
        expect([player.isPaused(), player.isPlaying()]).toEqual([true, false]);
    });

    it("leaves the player paused when the node resumes it", async () => {
        const player = await start({ nodeOptions: { sessionOptions: { byLibrary: true } } });
        await player.setPaused(true);
        const event = started();
        context.server.drop();
        await event;

        expect(remote()?.paused).toBe(true);
        expect([player.isPaused(), player.isPlaying()]).toEqual([true, false]);
    });

    it("stays paused when the node ignores the new track", async () => {
        const player = await start();
        await player.setPaused(true);
        await player.play({ track: track("C"), noReplace: true });

        expect(remote()?.track?.encoded).toBe("enc-A");
        expect([player.isPaused(), player.isPlaying()]).toEqual([true, false]);
    });

    it("resumes a player that was paused with nothing playing", async () => {
        context = await connect();
        const player = await context.createPlayer("g", []);
        await player.setPaused(true);
        const event = started();
        await player.play({ track: track("C"), noReplace: true });
        await event;

        expect(remote()?.paused).toBe(false);
        expect([player.isPaused(), player.isPlaying()]).toEqual([false, true]);
    });

    it("resumes a paused player that gets another track", async () => {
        const player = await start();
        await player.setPaused(true);
        const event = started();
        await player.play({ track: track("C") });
        await event;

        expect([player.isPaused(), player.isPlaying()]).toEqual([false, true]);
    });
});
