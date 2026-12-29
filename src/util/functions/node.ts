import { DebugLevels } from "../../types/Manager";
import { type SessionStore, State } from "../../types/Node";
import type { NodeStructure } from "../../types/Structures";

/**
 *
 * Get the store for the session id of a node, only while the session is resumable.
 * @param {NodeStructure} this The node to get the store of.
 * @returns {SessionStore | undefined} The store, if there is one to use.
 */
export function getSessionStore(this: NodeStructure): SessionStore | undefined {
    const { resumable, store } = this.nodeManager.manager.options.nodeOptions.sessionOptions;
    return resumable ? store : undefined;
}

/**
 *
 * Get the session id when the node can take REST calls, logging the skipped action when it cannot.
 * @param {NodeStructure} this The node to check.
 * @param {string} action The name of the action that wants to run.
 * @returns {string | null} The session id, or null when there is no session or the node is not connected.
 */
export function readySession(this: NodeStructure, action: string): string | null {
    if (this.sessionId && this.state === State.Connected) return this.sessionId;

    this.nodeManager.manager.debug(
        DebugLevels.Rest,
        `[Rest] -> [${this.id}]: Skipped ${action} because session is not ready. | Session: ${this.sessionId ?? "none"} | State: ${this.state}`,
    );

    return null;
}

/**
 *
 * Make a value safe to send as an HTTP header.
 * @description Node throws `ERR_INVALID_CHAR` for anything outside printable ASCII, and `Client-Name` carries the bot's name straight from Discord — an emoji or a non-latin script in it takes the whole connection down. Offending characters are dropped rather than transliterated, since the header is only ever read by a human in the node's logs.
 * @param {string} value The value to clean.
 * @param {string} fallback The value to use when nothing printable is left.
 * @returns {string} A value that will not be rejected as a header.
 */
export function toHeaderValue(value: string, fallback: string): string {
    const cleaned: string = value.replace(/[^\x20-\x7E]/g, "").trim();
    return cleaned.length ? cleaned : fallback;
}
