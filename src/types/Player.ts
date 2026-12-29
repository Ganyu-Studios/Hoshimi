import type { TrackRequester, TrackResolvableStructure } from "../classes/Track";
import type { FilterSettings } from "./Filters";
import type { Awaitable, DestroyReasons, Hint, NodeIdentifier, Nullable, Prettify } from "./Manager";
import type { Exception, LavalinkTrack, LyricsLine, LyricsResult, NodeJSON, OpCodes, UnresolvedLavalinkTrack } from "./Node";
import type { QueueJSON } from "./Queue";
import type { PlayerStructure, TrackStructure } from "./Structures";

/**
 * Partial Lavalink track type.
 */
type PartialLavalinkTrack = Prettify<Partial<Nullable<LavalinkTrack>>>;

/**
 * The base options for playing a track.
 */
interface BasePlayOptions {
    /**
     * The position to start the track.
     * @type {number | undefined}
     */
    position?: number;
    /**
     * The position to end the track.
     * @type {number | undefined}
     */
    endTime?: number;
    /**
     * The pause state of the player.
     * @type {boolean | undefined}
     */
    paused?: boolean;
    /**
     * The volume of the player.
     * @type {number | undefined}
     */
    volume?: number;
    /**
     * The filters for the player.
     * @type {Partial<FilterSettings> | undefined}
     */
    filters?: Partial<FilterSettings>;
    /**
     * The voice settings for the player.
     * @type {LavalinkPlayerVoice | undefined}
     */
    voice?: LavalinkPlayerVoice;
}

/**
 * The types of loop modes.
 */
export enum LoopMode {
    /**
     * Loop mode for repeating the current track.
     */
    Track = 1,
    /**
     * Loop mode for repeating the queue.
     */
    Queue = 2,
    /**
     * Loop mode for repeating nothing.
     */
    Off = 3,
}

/**
 * The player subsystem a payload is being handled by, used as the second tag of a
 * `[Player] -> [<scope>]` debug line.
 */
export enum PlayerScope {
    /**
     * Scope for the track start handling.
     */
    Start = "Start",
    /**
     * Scope for the track end handling.
     */
    End = "End",
    /**
     * Scope for the stuck track handling.
     */
    Stuck = "Stuck",
    /**
     * Scope for the track exception handling.
     */
    Error = "Error",
    /**
     * Scope for the voice state and voice server handling.
     */
    Voice = "Voice",
}

/**
 * The types of player events.
 */
export enum PlayerEventType {
    /**
     * Event type for when a track starts.
     */
    TrackStart = "TrackStartEvent",
    /**
     * Event type for when a track ends.
     */
    TrackEnd = "TrackEndEvent",
    /**
     * Event type for when a track encounters an exception.
     */
    TrackException = "TrackExceptionEvent",
    /**
     * Event type for when a track gets stuck.
     */
    TrackStuck = "TrackStuckEvent",
    /**
     * Event type for when lyrics are found.
     */
    LyricsFound = "LyricsFoundEvent",
    /**
     * Event type for when lyrics are not found.
     */
    LyricsNotFound = "LyricsNotFoundEvent",
    /**
     * Event type for when a lyrics line is sent.
     */
    LyricsLine = "LyricsLineEvent",
    /**
     * Event type for when the segments to skip of a track are loaded.
     */
    SegmentsLoaded = "SegmentsLoaded",
    /**
     * Event type for when a segment of a track is skipped.
     */
    SegmentSkipped = "SegmentSkipped",
    /**
     * Event type for when the chapters of a track are loaded.
     */
    ChaptersLoaded = "ChaptersLoaded",
    /**
     * Event type for when a chapter of a track starts.
     */
    ChapterStarted = "ChapterStarted",
    /**
     * Event type for when the WebSocket connection is closed.
     */
    WebsocketClosed = "WebSocketClosedEvent",
}

/**
 * The reasons a track can end.
 */
export enum TrackEndReason {
    /**
     * The track ended normally.
     */
    Finished = "finished",
    /**
     * The track fails to load.
     */
    LoadFailed = "loadFailed",
    /**
     * The track was stopped.
     */
    Stopped = "stopped",
    /**
     * The track was replaced.
     */
    Replaced = "replaced",
    /**
     * The track was cleaned up.
     */
    Cleanup = "cleanup",
}

