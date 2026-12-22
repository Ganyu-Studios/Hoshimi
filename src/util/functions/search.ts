import { DebugLevels } from "../../types/Manager";
import { type LavalinkSearchResponse, LoadType } from "../../types/Node";
import type { NodeStructure } from "../../types/Structures";

/**
 * The query parameters of a search request.
 */
type SearchParams = { [key: string]: string; identifier: string };

/**
 *
 * Read a result from the storage, or ask the node and store the answer.
 * @param {NodeStructure} this The node to ask.
 * @param {SearchParams} query The query parameters of the request.
 * @param {string} key The key of the search in the storage.
 * @returns {Promise<LavalinkSearchResponse | null>} The result.
 */
async function loadResult(this: NodeStructure, query: SearchParams, key: string): Promise<LavalinkSearchResponse | null> {
    const { storage, ttl } = this.nodeManager.manager.options.searchCache;

    const failed = (error: unknown): void =>
        this.nodeManager.manager.debug(DebugLevels.Manager, `[Manager] -> [SearchCache] The storage failed: ${error}`);

    try {
        const stored: LavalinkSearchResponse | undefined = await storage.get(key);
        if (stored) return stored;
    } catch (error) {
        failed(error);
    }

    const result: LavalinkSearchResponse | null = await this.rest.route.loadtracks.get({ query });

    // An empty result can come from a source that fails for a moment.
    if (result && result.loadType !== LoadType.Empty && result.loadType !== LoadType.Error) {
        try {
            await storage.set(key, result, ttl);
        } catch (error) {
            failed(error);
        }
    }

    return result;
}

/**
 *
 * Get the result of a search from the cache, or from the node.
 * @param {NodeStructure} this The node to ask.
 * @param {SearchParams} query The query parameters of the request.
 * @returns {Promise<LavalinkSearchResponse | null>} The result, a copy for each caller.
 */
export async function searchCached(this: NodeStructure, query: SearchParams): Promise<LavalinkSearchResponse | null> {
    const { searches } = this.nodeManager;

    const key: string = JSON.stringify(Object.entries(query).sort(([a], [b]): number => (a < b ? -1 : 1)));
    const id: string = `${this.id} ${key}`;

    let result: Promise<LavalinkSearchResponse | null> | undefined = searches.get(id);
    if (!result) {
        result = loadResult.call(this, query, key).finally((): boolean => searches.delete(id));
        searches.set(id, result);
    }

    return structuredClone(await result);
}
