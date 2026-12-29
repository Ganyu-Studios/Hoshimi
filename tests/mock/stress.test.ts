import { expect, it } from "vitest";
import { State } from "../../src/types/Node";
import { PlayerEventType, TrackEndReason } from "../../src/types/Player";
import type { PlayerStructure } from "../../src/types/Structures";
import { connect, titles, track, until } from "./harness";

/** Set `STRESS_SEED` to run a failed order again, and `STRESS_STEPS` for a longer run. */
const Seed = Number(process.env.STRESS_SEED ?? Math.floor(Math.random() * 2 ** 31));
const Steps = Number(process.env.STRESS_STEPS ?? 1_500);
const Guilds = 25;

function createRandom(seed: number) {
    let state = seed;
    return (max: number): number => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) % max;
    };
}

it(`survives commands, track events and node drops in a random order (STRESS_SEED=${Seed})`, async () => {
    console.log(`STRESS_SEED=${Seed}`);
    const random = createRandom(Seed);
    const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    const timersBefore = timers();

    const { manager, servers, errors, createPlayer, close } = await connect(3, {
        nodeOptions: { moveOptions: { move: true, recover: true }, sessionOptions: { byLibrary: true } } as never,
    });
    const listenersBefore = manager.eventNames().map((name) => [name, manager.listenerCount(name as never)]);
    const pending = new Set<Promise<unknown>>();
    const rejected: unknown[] = [];
    const added = new Map<PlayerStructure, string[]>();

    const ended = new Set<string | undefined>();
    const starting = new Set<PlayerStructure>();
    let songs = 0;

    const run = (work: Promise<unknown>): void => {
        const settled = work.catch((error) => rejected.push(error)).finally(() => pending.delete(settled));
        pending.add(settled);
    };

    /** One at a time per player: a second play() replaces the song of the first, which is no lost song. */
    const advance = (player: PlayerStructure, command: () => Promise<unknown>): void => {
        if (starting.has(player)) return;
        starting.add(player);
        run(command().finally(() => starting.delete(player)));
    };

    const add = async (player: PlayerStructure): Promise<void> => {
        const title = `S${songs++}`;
        added.get(player)?.push(title);
        await player.queue.add(track(title));
    };

    const create = async (guildId: string): Promise<void> => {
        const player = await createPlayer(guildId);
        added.set(player, []);

        for (let index = 0; index < 3; index++) await add(player);
    };

    for (let index = 0; index < Guilds; index++) await create(`g${index}`);

    for (let step = 0; step < Steps; step++) {
        const guildId = `g${random(Guilds)}`;
        const player = manager.playerManager.get(guildId);
        const server = servers.find((candidate) => candidate.players.get(guildId)?.track);
        const action = random(100);

        // Skipped or stopped by the user, even if the node never got to start it.
        if (action >= 45 && action < 60) ended.add(player?.queue.current?.info.title);

        if (action < 2) {
            const target = servers[random(servers.length)]!;
            // Requests can fail before the client sees the socket close.
            target.drop({ refuse: true, lag: step % 2 ? 8 : 0 });
            setTimeout(() => target.accept(), random(30));
        } else if (!player) {
            run(create(guildId));
        } else if (action < 25) run(add(player));
        else if (action < 45) {
            if (player.isIdle() && !player.queue.current && player.queue.size) advance(player, () => player.play());
        } else if (action < 55) advance(player, () => player.skip({ throwError: false }));
        else if (action < 60) run(player.stop({ destroy: false }));
        else if (action < 70) run(player.move(`node-${1 + random(servers.length)}`));
        else if (action < 73) run(player.destroy());
        else if (action < 78) run(player.setPaused());
        else if (action < 92) server?.end(guildId);
        else if (action < 96) server?.end(guildId, TrackEndReason.LoadFailed);
        else server?.event(guildId, PlayerEventType.TrackStuck, { track: server.players.get(guildId)?.track, thresholdMs: 1 });

        if (random(4) === 0) await new Promise((resolve) => setTimeout(resolve, random(3)));
    }

    for (const server of servers) server.accept();
    await until(() => servers.every((server) => manager.nodeManager.get(server.id)?.state === State.Connected));
    await until(() => !pending.size);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const alive = [...manager.players.values()];
    const wrong: string[] = [];

    for (const server of servers) {
        for (const guildId of server.players.keys())
            if (manager.playerManager.get(guildId)?.node.id !== server.id) wrong.push(`ghost ${guildId} on ${server.id}`);
    }

    const started = new Set(servers.flatMap((server) => server.starts.map((start) => start.encoded)));

    for (const player of alive) {
        // A stop that found nothing playing on the node leaves the ended track in place until the next play.
        if (await player.data.get("internal_stopPlaying")) player.queue.current = null;
        const remote = servers.find((server) => server.id === player.node.id)!.players.get(player.guildId)?.track?.encoded ?? null;
        const local = player.queue.current?.encoded ?? null;
        if (remote !== local) wrong.push(`${player.guildId} holds ${local} but ${player.node.id} plays ${remote}`);

        const queued = new Set(titles(player));
        for (const title of added.get(player)!)
            if (!queued.has(title) && !ended.has(title) && !started.has(`enc-${title}`)) wrong.push(`lost ${title} of ${player.guildId}`);
    }

    expect(wrong).toEqual([]);
    expect(servers.flatMap((server) => server.duplicates)).toEqual([]);
    expect(
        rejected.filter(
            (error) =>
                !/fetch failed|not connected|info not available|connection data is incomplete|without providing one|404/.test(
                    String(error),
                ),
        ),
    ).toEqual([]);
    expect(errors.filter((error) => !/ECONNREFUSED|ECONNRESET|socket hang up|fetch failed|404/.test(String(error)))).toEqual([]);

    await Promise.all(alive.map((player) => player.destroy()));

    await close();

    expect(servers.map((server) => server.players.size)).toEqual([0, 0, 0]);
    expect(manager.players.size).toBe(0);
    expect(manager.eventNames().map((name) => [name, manager.listenerCount(name as never)])).toEqual(listenersBefore);
    await until(() => timers() <= timersBefore);
}, 60_000);
