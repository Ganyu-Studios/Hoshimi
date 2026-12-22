import { once } from "node:events";
import { createServer } from "node:net";
import { expect, it } from "vitest";
import { Hoshimi } from "../../src/classes/Hoshimi";

it.each(["destroy", "disconnect"] as const)("%s does not raise an error while the node is still connecting", async (method) => {
    // Accepts the connection and never answers the handshake, so the socket stays connecting.
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");

    const { port } = server.address() as { port: number };
    const manager = new Hoshimi({ sendPayload: () => {}, nodes: [{ id: "n", host: "127.0.0.1", port, password: "pass" }] });
    manager.init({ id: "1", username: "test" });

    const uncaught: unknown[] = [];
    const listeners = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    process.once("uncaughtException", (error) => uncaught.push(error));

    manager.nodeManager.get("n")![method]();
    await new Promise(setImmediate);

    process.removeAllListeners("uncaughtException");
    for (const listener of listeners) process.on("uncaughtException", listener);
    server.close();

    expect(uncaught).toEqual([]);
});
