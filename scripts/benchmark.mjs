/**
 * Compares builds of Hoshimi against a small local Lavalink server: the memory of a player, the time to
 * handle a message, and the time until every player plays again after its node was lost.
 *
 * node scripts/benchmark.mjs before=../old/dist/index.mjs after=dist/index.mjs
 */
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";

const Rounds = 3;
const MemoryPlayers = 2_000;
const Messages = 50_000;
const RecoveryPlayers = 200;
const RecoveryLimit = 20_000;
/** How long the server takes to answer during the recovery, as a node on another machine would. */
const Latency = 10;

/** A server that knows just enough of Lavalink for this script. */
async function startServer(OpCodes) {
    const sockets = new WebSocketServer({ noServer: true });
    const state = { socket: null, sessions: 0, latency: 0, playing: new Set() };

    const http = createServer(async (request, response) => {
        let text = "";
        for await (const chunk of request) text += chunk;

        if (state.latency) await new Promise((done) => setTimeout(done, state.latency));

        const { pathname } = new URL(request.url, "http://localhost");
        const guildId = pathname.match(/\/players\/(\w+)/)?.[1];
        const body = text ? JSON.parse(text) : {};
        if (guildId && body.track?.encoded) state.playing.add(guildId);
        if (guildId && request.method === "DELETE") state.playing.delete(guildId);

        const info = { sourceManagers: ["youtube"], filters: [], plugins: [] };
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(pathname === "/v4/info" ? info : {}));
    });

    http.on("upgrade", (request, socket, head) =>
        sockets.handleUpgrade(request, socket, head, (ws) => {
            state.socket = ws;
            ws.send(JSON.stringify({ op: OpCodes.Ready, resumed: false, sessionId: `session${++state.sessions}` }));
        }),
    );
    http.listen(0, "127.0.0.1");
    await once(http, "listening");

    return { state, port: http.address().port };
}

const track = (id) => ({
    encoded: `track-${id}`,
    info: {
        identifier: id,
        title: id,
        author: "Artist",
        length: 180_000,
        isStream: false,
        isSeekable: true,
        position: 0,
        sourceName: "youtube",
    },
    pluginInfo: {},
    userData: {},
});

async function measure(path) {
    const { EventNames, Hoshimi, OpCodes, Structures } = await import(pathToFileURL(resolve(path)).href);
    const { state, port } = await startServer(OpCodes);
    const manager = new Hoshimi({
        sendPayload: () => {},
        nodes: [{ id: "node", host: "127.0.0.1", port, password: "password", retryAmount: 100, retryDelay: 100 }],
        nodeOptions: { sessionOptions: { byLibrary: true } },
    });
    manager.on(EventNames.NodeError, () => {});
    manager.init({ id: "1", username: "benchmark" });
    await once(manager, EventNames.NodeReady);

    const createPlayer = async (guildId) => {
        const player = manager.createPlayer({ guildId, voiceId: "voice" });
        await player.connect();
        await manager.updateVoiceState({
            t: "VOICE_STATE_UPDATE",
            d: { guild_id: guildId, user_id: "1", channel_id: "voice", session_id: "session" },
        });
        await manager.updateVoiceState({ t: "VOICE_SERVER_UPDATE", d: { guild_id: guildId, token: "token", endpoint: "endpoint" } });
        await player.queue.add(Array.from({ length: 10 }, (_, index) => Structures.Track(track(`${guildId}-${index}`), {})));
        return player;
    };

    gc();
    const heap = process.memoryUsage().heapUsed;
    for (let index = 0; index < MemoryPlayers; index++) await createPlayer(`${index}`);
    await new Promise((done) => setTimeout(done, 100));
    gc();
    const memory = (process.memoryUsage().heapUsed - heap) / MemoryPlayers / 1024;

    let handled = 0;
    const update = JSON.stringify({ op: OpCodes.PlayerUpdate, guildId: "0", state: { position: 1, connected: true, time: 1, ping: 1 } });
    const received = new Promise((done) => manager.on(EventNames.PlayerUpdate, () => ++handled === Messages && done()));
    const startedAt = performance.now();
    for (let index = 0; index < Messages; index++) state.socket.send(update);
    await received;
    const message = ((performance.now() - startedAt) * 1_000) / Messages;

    for (const player of [...manager.players.values()].slice(RecoveryPlayers)) manager.deletePlayer(player.guildId);
    for (const player of manager.players.values()) await player.play();
    state.playing.clear();

    state.latency = Latency;
    const lostAt = performance.now();
    state.socket.terminate();
    while (state.playing.size < RecoveryPlayers && performance.now() - lostAt < RecoveryLimit)
        await new Promise((done) => setTimeout(done, 1));

    return { memory, message, recovery: performance.now() - lostAt, recovered: state.playing.size };
}

const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

if (process.argv[2] === "--measure") {
    console.log(JSON.stringify(await measure(process.argv[3])));
    process.exit();
}

const builds = process.argv.slice(2).map((argument) => argument.split("="));
if (!builds.length) throw new Error("Pass at least one build: node scripts/benchmark.mjs name=path/to/index.mjs");

const results = new Map(builds.map(([name]) => [name, []]));
for (let round = 0; round < Rounds; round++) {
    // Taking turns spreads a slow moment of the computer over every build.
    for (const [name, path] of round % 2 ? builds.toReversed() : builds) {
        const { stdout, stderr, status } = spawnSync(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), "--measure", path]);
        if (status) throw new Error(`${name} failed: ${stderr}`);
        results.get(name).push(JSON.parse(stdout));
    }
}

console.table(
    Object.fromEntries(
        [...results].map(([name, runs]) => [
            name,
            {
                "memory per player (KiB)": median(runs.map((run) => run.memory)).toFixed(2),
                "time per message (µs)": median(runs.map((run) => run.message)).toFixed(2),
                [`recovery of ${RecoveryPlayers} players (ms)`]: median(runs.map((run) => run.recovery)).toFixed(0),
                "players recovered": Math.min(...runs.map((run) => run.recovered)),
            },
        ]),
    ),
);
