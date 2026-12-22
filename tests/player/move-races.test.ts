import { afterEach, describe, expect, it, vi } from "vitest";
import { OpCodes } from "../../src/types/Node";
import { PlayerEventType, TrackEndReason } from "../../src/types/Player";
import type { NodeStructure, PlayerStructure } from "../../src/types/Structures";
import { resumeByLibrary } from "../../src/util/events/resume";
import { connect, titles, track, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const start = async (nodes = 2, options = {}): Promise<PlayerStructure> => {
    context = await connect(nodes, options);
    const player = await context.createPlayer("g", ["A", "B", "C"]);
    await until(() => player.playing);
    return player;
};

const remote = (index: number) => context.servers[index]!.players.get("g");
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

/** Hold the first matching request of a server, and run something while it waits. */
const during = (index: number, matches: (request: { method: string; body?: Record<string, any> }) => unknown, action: () => unknown) => {
    let used = false;
    context.servers[index]!.intercept = async (request) => {
        if (used || !matches(request)) return undefined;
        used = true;
        await action();
        return undefined;
    };
};

describe("move() together with other events and commands", () => {
    it("plays the next track when the moved one ends before the move is done", async () => {
        const player = await start();
        during(
            1,
            ({ body }) => body?.filters,
            async () => {
                context.servers[1]!.end("g", TrackEndReason.LoadFailed);
                await settle();
            },
        );
        await player.move("node-2");
        await until(() => remote(1)?.track?.encoded === "enc-B");

        expect(player.queue.current?.info.title).toBe("B");
        expect(titles(player)).toEqual(["C"]);
    });

    it("plays the next track when the end of the moved one arrives after the move started it again", async () => {
        const player = await start();
        during(
            1,
            ({ body }) => body?.track?.encoded === "enc-A",
            () =>
                context.servers[1]!.event("g", PlayerEventType.TrackEnd, {
                    track: { encoded: "enc-A" },
                    reason: TrackEndReason.LoadFailed,
                }),
        );
        await player.move("node-2");
        await settle();

        expect(player.queue.current?.info.title).toBe("B");
        expect(remote(1)?.track?.encoded).toBe("enc-B");
    });

    it("does not create the player on the old node again when a command runs during the move", async () => {
        const player = await start();
        during(
            0,
            ({ method }) => method === "DELETE",
            () => player.setVolume(50),
        );
        await player.move("node-2");
        await settle();

        await until(() => !remote(0));
        expect(remote(1)?.volume).toBe(50);
    });

    it("starts a track played during the move once, on the new node", async () => {
        const player = await start();
        during(
            0,
            ({ method }) => method === "DELETE",
            () => player.play({ track: track("Z") }),
        );
        await player.move("node-2");
        await settle();

        expect(context.servers[1]!.starts.map((start) => start.encoded)).toEqual(["enc-Z"]);
        expect(remote(1)?.voice).toMatchObject({ token: "token" });
        await until(() => !remote(0));
    });

    it("stays stopped when the player is stopped during the move", async () => {
        const player = await start();
        during(
            0,
            ({ method }) => method === "DELETE",
            () => player.stop({ destroy: false }),
        );
        await player.move("node-2");
        await settle();

        expect(context.servers[1]!.starts).toEqual([]);
        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["B", "C"]);
    });

    it("waits for a track end that is already being handled", async () => {
        const player = await start();
        context.servers[0]!.end("g");
        await until(() => player.queue.history.length);
        await player.move("node-2");
        await settle();

        expect(player.queue.current?.info.title).toBe("B");
        expect(remote(1)?.track?.encoded).toBe("enc-B");
        expect(titles(player)).toEqual(["C"]);
    });

    it("ignores events of a node the player has left", async () => {
        const player = await start();
        await player.move("node-2");
        context.servers[0]!.event("g", PlayerEventType.TrackEnd, { track: { encoded: "enc-A" }, reason: TrackEndReason.LoadFailed });
        context.servers[0]!.send({
            op: OpCodes.PlayerUpdate,
            guildId: "g",
            state: { position: 99_000, connected: true, time: 1, ping: 1 },
        });
        await settle();

        expect(player.queue.current?.info.title).toBe("A");
        expect(player.position).toBeLessThan(50_000);
    });

    it("sends nothing to the new node when the player was destroyed first", async () => {
        const player = await start();
        const move = player.move("node-2");
        await player.destroy();
        await move;
        await settle();

        await until(() => !remote(0));
        await until(() => !remote(1));
    });

    it("plays the track once, on the last node, when two moves overlap", async () => {
        const player = await start(3);
        await Promise.all([player.move("node-2"), player.move("node-3")]);
        await settle();

        expect(player.node.id).toBe("node-3");
        await until(() => !remote(0));
        await until(() => !remote(1));
        expect(context.servers[2]!.starts.map((start) => start.encoded)).toEqual(["enc-A"]);
    });

    it("leaves no player behind when an update is answered after a destroy", async () => {
        const player = await start();
        during(
            0,
            ({ body }) => body?.volume === 50,
            () => player.destroy(),
        );
        await player.setVolume(50);

        await until(() => !remote(0));
    });

    it("leaves no player behind when the guild already has a new one on another node", async () => {
        const player = await start();
        during(
            0,
            ({ body }) => body?.volume === 50,
            async () => {
                await player.destroy();
                context.manager.playerManager.create({ guildId: "g", voiceId: "voice-1", node: "node-2" });
            },
        );
        await player.setVolume(50);

        await until(() => !remote(0));
    });

    it("does not play the track again when the player moves while its node resumes it", async () => {
        const player = await start(2, { nodeOptions: { sessionOptions: { byLibrary: true } } });
        during(
            0,
            ({ body }) => body?.voice,
            () => player.move("node-2"),
        );
        context.server.drop();
        await until(() => remote(1)?.track);
        await settle();

        expect(context.servers[1]!.starts.map((start) => start.encoded)).toEqual(["enc-A"]);
        await until(() => !remote(0));
    });

    it("finishes the move when the old node is lost while it removes the player", async () => {
        // Long enough for the other requests to finish on a busy machine.
        const player = await start(2, { restOptions: { restTimeout: 800 } });
        during(
            0,
            ({ method }) => method === "DELETE",
            async () => {
                context.server.drop({ refuse: true });
                await new Promise((resolve) => setTimeout(resolve, 900));
            },
        );
        await player.move("node-2");
        await until(() => remote(1)?.track);

        expect(player.node.id).toBe("node-2");
        expect(remote(1)?.track?.encoded).toBe("enc-A");
    });

    it("plays the track once when the player moves away and back at once", async () => {
        const player = await start(3);
        await Promise.all([player.move("node-2"), player.move("node-3"), player.move("node-2")]);
        await settle();

        expect(player.node.id).toBe("node-2");
        await until(() => !remote(2));
        expect(context.servers[1]!.starts.map((start) => start.encoded)).toEqual(["enc-A"]);
    });

    it("keeps playing when the player returns to a node that is still removing it", async () => {
        context = await connect(2, { nodeOptions: { moveOptions: { move: true } } });
        const player = await context.createPlayer("g", ["A", "B"]);
        await until(() => player.playing);

        // The new node is lost while the old one has not removed the player yet.
        during(
            0,
            ({ method }) => method === "DELETE",
            async () => {
                context.servers[1]!.drop({ refuse: true });
                await until(() => player.node.id === "node-1");
                await settle();
            },
        );
        await player.move("node-2");
        await until(() => context.servers[0]!.starts.length === 2);
        await settle();

        expect(player.playing).toBe(true);
        expect(remote(0)?.track?.encoded).toBe("enc-A");
    });

    it("stays on the new node when the old one does not answer", async () => {
        const player = await start();
        vi.spyOn(player.node, "destroyPlayer").mockImplementationOnce(async () => {
            await player.play();
            throw new TypeError("fetch failed");
        });
        await player.move("node-2");
        await settle();

        expect(player.node.id).toBe("node-2");
        expect(remote(1)?.track?.encoded).toBe("enc-B");
        expect(context.servers[1]!.starts).toHaveLength(1);
    });

    it("starts a track once when it is played just before the node resumes its players", async () => {
        const player = await start(1, {
            nodeOptions: {
                sessionOptions: {
                    byLibrary: true,
                    resumeFn: async (node: NodeStructure, players: PlayerStructure[]) => {
                        await player.play({ track: track("Z") });
                        await resumeByLibrary(node, players);
                    },
                },
            },
        });
        context.server.drop();
        await until(() => context.server.starts.length > 1);
        await settle();

        expect(context.server.starts.map((start) => start.encoded)).toEqual(["enc-A", "enc-Z"]);
    });

    it("keeps a stuck track when its node is lost while the track is being stopped", async () => {
        const player = await start(2, { nodeOptions: { moveOptions: { move: true } } });
        const [first] = context.servers;
        first!.intercept = async (request) => {
            if (request.body?.track?.encoded !== null) return undefined;

            first!.drop({ refuse: true });
            await until(() => player.node.id === "node-2");
            return 404;
        };
        first!.event("g", PlayerEventType.TrackStuck, { track: first!.players.get("g")!.track, thresholdMs: 1 });
        await until(() => remote(1)?.track);
        await settle();

        expect(remote(1)?.track?.encoded).toBe("enc-A");
        expect(player.queue.current?.info.title).toBe("A");
    });

    it("does not resume a track that a command already started on the new session", async () => {
        const player = await start(1);

        // The track ends right before the resume could play it, when the client cannot know that yet.
        context.server.intercept = (request) => {
            if (request.body?.track?.encoded === "enc-A") context.server.end("g");
            return undefined;
        };
        await resumeByLibrary(player.node, [player]);

        expect(context.server.starts.filter((track) => track.encoded === "enc-A")).toHaveLength(1);
    });
});
