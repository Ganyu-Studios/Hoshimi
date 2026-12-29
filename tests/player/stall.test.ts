import { afterEach, describe, expect, it, vi } from "vitest";
import { EventNames } from "../../src/types/Manager";
import { OpCodes } from "../../src/types/Node";
import { connect, next, until } from "../mock/harness";

let context: Awaited<ReturnType<typeof connect>>;

afterEach(() => context.close());

const Threshold = 30;

const start = async (onStall: object = { threshold: Threshold }) => {
    context = await connect(1, { playerOptions: { onStall } });
    const player = await context.createPlayer("g", ["A", "B"]);
    await until(() => player.playing);
    const stalled = vi.fn();
    context.manager.on(EventNames.PlayerStalled, stalled);
    return { player, stalled };
};

/** Report the same position before and after the threshold. */
const freeze = async (position = 5_000, connected = true): Promise<void> => {
    await report(position, connected);
    await new Promise((resolve) => setTimeout(resolve, Threshold + 15));
    await report(position, connected);
};

const report = async (position: number, connected = true): Promise<void> => {
    const updated = next(context.manager, EventNames.PlayerUpdate);
    context.server.send({ op: OpCodes.PlayerUpdate, guildId: "g", state: { position, connected, time: Date.now(), ping: 1 } });
    await updated;
    await new Promise(setImmediate);
};

describe("onStall", () => {
    it("emits playerStalled once while the position does not move", async () => {
        const { player, stalled } = await start();
        await freeze();
        await report(5_000);

        expect(stalled).toHaveBeenCalledOnce();
        expect(stalled).toHaveBeenCalledWith(player, player.queue.current, 5_000);
        expect(context.server.starts).toHaveLength(1);
    });

    it("emits again when the player stalls again later", async () => {
        const { stalled } = await start();
        await freeze(5_000);
        await freeze(9_000);

        expect(stalled).toHaveBeenCalledTimes(2);
    });

    it("stays quiet while the position moves", async () => {
        const { stalled } = await start();
        await freeze(1_000);
        stalled.mockClear();
        await report(2_000);
        await report(3_000);

        expect(stalled).not.toHaveBeenCalled();
    });

    it("stays quiet for a paused player, even right after it resumes", async () => {
        const { player, stalled } = await start();
        await player.setPaused(true);
        await freeze();
        await player.setPaused(false);
        await report(5_000);

        expect(stalled).not.toHaveBeenCalled();
    });

    it("stays quiet for a live stream", async () => {
        const { player, stalled } = await start();
        Object.assign(player.queue.current!.info, { isStream: true });
        await freeze();

        expect(stalled).not.toHaveBeenCalled();
    });

    it("stays quiet without a voice connection", async () => {
        const { stalled } = await start();
        await freeze(5_000, false);

        expect(stalled).not.toHaveBeenCalled();
    });

    it("stays quiet by default", async () => {
        const { stalled } = await start({});
        await freeze();

        expect(stalled).not.toHaveBeenCalled();
    });

    it("plays the track again from its position with recover, then moves on if that does not help", async () => {
        const { player } = await start({ threshold: Threshold, recover: true });
        await freeze();
        await until(() => context.server.starts.length === 2);

        expect(context.server.starts[1]?.encoded).toBe("enc-A");
        expect(context.server.players.get("g")?.position).toBe(5_000);

        await freeze();
        await until(() => player.queue.current?.info.title === "B");
        await until(() => context.server.starts.length === 3);
        expect(context.server.starts[2]?.encoded).toBe("enc-B");
    });
});
