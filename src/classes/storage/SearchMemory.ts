import type { SearchCacheStorage } from "../../types/Manager";
import type { LavalinkSearchResponse } from "../../types/Node";

/**
 *
 * Create a storage that keeps search results in memory.
 * @param {number} maxSize The amount of results to keep.
 * @returns {SearchCacheStorage} The storage.
 */
export function createSearchMemory(maxSize: number): SearchCacheStorage {
    // The results used the longest ago come first.
    const entries: Map<string, { value: LavalinkSearchResponse; expiresAt: number }> = new Map();

    return {
        get(key): LavalinkSearchResponse | undefined {
            const entry = entries.get(key);
            if (!entry) return undefined;

            entries.delete(key);
            if (entry.expiresAt <= Date.now()) return undefined;

            entries.set(key, entry);

            return entry.value;
        },
        set(key, value, ttl): void {
            entries.delete(key);
            entries.set(key, { value, expiresAt: Date.now() + ttl });

            for (const oldest of entries.keys()) {
                if (entries.size <= maxSize) break;
                entries.delete(oldest);
            }
        },
    };
}
