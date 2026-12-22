import { afterEach, describe, expect, it } from "vitest";
import { UnresolvedTrack } from "../../src/classes/Track";
import type { PlayerStructure } from "../../src/types/Structures";
import { connect, titles, track, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

const start = async (): Promise<PlayerStructure> => {
    context = await connect();
    const player = await context.createPlayer("g", ["A", "B", "C"]);
    await until(() => player.playing);
    return player;
};

describe("commands that overlap", () => {
    it.each(["skip", "stop"] as const)("leaves no player on the node when %s() runs during destroy()", async (command) => {
        const player = await start();
        let used = false;
        context.server.intercept = async ({ method }) => {
            if (method === "DELETE" && !used) {
                used = true;
                setTimeout(() => (command === "skip" ? player.skip() : player.stop({ destroy: false })).catch(() => null), 0);
            }
            return undefined;
        };
        await player.destroy();
        await settle();

        await until(() => !context.server.players.size);
    });

    it("does not start a track when stop() runs while play() still resolves it", async () => {
        const player = await start();
        const slow = new UnresolvedTrack({ info: { title: "Z" } } as never, {} as never);
        slow.resolve = async () => {
            await player.stop({ destroy: false });
            await settle();
            return track("Z") as never;
        };
        await player.play({ track: slow });
        await settle();

        expect(context.server.starts.map((start) => start.encoded)).toEqual(["enc-A"]);
        expect(player.queue.current).toBeNull();
        expect(titles(player)).toEqual(["B", "C"]);
    });

    it("stays stopped when stop() directly follows play()", async () => {
        const player = await start();
        await Promise.all([player.play(), player.stop({ destroy: false })]);
        await settle();

        expect(context.server.players.get("g")?.track).toBeNull();
    });

    it("keeps a queued track that stop() kept from starting", async () => {
        const player = await start();
        await Promise.all([player.play(), player.stop({ destroy: false })]);

        expect(titles(player)).toEqual(["B", "C"]);
    });
});
