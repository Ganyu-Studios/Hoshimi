import { afterEach, describe, expect, it } from "vitest";
import { type HoshimiMetric, MetricTypes } from "../../src/types/Manager";
import { OpCodes } from "../../src/types/Node";
import { PlayerEventType } from "../../src/types/Player";
import { connect, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (onMetric?: (metric: HoshimiMetric) => void) => {
    const metrics: HoshimiMetric[] = [];
    context = await connect(1, { onMetric: onMetric ?? ((metric) => void metrics.push(metric)) });
    metrics.length = 0;
    return { metrics, node: context.manager.nodeManager.get("node-1")! };
};

const duration = expect.any(Number);

describe("onMetric", () => {
    it("reports each request without the ids in its route", async () => {
        const { metrics, node } = await start();
        await node.updatePlayer({ guildId: "123", playerOptions: { paused: true } });
        await node.getPlayers();

        expect(metrics).toEqual([
            {
                type: MetricTypes.Request,
                node: "node-1",
                method: "PATCH",
                route: "/sessions/:sessionId/players/:guildId",
                status: 200,
                duration,
            },
            { type: MetricTypes.Request, node: "node-1", method: "GET", route: "/sessions/:sessionId/players", status: 200, duration },
        ]);
    });

    it("reports the status of a failed request", async () => {
        const { metrics, node } = await start();
        context.server.intercept = () => 503;
        await expect(node.getPlayers()).rejects.toThrow();

        expect(metrics).toMatchObject([{ type: MetricTypes.Request, status: 503 }]);
    });

    it("reports a request without an answer with no status", async () => {
        const { metrics, node } = await start();
        await context.server.stop();
        await expect(node.getPlayers()).rejects.toThrow();

        expect(metrics.filter(({ type }) => type === MetricTypes.Request)).toMatchObject([{ status: null }]);
    });

    it("reports each message of a node once it is handled", async () => {
        const { metrics } = await start();
        const player = await context.createPlayer("g", ["A"]);
        await until(() => player.playing);
        await until(() => metrics.some(({ type }) => type === MetricTypes.Message));

        expect(metrics.filter(({ type }) => type === MetricTypes.Message)).toEqual([
            { type: MetricTypes.Message, node: "node-1", op: OpCodes.Event, event: PlayerEventType.TrackStart, duration },
        ]);
    });

    it("goes on when the callback throws", async () => {
        const { node } = await start(() => {
            throw new Error("metrics");
        });

        await expect(node.getPlayers()).resolves.toEqual([]);
        expect(context.errors).toEqual([]);
    });
});