/**
 * The options for error actions.
 */
export interface DisconnectPlayerActions {
    /**
     * Whether to automatically destroy the player on disconnect or error.
     * @type {boolean | undefined}
     * @default false
     */
    autoDestroy?: boolean;
    /**
     * Whether to automatically rejoin the voice channel when the client is disconnected from it, and
     * resume the track that was playing. Nothing is started when no track was playing.
     * @type {boolean | undefined}
     * @default false
     */
    autoReconnect?: boolean;
    /**
     * Joins the voice channel again when Discord closes the voice connection for a reason that a new
     * connection fixes: an invalid session, a session timeout or a crashed voice server.
     * @type {VoiceRecoveryOptions | undefined}
     */
    voiceRecovery?: VoiceRecoveryOptions;
}

/**
 * The options for joining the voice channel again after the voice connection closed.
 */
export interface VoiceRecoveryOptions {
    /**
     * The amount of attempts before `playerError` is emitted instead. Set to 0 to disable.
     * @type {number | undefined}
     * @default 0
     */
    maxAmount?: number;
    /**
     * How long an attempt counts, in milliseconds.
     * @type {number | undefined}
     * @default 60000
     */
    threshold?: number;
}

/**
 * The options for actions taken when a track throws an error.
 */
export interface ErrorPlayerActions {
    /**
     * Whether to automatically destroy the player when a track errors.
     * Takes precedence over {@link ErrorPlayerActions.autoStop}.
     * @type {boolean | undefined}
     * @default false
     */
    autoDestroy?: boolean;
    /**
     * Whether to stop playback and stay idle (keeping the queue) when a track errors,
     * instead of advancing to the next track (the default behaviour).
     * @type {boolean | undefined}
     * @default false
     */
    autoStop?: boolean;
    /**
     * Stops a player whose tracks keep failing, instead of running through the whole queue.
     * @type {ErrorLimitOptions | undefined}
     */
    limit?: ErrorLimitOptions;
    /**
     *
     * Find another track to play when one fails to load or gets stuck. The queue continues after it, and
     * without a replacement the next track plays. A replacement that fails is replaced too: set
     * {@link ErrorPlayerActions.limit} to stop trying.
     * @param {PlayerStructure} player The player whose track failed.
     * @param {TrackStructure} track The track that failed.
     * @returns {Awaitable<TrackResolvableStructure | null>} The track to play instead, or null.
     */
    replaceFn?(player: PlayerStructure, track: TrackStructure): Awaitable<TrackResolvableStructure | null>;
}

/**
 * The options for limiting how many tracks of a player can fail in a short time.
 */
export interface ErrorLimitOptions {
    /**
     * The amount of errored, stuck and unplayable tracks that stops the player. Set to 0 to disable.
     * @type {number | undefined}
     * @default 0
     */
    maxAmount?: number;
    /**
     * How long a failure counts, in milliseconds.
     * @type {number | undefined}
     * @default 60000
     */
    threshold?: number;
    /**
     * Whether to destroy the player at the limit, instead of stopping it and keeping the queue.
     * @type {boolean | undefined}
     * @default false
     */
    destroy?: boolean;
}

/**
 * The Hoshimi player options.
 */
export interface HoshimiPlayerOptions {
    /**
     *
     * The function to use to get the requester data.
     * @param {TrackRequester} requester The requester of the track.
     */
    requesterFn?<T>(requester: TrackRequester): T;
    /**
     * The options for handling disconnects.
     * @type {DisconnectPlayerActions | undefined}
     */
    onDisconnect?: DisconnectPlayerActions;
    /**
     * The options for handling track errors.
     * @type {ErrorPlayerActions | undefined}
     */
    onError?: ErrorPlayerActions;
    /**
     * Whether the next track plays when one ends, fails or gets stuck. When disabled, the loop and the
     * autoplay do not run either and `queueEnd` is not emitted: choose what plays next on `trackEnd`.
     * `skip()` still advances.
     * @type {boolean | undefined}
     * @default true
     */
    autoSkip?: boolean;
    /**
     * The options for detecting a player that is playing but whose position stopped moving.
     * @type {StallPlayerActions | undefined}
     */
    onStall?: StallPlayerActions;
}

