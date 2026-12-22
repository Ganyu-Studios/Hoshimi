import { Hoshimi } from "../../src/classes/Hoshimi";
import { EventNames, type HoshimiEvents, type HoshimiOptions } from "../../src/types/Manager";
import { type PlayerStructure, Structures, type TrackStructure } from "../../src/types/Structures";
import { createMockTrackData } from "../helpers";
import { startMockLavalink } from "./server";

export const track = (id: string): TrackStructure =>
    Structures.Track(createMockTrackData({ encoded: `enc-${id}`, info: { identifier: id, title: id } }), {});

export const titles = (player: PlayerStructure): string[] => player.queue.tracks.map((t) => t.info.title);

/** Wait until a condition holds, checking after each turn of the event loop. */
export async function until(condition: () => unknown, timeout = 5_000): Promise<void> {
    const deadline = Date.now() + timeout;
    while (!condition()) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${condition}`);
        await new Promise(setImmediate);
    }
}

/** Resolves with the arguments of the next event that passes the filter. */
export function next<K extends keyof HoshimiEvents>(
    manager: Hoshimi,
    event: K,
    filter: (...args: HoshimiEvents[K]) => boolean = () => true,
): Promise<HoshimiEvents[K]> {
    return new Promise((resolve) => {
        const listener = (...args: HoshimiEvents[K]): void => {
            if (!filter(...args)) return;
            manager.off(event, listener as never);
            resolve(args);
        };
        manager.on(event, listener as never);
    });
}

/** A manager connected to real sockets of in-process servers. Call `close` when the test ends. */
export async function connect(amount = 1, options: Partial<HoshimiOptions> = {}, info: Record<string, unknown> = {}) {
    const servers = await Promise.all(Array.from({ length: amount }, (_, index) => startMockLavalink(`node-${index + 1}`)));
    for (const server of servers) Object.assign(server.info, info);

    const errors: unknown[] = [];
    const manager = new Hoshimi({ sendPayload: () => {}, nodes: servers.map((server) => server.options), ...options });
    manager.on(EventNames.NodeError, (_, error) => errors.push(error));

    let ready = 0;
    const count = (): void => void ready++;
    manager.on(EventNames.NodeReady, count);
    manager.init({ id: "1", username: "test" });
    await until(() => ready === amount);
    manager.off(EventNames.NodeReady, count);

    const createPlayer = async (guildId: string, queued: string[] = []): Promise<PlayerStructure> => {
        const player = manager.createPlayer({ guildId, voiceId: "voice-1", node: "node-1" });
        await player.connect();
        player.voice.patch({ endpoint: "endpoint", sessionId: "session", token: "token", channelId: "voice-1" });
        if (queued.length) {
            await player.queue.add(queued.map(track));
            await player.play();
        }
        return player;
    };

    /** Create many players, 50 at a time: the system refuses connections when too many wait at once. */
    const createPlayers = async (guildIds: string[], queued: string[]): Promise<void> => {
        for (let index = 0; index < guildIds.length; index += 50)
            await Promise.all(guildIds.slice(index, index + 50).map((guildId) => createPlayer(guildId, queued)));
    };

    const close = async (): Promise<void> => {
        manager.nodeManager.destroyAll();
        await Promise.all(servers.map((server) => server.stop()));
    };

    return { manager, servers, server: servers[0]!, errors, createPlayer, createPlayers, close };
}
