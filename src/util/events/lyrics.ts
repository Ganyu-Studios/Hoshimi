import { DebugLevels, EventNames } from "../../types/Manager";
import type { LyricsFoundEvent, LyricsLineEvent, LyricsNotFoundEvent } from "../../types/Player";
import type { PlayerStructure } from "../../types/Structures";

/**
 * The lyrics found event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {LyricsFoundEvent} payload The payload of the event.
 * @returns {Promise<void>} Yay! Let's sing along!
 */
export async function lyricsFound(this: PlayerStructure, payload: LyricsFoundEvent): Promise<void> {
    this.manager.emit(EventNames.LyricsFound, this, this.queue.current, payload);
    this.manager.debug(
        DebugLevels.Player,
        `[Player] -> [Lyrics] The lyrics have been found: ${this.guildId} | Source: ${payload.lyrics.sourceName} | Provider: ${payload.lyrics.provider} | Lines: ${payload.lyrics.lines.length}`,
    );
}

/**
 * The lyrics line event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {LyricsLineEvent} payload The payload of the event.
 * @returns {Promise<void>} Let's be honest, you don't care about this.
 */
export async function lyricsLine(this: PlayerStructure, payload: LyricsLineEvent): Promise<void> {
    this.manager.emit(EventNames.LyricsLine, this, this.queue.current, payload);
    this.manager.debug(
        DebugLevels.Player,
        `[Player] -> [Lyrics] The lyrics line has been found: ${this.guildId} | Line ${payload.lineIndex}: ${payload.line.line}`,
    );
}

/**
 * The lyrics not found event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {LyricsNotFoundEvent} payload The payload of the event.
 * @returns {Promise<void>} Awww, no lyrics? That's sad.
 */
export async function lyricsNotFound(this: PlayerStructure, payload: LyricsNotFoundEvent): Promise<void> {
    this.manager.emit(EventNames.LyricsNotFound, this, this.queue.current, payload);
    this.manager.debug(DebugLevels.Player, `[Player] -> [Lyrics] The lyrics were not found: ${this.guildId}`);
}