/**
 * The options for actions taken when a player stalls.
 */
export interface StallPlayerActions {
    /**
     * How long the position has to stand still before `playerStalled` is emitted, in milliseconds. It is
     * checked each time the node reports the position (every 5 seconds by default). Set to 0 to disable.
     * @type {number | undefined}
     * @default 0
     */
    threshold?: number;
    /**
     * Whether to play the track again from where it stalled. If it stalls there again, the next track plays.
     * @type {boolean | undefined}
     * @default false
     */
    recover?: boolean;
}

/**
 * The base interface for player events.
 */
export interface PlayerEvent<Type> {
    /**
     * The type of the event.
     * @type {Type}
     */
    type: Type;
    /**
     * The operation code for the event.
     * @type {OpCodes.Event}
     */
    op: OpCodes.Event;
    /**
     * The guild id associated with the event.
     * @type {string}
     */
    guildId: string;
}

/**
 * The event for when a track starts playing.
 */
export interface TrackStartEvent extends PlayerEvent<PlayerEventType.TrackStart> {
    /**
     * The track that started playing.
     * @type {LavalinkTrack}
     */
    track: LavalinkTrack;
}

/**
 * The event for when a track ends.
 */
export interface TrackEndEvent extends PlayerEvent<PlayerEventType.TrackEnd> {
    /**
     * The track that ended.
     * @type {LavalinkTrack}
     */
    track: LavalinkTrack;
    /**
     * The reason the track ended.
     * @type {TrackEndReason}
     */
    reason: TrackEndReason;
}

/**
 * The event for when a track gets stuck.
 */
export interface TrackStuckEvent extends PlayerEvent<PlayerEventType.TrackStuck> {
    /**
     * The track that got stuck.
     * @type {LavalinkTrack}
     */
    track: LavalinkTrack;
    /**
     * The threshold in milliseconds.
     * @type {number}
     */
    thresholdMs: number;
}

/**
 * The event for when a track encounters an exception.
 */
export interface TrackExceptionEvent extends PlayerEvent<PlayerEventType.TrackException> {
    /**
     * The exception that occurred.
     * @type {Exception}
     */
    exception: Exception;
    /**
     * The track that encountered the exception.
     * @type {LavalinkTrack}
     */
    track: LavalinkTrack;
}

/**
 * The event for when the WebSocket connection is closed.
 */
export interface WebSocketClosedEvent extends PlayerEvent<PlayerEventType.WebsocketClosed> {
    /**
     * The close code.
     * @type {number}
     */
    code: number;
    /**
     * Whether the connection was closed by the remote.
     * @type {boolean}
     */
    byRemote: boolean;
    /**
     * The reason for the closure.
     * @type {string}
     */
    reason: string;
}

/**
 * The event for when lyrics are found.
 */
export interface LyricsFoundEvent extends PlayerEvent<PlayerEventType.LyricsFound> {
    /**
     * The guild id associated with the event.
     * @type {string}
     */
    guildId: string;
    /**
     * The lyrics result of the event.
     * @type {LyricsResult}
     */
    lyrics: LyricsResult;
}

/**
 * The event for when lyrics are not found.
 */
export interface LyricsNotFoundEvent extends PlayerEvent<PlayerEventType.LyricsNotFound> {}

/**
 * The event for when a lyrics line is sent.
 */
export interface LyricsLineEvent extends PlayerEvent<PlayerEventType.LyricsLine> {
    /**
     * The guild id associated with the event.
     * @type {string}
     */
    guildId: string;
    /**
     * The line index of the lyrics line.
     * @type {number}
     */
    lineIndex: number;
    /**
     * The lyrics line of the event.
     * @type {LyricsLine}
     */
    line: LyricsLine;
    /**
     * Returns if the line was skipped.
     * @type {boolean}
     */
    skipped: boolean;
}

/**
 * The categories of the SponsorBlock plugin.
 */
