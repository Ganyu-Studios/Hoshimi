import { afterEach, describe, expect, it, vi } from "vitest";
import { Hoshimi } from "../../src/classes/Hoshimi";
import { EventNames } from "../../src/types/Manager";
import type { SessionStore } from "../../src/types/Node";
import { connect, next, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;
let restarted: Hoshimi | null = null;

afterEach(async () => {
    restarted?.nodeManager.destroyAll();
    restarted = null;
    await context.close();
});

const start = async (store: SessionStore, resumable = true) => {
    const nodeOptions = { sessionOptions: { resumable, store } };
    context = await connect(1, { nodeOptions });
    return nodeOptions;
};

/** A second manager, as after a restart of the bot. */
const restart = (nodeOptions: object): Hoshimi => {
    restarted = new Hoshimi({ sendPayload: () => {}, nodes: [context.server.options], nodeOptions });
    return restarted;
};

describe("sessionOptions.store", () => {
    it("resumes the session after the bot restarts", async () => {
        const nodeOptions = await start(new Map());
        await context.createPlayer("g", ["A"]);
        const session = context.manager.nodeManager.get("node-1")!.sessionId;

        const manager = restart(nodeOptions);
        const resumed = next(manager, EventNames.NodeResumed);
        manager.init({ id: "1" });
        const [node, players] = await resumed;

        expect(node.sessionId).toBe(session);
        expect(players.map((player) => player.guildId)).toEqual(["g"]);
        expect(players[0]?.track?.encoded).toBe("enc-A");
    });

    it("resumes the session after the connection drops", async () => {
        await start(new Map());
        const resumed = next(context.manager, EventNames.NodeResumed);
        context.server.drop({ keepSession: true });
        await resumed;
    });

    it("replaces a session the node has forgotten", async () => {
        const store = new Map([["node-1", "old"]]);
        await start(store);

        expect(store.get("node-1")).toBe("node-1-session-1");
        expect(context.manager.nodeManager.get("node-1")!.session.resuming).toBe(true);
    });

    it("connects with a new session when the store fails, and reports it", async () => {
        const error = new Error("store down");
        await start({ get: () => Promise.reject(error), set: () => Promise.reject(error) });

        expect(context.errors).toEqual([error, error]);
        expect(context.manager.nodeManager.get("node-1")!.sessionId).toBe("node-1-session-1");
    });

    it.each(["disconnect", "destroy"] as const)("does not connect when %s() is called while the store is read", async (method) => {
        await start(new Map());
        let answer = (_: string): void => {};
        const manager = restart({
            sessionOptions: { resumable: true, store: { get: () => new Promise<string>((resolve) => (answer = resolve)), set: () => {} } },
        });
        manager.init({ id: "1" });
        const node = manager.nodeManager.get("node-1")!;
        await until(() => node.ws === null);
        node[method]();
        answer("late");
        await new Promise(setImmediate);

        expect(node.ws).toBeNull();
    });

    it("is not used unless the session is resumable", async () => {
        const store = { get: vi.fn(), set: vi.fn() };
        await start(store, false);

        expect(store.get).not.toHaveBeenCalled();
        expect(store.set).not.toHaveBeenCalled();
    });
});
