import { afterEach, describe, expect, it } from "vitest";
import { State } from "../../src/types/Node";
import { connect, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (breaker: object = { maxAmount: 2, delay: 30 }, amount = 2) => {
    context = await connect(amount, { nodeOptions: { breaker } });
    return context.manager.nodeManager.get("node-1")!;
};

const best = () => context.manager.nodeManager.getLeastUsed(() => 0).id;

/** Prefers node-1, unless it is avoided. */
const preferred = () => context.manager.nodeManager.getLeastUsed((node) => (node.id === "node-1" ? 0 : 1)).id;

const failing = (status: number | undefined): void => {
    context.server.intercept = () => status;
};

const request = () =>
    context.manager.nodeManager
        .get("node-1")!
        .getPlayers()
        .catch(() => null);

describe("nodeOptions.breaker", () => {
    it("avoids a node after too many failures in a row", async () => {
        const node = await start();
        failing(500);
        await request();
        expect(preferred()).toBe("node-1");

        await request();
        expect(node.breaker.isOpen).toBe(true);
        expect(preferred()).toBe("node-2");
    });

    it("uses the node again once a test request succeeds", async () => {
        const node = await start();
        failing(500);
        await request();
        await request();
        failing(undefined);
        await until(() => !node.breaker.isOpen);

        expect(preferred()).toBe("node-1");
    });

    it("keeps avoiding the node while the test request fails", async () => {
        const node = await start();
        failing(500);
        await request();
        await request();
        const { length } = context.server.requests;
        await until(() => context.server.requests.length >= length + 2);

        expect(node.breaker.isOpen).toBe(true);
    });

    it("counts only failures in a row, and not the errors of the caller", async () => {
        const node = await start();
        for (const status of [500, undefined, 500, 404, 404]) {
            failing(status);
            await request();
        }

        expect(node.breaker.isOpen).toBe(false);
    });

    it("counts lost connections", async () => {
        const node = await start({ maxAmount: 2, delay: 10_000 });
        context.server.drop({ refuse: true });
        await until(() => node.breaker.isOpen);
        context.server.accept();
        await until(() => node.state === State.Connected);

        expect(preferred()).toBe("node-2");
    });

    it("still uses the node when there is no other", async () => {
        const node = await start(undefined, 1);
        failing(500);
        await request();
        await request();

        expect(node.breaker.isOpen).toBe(true);
        expect(best()).toBe("node-1");
    });

    it("stops testing a destroyed node", async () => {
        const node = await start();
        failing(500);
        await request();
        await request();
        node.destroy();
        const { length } = context.server.requests;
        await new Promise((resolve) => setTimeout(resolve, 60));

        expect(context.server.requests).toHaveLength(length);
        expect(node.breaker.isOpen).toBe(false);
    });

    it("does nothing by default", async () => {
        const node = await start({});
        failing(500);
        for (let index = 0; index < 10; index++) await request();

        expect(node.breaker.isOpen).toBe(false);
    });
});
