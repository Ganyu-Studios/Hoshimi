import { afterEach, describe, expect, it } from "vitest";
import { connect, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (retry: object = { maxAmount: 2, delay: 1 }, restTimeout = 10_000) => {
    context = await connect(1, { restOptions: { retry, restTimeout } });
    context.server.requests.length = 0;
    return context.manager.nodeManager.get("node-1")!;
};

/** Fail the first requests with a status, then answer normally. */
const failFirst = (amount: number, status: number): void => {
    let left = amount;
    context.server.intercept = () => (left-- > 0 ? status : undefined);
};

const sent = () => context.server.requests.length;

describe("restOptions.retry", () => {
    it.each([429, 502, 503, 504])("repeats a read that failed with %i", async (status) => {
        const node = await start();
        failFirst(2, status);

        await expect(node.getPlayers()).resolves.toEqual([]);
        expect(sent()).toBe(3);
    });

    it("repeats a read that timed out", async () => {
        const node = await start(undefined, 50);
        let slow = true;
        context.server.intercept = async () => {
            if (slow) {
                slow = false;
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            return undefined;
        };

        await expect(node.getPlayers()).resolves.toEqual([]);
        expect(sent()).toBe(2);
    });

    it("gives up at the limit with the last error", async () => {
        const node = await start();
        failFirst(10, 503);

        await expect(node.getPlayers()).rejects.toMatchObject({ status: 503 });
        expect(sent()).toBe(3);
    });

    it("repeats the deletion of a player", async () => {
        const node = await start();
        failFirst(1, 503);
        await node.destroyPlayer("g");

        expect(sent()).toBe(2);
    });

    it("never repeats a player update, which could start a song twice", async () => {
        const node = await start();
        failFirst(1, 503);

        await expect(node.updatePlayer({ guildId: "g", playerOptions: { paused: true } })).rejects.toMatchObject({ status: 503 });
        expect(sent()).toBe(1);
    });

    it.each([400, 401, 404, 500])("does not repeat a read that failed with %i", async (status) => {
        const node = await start();
        failFirst(1, status);

        await expect(node.getPlayers()).rejects.toMatchObject({ status });
        expect(sent()).toBe(1);
    });

    it("stops when the node is destroyed in between", async () => {
        const node = await start({ maxAmount: 5, delay: 100 });
        failFirst(10, 503);
        const players = node.getPlayers();
        await until(() => sent() === 1);
        node.destroy();

        await expect(players).rejects.toMatchObject({ status: 503 });
        expect(sent()).toBe(1);
    });

    it("does not repeat anything by default", async () => {
        const node = await start({});
        failFirst(1, 503);

        await expect(node.getPlayers()).rejects.toMatchObject({ status: 503 });
        expect(sent()).toBe(1);
    });
});