export enum SponsorBlockCategories {
    /**
     * A paid promotion.
     */
    Sponsor = "sponsor",
    /**
     * An unpaid or self promotion.
     */
    SelfPromo = "selfpromo",
    /**
     * A reminder to like or subscribe.
     */
    Interaction = "interaction",
    /**
     * An intermission or an intro animation.
     */
    Intro = "intro",
    /**
     * The end cards or the credits.
     */
    Outro = "outro",
    /**
     * A preview or a recap.
     */
    Preview = "preview",
    /**
     * A part of a music video without music.
     */
    MusicOfftopic = "music_offtopic",
    /**
     * Filler that is not needed.
     */
    Filler = "filler",
}

/**
 * A category of the SponsorBlock plugin, as the enum or as text.
 */
export type SponsorBlockCategory = SponsorBlockCategories | `${SponsorBlockCategories}`;

/**
 * A part of a track the SponsorBlock plugin skips.
 */
export interface SponsorBlockSegment {
    /**
     * The category of the segment.
     * @type {SponsorBlockCategory}
     */
    category: SponsorBlockCategory;
    /**
     * Where the segment starts in milliseconds.
     * @type {number}
     */
    start: number;
    /**
     * Where the segment ends in milliseconds.
     * @type {number}
     */
    end: number;
}

/**
 * A chapter of a track.
 */
export interface TrackChapter {
    /**
     * The name of the chapter.
     * @type {string}
     */
    name: string;
    /**
     * Where the chapter starts in milliseconds.
     * @type {number}
     */
    start: number;
    /**
     * Where the chapter ends in milliseconds.
     * @type {number}
     */
    end: number;
    /**
     * How long the chapter is in milliseconds.
     * @type {number}
     */
    duration: number;
}

/**
 * The event for when the segments to skip of a track are loaded.
 */
export interface SegmentsLoadedEvent extends PlayerEvent<PlayerEventType.SegmentsLoaded> {
    /**
     * The segments that will be skipped.
     * @type {SponsorBlockSegment[]}
     */
    segments: SponsorBlockSegment[];
}

/**
 * The event for when a segment of a track is skipped.
 */
export interface SegmentSkippedEvent extends PlayerEvent<PlayerEventType.SegmentSkipped> {
    /**
     * The segment that was skipped.
     * @type {SponsorBlockSegment}
     */
    segment: SponsorBlockSegment;
}

/**
 * The event for when the chapters of a track are loaded.
 */
export interface ChaptersLoadedEvent extends PlayerEvent<PlayerEventType.ChaptersLoaded> {
    /**
     * The chapters of the track.
     * @type {TrackChapter[]}
     */
    chapters: TrackChapter[];
}

/**
 * The event for when a chapter of a track starts.
 */
export interface ChapterStartedEvent extends PlayerEvent<PlayerEventType.ChapterStarted> {
    /**
     * The chapter that started.
     * @type {TrackChapter}
     */
    chapter: TrackChapter;
}

/**
 * The update for the player state.
 */
export interface PlayerUpdate {
    /**
     * The operation code for the update.
     * @type {OpCodes.PlayerUpdate}
     */
    op: OpCodes.PlayerUpdate;
    /**
     * The guild ID associated with the update.
     * @type {string}
     */
    guildId: string;
    /**
     * The state of the player.
     * @type {PlayerUpdateState}
     */
    state: PlayerUpdateState;
}

export interface PlayerUpdateState {
    /**
     * Whether the player is connected.
     * @type {boolean}
     */
    connected: boolean;
    /**
     * The position of the track.
     * @type {number}
     */
    position: number;
    /**
     * The time of the update.
     * @type {number}
     */
    time: number;
    /**
     * The ping of the player.
     * @type {number}
     */
    ping: number;
}

/**
 * The options for the player.
 */
