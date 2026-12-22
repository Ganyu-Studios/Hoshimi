import { afterEach, describe, expect, it } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { LoopMode, type PlayerSnapshot } from "../../src/types/Player";
import { connect, next, titles, until } from "../mock/harness";

const contexts: Awaited<ReturnType<typeof connect>>[] = [];

afterEach(() => Promise.all(contexts.splice(0).map((context) => context.close())));

const start = async (): Promise<Awaited<ReturnType<typeof connect>>> => {
    const context = await connect();
    contexts.push(context);
    return context;
};

/** A snapshot of a busy player, as it comes back from a file or a database. */
const save = async (paused = false): Promise<PlayerSnapshot> => {
    const { createPlayer } = await start();
    const player = await createPlayer("g", ["A", "B", "C"]);
    await until(() => player.playing);
    player.queue.history.push(player.queue.current!);
    player.setLoop(LoopMode.Queue);
    await player.setVolume(40);
    await player.filterManager.setEQBand({ band: 1, gain: 0.2 });
    await player.filterManager.setTimescale({ speed: 1.2 });
    await player.seek(30_000);
    if (paused) await player.setPaused(true);

    return JSON.parse(JSON.stringify(player.snapshot()));
};

describe("player snapshots", () => {
    it("rebuilds the player on another bot process", async () => {
        const snapshot = await save();
        const { manager, server } = await start();
        const player = await manager.playerManager.restore(snapshot);

        expect(player.queue.current?.info.title).toBe("A");
        expect(titles(player)).toEqual(["B", "C"]);
        expect(player.queue.history).toHaveLength(1);
        expect(player).toMatchObject({ loop: LoopMode.Queue, volume: 40, voiceId: snapshot.voiceId });
        expect(player.filterManager.bands[1]).toEqual({ band: 1, gain: 0.2 });

        const remote = server.players.get("g");
        expect(remote).toMatchObject({ volume: 40, paused: false, filters: { timescale: { speed: 1.2 } } });
        expect(remote?.track?.encoded).toBe("enc-A");
        expect(remote?.position).toBeGreaterThanOrEqual(30_000);
    });

    it("keeps a paused player paused", async () => {
        const snapshot = await save(true);
        const { manager, server } = await start();
        const started = next(manager, EventNames.TrackStart);
        const player = await manager.playerManager.restore(snapshot);
        await started;

        expect(server.players.get("g")?.paused).toBe(true);
        expect([player.isPaused(), player.isPlaying()]).toEqual([true, false]);
    });

    it("restores a player with nothing playing", async () => {
        const snapshot = await save();
        const { manager, server } = await start();
        await manager.playerManager.restore({ ...snapshot, queue: { ...snapshot.queue, current: null } });

        expect(titles(manager.playerManager.get("g")!)).toEqual(["B", "C"]);
        expect(server.starts).toEqual([]);
    });

    it("is not changed by the player afterwards", async () => {
        const { createPlayer } = await start();
        const player = await createPlayer("g", ["A", "B"]);
        await player.filterManager.setTimescale({ speed: 1.2 });
        const snapshot = player.snapshot();
        await player.queue.clear();
        await player.filterManager.setTimescale({ speed: 2 });

        expect(snapshot.queue.tracks).toHaveLength(1);
        expect(snapshot.filters.timescale?.speed).toBe(1.2);
    });

    it("refuses a format it does not know", async () => {
        const snapshot = await save();
        const { manager } = await start();

        await expect(manager.playerManager.restore({ ...snapshot, version: 2 as never })).rejects.toThrow("version");
        expect(manager.players.size).toBe(0);
    });

    it("refuses to replace a player that exists", async () => {
        const { manager, createPlayer } = await start();
        const player = await createPlayer("g", ["A"]);

        await expect(manager.playerManager.restore(player.snapshot())).rejects.toThrow("already");
        expect(manager.playerManager.get("g")).toBe(player);
    });

    it("leaves no half restored player when the node refuses it", async () => {
        const snapshot = await save();
        const { manager, server } = await start();
        server.intercept = ({ method }) => (method === "PATCH" ? 500 : undefined);

        await expect(manager.playerManager.restore(snapshot)).rejects.toMatchObject({ status: 500 });
        expect(manager.players.size).toBe(0);
    });
});
