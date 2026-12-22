import { PluginCapabilities, PluginRegistry } from "../../registry/PluginRegistry";
import type { SponsorBlockCategory } from "../../types/Player";
import type { RouteArgs, RouteBodyArgs } from "../../types/Route";
import type { PlayerStructure } from "../../types/Structures";
import { readySession } from "../../util/functions/utils";
import { NodeError, RestError } from "../Errors";

/**
 * The route of the plugin. Not one of the public routes, since bots may have declared it there themselves.
 */
interface CategoriesRoute {
    get(args?: RouteArgs): Promise<SponsorBlockCategory[] | null>;
    put(args: RouteBodyArgs<SponsorBlockCategory[]>): Promise<null>;
    delete(args?: RouteArgs): Promise<null>;
}

/**
 *
 * Get the route of the plugin for the player.
 * @param {PlayerStructure} this The player to get the route of.
 * @param {string} action What is being done, for the debug line.
 * @returns {CategoriesRoute | null} The route, or null when the node is not ready.
 * @throws {NodeError} If the node does not have the plugin.
 */
function getRoute(this: PlayerStructure, action: string): CategoriesRoute | null {
    const { node, guildId } = this;

    const sessionId: string | null = readySession.call(node, action);
    if (!sessionId) return null;

    if (node.isNodelink()) throw new NodeError({ id: node.id, message: "NodeLink nodes do not have the SponsorBlock plugin." });
    PluginRegistry.validate({ node, required: [PluginCapabilities.SponsorBlock] });

    const route = node.rest.route.sessions(sessionId).players(guildId) as unknown as { sponsorblock: { categories: CategoriesRoute } };

    return route.sponsorblock.categories;
}

/**
 * Class that manages the segments the SponsorBlock plugin skips for a player.
 * @class SponsorBlock
 */
export class SponsorBlock {
    /**
     * The player the segments are skipped for.
     * @type {PlayerStructure}
     * @readonly
     */
    readonly player: PlayerStructure;

    /**
     *
     * Create the SponsorBlock manager of a player.
     * @param {PlayerStructure} player The player to manage.
     */
    constructor(player: PlayerStructure) {
        this.player = player;
    }

    /**
     *
     * Get the categories that are skipped.
     * @returns {Promise<SponsorBlockCategory[]>} The categories, empty when none are set.
     * @example
     * ```ts
     * const categories = await player.sponsorBlock.get();
     * ```
     */
    public async get(): Promise<SponsorBlockCategory[]> {
        try {
            return (await getRoute.call(this.player, "getSponsorBlock")?.get()) ?? [];
        } catch (error) {
            // How the plugin answers when no category was set.
            if (error instanceof RestError && error.status === 404) return [];
            throw error;
        }
    }

    /**
     *
     * Set the categories to skip, from the next track on. The node forgets them when the player moves.
     * @param {SponsorBlockCategory[]} categories The categories to skip.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * await player.sponsorBlock.set(["sponsor", "selfpromo"]);
     * ```
     */
    public async set(categories: SponsorBlockCategory[]): Promise<void> {
        await getRoute.call(this.player, "setSponsorBlock")?.put({ body: categories });
    }

    /**
     *
     * Skip nothing anymore.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * await player.sponsorBlock.clear();
     * ```
     */
    public async clear(): Promise<void> {
        await getRoute.call(this.player, "clearSponsorBlock")?.delete();
    }
}