export interface PlayerOptions {
    /**
     * Guild id of the player.
     * @type {string}
     */
    guildId: string;
    /**
     * Voice channel id of the player.
     * @type {string}
     */
    voiceId: string;
    /**
     * Volume of the player.
     * @type {number | undefined}
     * @default 100
     */
    volume?: number;
    /**
     * Set if the player should be deafened.
     * @type {boolean | undefined}
     * @default true
     */
    selfDeaf?: boolean;
    /**
     * Set if the player should be muted.
     * @type {boolean | undefined}
     * @default false
     */
    selfMute?: boolean;
    /**
     * Text channel id of the player.
     * @type {string | undefined}
     */
    textId?: string;
    /**
     * Lavalink node of the player.
     * @type {NodeIdentifier}
     */
    node?: NodeIdentifier;
    /**
     * Voice region of the channel. A node with it in its `regions` is preferred when no `node` is given.
     * @type {string | undefined}
     */
    region?: string;
}

/**
 * The options for playing a track with Lavalink.
 */
export interface LavalinkPlayOptions extends BasePlayOptions {
    /**
     * Track to play.
     * @type {PartialLavalinkTrack | undefined}
     */
    track?: PartialLavalinkTrack;
}

/**
 * The options for playing a track.
 */
export interface PlayOptions extends BasePlayOptions {
    /**
     * Whether to replace the current track.
     * @type {boolean | undefined}
     * @default false
     */
    noReplace?: boolean;
    /**
     * Track to play.
     * @type {TrackResolvableStructure | AnyLavalinkTrack | undefined}
     */
    track?: TrackResolvableStructure | AnyLavalinkTrack;
}

export interface PlayerVoice {
    /**
     * The voice server token.
     * @type {string}
     */
    token: string;
    /**
     * The voice server endpoint.
     * @type {string}
     */
    endpoint: string;
    /**
     * The voice server session id.
     * @type {string}
     */
    sessionId: string;
    /**
     * The voice channel id.
     * @type {string | undefined}
     */
    channelId?: string;
    /**
     * The voice connection state.
     * @type {boolean | undefined}
     */
    connected?: boolean;
    /**
     * The voice server ping.
     * @type {number | undefined}
     */
    ping?: number;
}

/**
 * Everything needed to rebuild a player, safe to store as JSON.
 */
export interface PlayerSnapshot {
    /**
     * The version of the format, so a snapshot saved by another release is not misread.
     * @type {1}
     */
    version: 1;
    /**
     * The guild id of the player.
     * @type {string}
     */
    guildId: string;
    /**
     * The voice channel id of the player.
     * @type {string}
     */
    voiceId: string;
    /**
     * The text channel id of the player.
     * @type {string | undefined}
     */
    textId?: string;
    /**
     * Whether the player is deafened.
     * @type {boolean}
     */
    selfDeaf: boolean;
    /**
     * Whether the player is muted.
     * @type {boolean}
     */
    selfMute: boolean;
    /**
     * The volume of the player.
     * @type {number}
     */
    volume: number;
    /**
     * The loop mode of the player.
     * @type {LoopMode}
     */
    loop: LoopMode;
    /**
     * Whether the player is paused.
     * @type {boolean}
     */
    paused: boolean;
    /**
     * The position of the current track in milliseconds.
     * @type {number}
     */
    position: number;
    /**
     * The filters of the player.
     * @type {FilterSettings}
     */
    filters: FilterSettings;
    /**
     * The current track, the queue and the history.
     * @type {QueueJSON}
     */
    queue: QueueJSON;
}

/**
 * The JSON representation of the player.
 */
