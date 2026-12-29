import { afterEach, describe, expect, it } from "vitest";
import { FilterType } from "../../src/types/Filters";
import { EventNames } from "../../src/types/Manager";
import { State } from "../../src/types/Node";
import { connect, next, titles, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (moveOptions: object = { move: true, recover: true }) => {
    context = await connect(2, { nodeOptions: { moveOptions } });
    const player = await context.createPlayer("g", ["A", "B"]);
    await until(() => player.playing);
    return player;
};

/** Take every node down, the one of the player last, so the player has nowhere to go. */
const outage = async (): Promise<void> => {
    for (const server of [...context.servers].reverse()) {
        server.drop({ refuse: true });
        await until(() => context.manager.nodeManager.get(server.id)?.state !== State.Connected);
    }
    for (const server of context.servers) server.starts.length = 0;
};

const starts = () => context.servers.flatMap((server) => server.starts.map((start) => `${server.id}:${start.encoded}`));

describe("moveOptions.recover", () => {
    it("continues a player on another node with its whole state", async () => {
        const player = await start();
        await player.setVolume(40);
        await player.filterManager.set(FilterType.Timescale, { speed: 1.2 });
        await player.seek(60_000);
        await player.setPaused(true);
        await outage();

        context.servers[1]!.accept();
        await until(() => starts().length);
        await until(() => context.servers[1]!.players.get("g")?.filters.timescale);

        expect(player.node.id).toBe("node-2");
        expect(context.servers[1]!.players.get("g")).toMatchObject({
            volume: 40,
            paused: true,
            filters: { timescale: { speed: 1.2 } },
            voice: { token: "token", endpoint: "endpoint", sessionId: "session" },
        });
        expect(context.servers[1]!.players.get("g")?.position).toBeCloseTo(60_000, -3);
        expect(titles(player)).toEqual(["B"]);
    });

    it("does not count the outage as playing time", async () => {
        const player = await start();
        await player.seek(60_000);
        await outage();
        await new Promise((resolve) => setTimeout(resolve, 300));

        context.servers[1]!.accept();
        await until(() => starts().length);

        expect(context.servers[1]!.players.get("g")!.position).toBeLessThan(60_250);
    });

    it("continues a player on its old node when that one is back first", async () => {
        await start();
        await outage();
        context.servers[0]!.accept();
        await until(() => starts().length);

        expect(starts()).toEqual(["node-1:enc-A"]);
    });

    it("starts the song once when both nodes come back together", async () => {
        const player = await start();
        await outage();
        const ready = context.servers.map((server) => next(context.manager, EventNames.NodeReady, (node) => node.id === server.id));
        for (const server of context.servers) server.accept();
        await Promise.all(ready);
        await until(() => starts().length);
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(starts()).toHaveLength(1);
        expect(starts()[0]).toBe(`${player.node.id}:enc-A`);
    });

    it("continues a player whose node gave up reconnecting", async () => {
        const player = await start();
        const lost = context.manager.nodeManager.get("node-1")!;
        lost.retryAmount = 0;
        await outage();
        await until(() => lost.state === State.Destroyed);
        context.servers[1]!.accept();
        await until(() => starts().length);

        expect(starts()).toEqual(["node-2:enc-A"]);
        expect(player.node.id).toBe("node-2");
    });

    it("does not bring back a track that was stopped during the outage", async () => {
        const player = await start();
        await outage();
        await player.stop({ destroy: false });
        const ready = next(context.manager, EventNames.NodeReady);
        context.servers[1]!.accept();
        await ready;
        await until(() => !player.queue.current);

        expect(starts()).toEqual([]);
        expect(titles(player)).toEqual(["B"]);
    });

    it("leaves the players alone by default", async () => {
        const player = await start({});
        await outage();
        const ready = next(context.manager, EventNames.NodeReady);
        context.servers[1]!.accept();
        await ready;
        await new Promise((resolve) => setTimeout(resolve, 30));

        expect(player.node.id).toBe("node-1");
        expect(starts()).toEqual([]);
    });
});