export interface PlayerJSON {
    /**
     * The guild id of the player.
     * @type {string}
     */
    guildId: string;
    /**
     * The volume of the player.
     * @type {number}
     */
    volume: number;
    /**
     * The self deaf state of the player.
     * @type {boolean}
     */
    selfDeaf: boolean;
    /**
     * The self mute state of the player.
     * @type {boolean}
     */
    selfMute: boolean;
    /**
     * The voice settings for the player.
     * @type {Nullable<LavalinkPlayerVoice>}
     */
    voice: Nullable<LavalinkPlayerVoice>;
    /**
     * The loop mode of the player.
     * @type {LoopMode}
     */
    loop: LoopMode;
    /**
     * The options for the player.
     * @type {PlayerOptions}
     */
    options: PlayerOptions;
    /**
     * The paused state of the player.
     * @type {boolean}
     */
    paused: boolean;
    /**
     * The playing state of the player.
     * @type {boolean}
     */
    playing: boolean;
    /**
     * The voice channel id of the player.
     * @type {string}
     */
    voiceId?: string;
    /**
     * The text channel id of the player.
     * @type {string | undefined}
     */
    textId?: string;
    /**
     * The last position received from Lavalink.
     * @type {number}
     */
    lastPosition: number;
    /**
     * The timestamp when the last position change update happened.
     * @type {number | null}
     */
    lastPositionUpdate: number | null;
    /**
     * The current calculated position of the player.
     * @type {number}
     */
    position: number;
    /**
     * The timestamp when the player was created.
     * @type {number}
     */
    createdTimestamp: number;
    /**
     * The ping of the player.
     * @type {number}
     */
    ping: number;
    /**
     * The queue of the player.
     * @type {QueueJSON}
     */
    queue: QueueJSON;
    /**
     * The node of the player.
     * @type {NodeJSON}
     */
    node: NodeJSON;
    /**
     * The filter settings of the player.
     * @type {FilterSettings}
     */
    filters: FilterSettings;
}

/**
 * The lyrics methods for the player.
 */
export interface LyricsMethods {
    /**
     *
     * Get the current lyrics for the current track.
     * @param {boolean} [skipSource=false] Whether to skip the source or not.
     * @returns {Promise<LyricsResult | null>} The lyrics result or null if not found.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * const lyrics = await player.lyrics.current();
     * ```
     */
    current(skipSource?: boolean): Promise<LyricsResult | null>;
    /**
     *
     * Get the lyrics for a specific track.
     * @param {TrackStructure} track The track to get the lyrics for.
     * @param {boolean} [skipSource=false] Whether to skip the source or not.
     * @returns {Promise<LyricsResult | null>} The lyrics result or null if not found.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * const track = player.queue.current;
     * const lyrics = await player.lyrics.get(track);
     * ```
     */
    get(track: TrackStructure, skipSource?: boolean): Promise<LyricsResult | null>;
    /**
     *
     * Subscribe to the lyrics for a specific guild.
     * @param {boolean} [skipSource=false] Whether to skip the source or not.
     * @returns {Promise<void>} Let's start the sing session!
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * await player.lyrics.subscribe();
     * ```
     */
    subscribe(skipSource?: boolean): Promise<void>;
    /**
     *
     * Unsubscribe from the lyrics for a specific guild.
     * @returns {Promise<void>} Let's stop the sing session!
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * await player.lyrics.unsubscribe();
     * ```
     */
    unsubscribe(): Promise<void>;
}

export interface SkipOptions {
    /**
     * The amount of tracks to skip.
     * @type {number | undefined}
     * @default 1
     */
    to?: number;
    /**
     * Whether to throw an error if the skip amount exceeds the queue size.
     * @type {boolean | undefined}
     * @default true
     */
    throwError?: boolean;
}

export interface StopOptions {
    /**
     * Whether to destroy the player after stopping.
     * @type {boolean | undefined}
     * @default true
     */
    destroy?: boolean;
    /**
     * Wheter to clear the queue after stopping.
     * @type {boolean | undefined}
     * @default false
     */
    clearQueue?: boolean;
    /**
     * Whether to leave the voice channel after stopping.
     * @type {boolean | undefined}
     * @default false
     */
    leaveVoice?: boolean;
}

export interface DestroyOptions {
    /**
     * The reason for destroying the player.
     * @type {Hint<DestroyReasons> | undefined}
     * @default DestroyReasons.Stop
     */
    reason?: Hint<DestroyReasons>;
    /**
     * Whether to clear the queue after destroying.
     * @type {boolean | undefined}
     * @default true
     */
    disconnect?: boolean;
}

/**
 * The voice channel update options.
 */
export type VoiceChannelUpdate = Prettify<Pick<PlayerOptions, "selfDeaf" | "voiceId" | "selfMute">>;

/**
 * The voice settings for the player.
 */
export type LavalinkPlayerVoice = Prettify<Required<Omit<PlayerVoice, "connected" | "ping">>>;

/**
 * The type for any lavalink track, including partial and unresolved tracks.
 */
export type AnyLavalinkTrack = LavalinkTrack | UnresolvedLavalinkTrack;
