import type { TrackRequester } from "../classes/Track";
import type { CustomizableSources } from "../registry/SourceRegistry";
import type {
    Exception,
    HoshimiNodeOptions,
    LavalinkEventPayload,
    LavalinkSearchResponse,
    LoadType,
    NodeDestroyInfo,
    NodeOptions,
    NodeSessionOptions,
    OpCodes,
    Playlist,
    PluginInfo,
    Ready,
    SearchQuery,
} from "./Node";
import type {
    ChapterStartedEvent,
    ChaptersLoadedEvent,
    HoshimiPlayerOptions,
    LyricsFoundEvent,
    LyricsLineEvent,
    LyricsNotFoundEvent,
    PlayerJSON,
    PlayerUpdate,
    SegmentSkippedEvent,
    SegmentsLoadedEvent,
    TrackEndEvent,
    TrackExceptionEvent,
    TrackStartEvent,
    TrackStuckEvent,
    WebSocketClosedEvent,
} from "./Player";
import type { HoshimiQueueOptions } from "./Queue";
import type { HoshimiRestOptions, HttpMethods, LavalinkPlayer } from "./Rest";
import type { NodeStructure, PlayerStructure, QueueStructure, TrackStructure } from "./Structures";

/**
 * The search sources to use.
 */
export enum SearchSources {
    /**
     * Search on YouTube.
     * @description Provided by youtube-source plugin.
     */
    Youtube = "ytsearch",
    /**
     * Search on YouTube Music.
     * @description Provided by youtube-source plugin.
     */
    YoutubeMusic = "ytmsearch",

    /**
     * Search on Spotify.
     * @description Provided by lava-src plugin.
     */
    Spotify = "spsearch",
    /**
     * Search on Spotify recommendations.
     * @description Provided by lava-src plugin.
     */
    SpotifyRecommendations = "sprec",
    /**
     * Search on Spotify artist recommendations.
     * @description Provided by lava-src plugin.
     */
    SpotifyArtistMix = "sprec:mix:artist",
    /**
     * Search on Spotify album recommendations.
     * @description Provided by lava-src plugin.
     */
    SpotifyAlbumMix = "sprec:mix:album",
    /**
     * Search on Spotify track recommendations.
     * @description Provided by lava-src plugin.
     */
    SpotifyTrackMix = "sprec:mix:track",
    /**
     * Search on Spotify using ISRC code.
     * @description Provided by lava-src plugin.
     */
    SpotifyISRCMix = "sprec:mix:isrc",

    /**
     * Search on SoundCloud.
     * @description Provided by lavalink.
     */
    SoundCloud = "scsearch",
    /**
     * Search on Apple Music.
     * @description Provided by lava-src plugin.
     */
    AppleMusic = "amsearch",
    /**
     * Search on Bandcamp.
     * @description Provided by lava-src plugin.
     */
    BandCamp = "bcsearch",

    /**
     * Search on Deezer.
     * @description Provided by lava-src plugin.
     */
    Deezer = "dzsearch",
    /**
     * Search on Deezer using ISRC code.
     * @description Provided by lava-src plugin.
     */
    DeezerISRC = "dzisrc",
    /**
     * Search on Deezer recommendations.
     * @description Provided by lava-src plugin.
     */
    DeezerRecommendations = "dzrec",

    /**
     * Search on Yandex Music.
     * @description Provided by lava-src plugin.
     */
    YandexMusic = "ymsearch",
    /**
     * Search on Yandex Music for recommendations.
     * @description Provided by lava-src plugin.
     */
    YandexMusicRecommendations = "ymrec",

    /**
     * Search on VK Music.
     * @description Provided by lava-src plugin.
     */
    VKMusic = "vksearch",
    /**
     * Search on VK Music for recommendations.
     * @description Provided by lava-src plugin.
     */
    VKMusicRecommendations = "vkrec",

    /**
     * Search on Tidal.
     * @description Provided by lava-src plugin.
     */
    Tidal = "tdsearch",
    /**
     * Search on Tidal for recommendations.
     * @description Provided by lava-src plugin.
     */
    TidalRecommendations = "tdrec",

    /**
     * Search on Qobuz.
     * @description Provided by lava-src plugin.
     */
    Qobuz = "qbsearch",
    /**
     * Search on Qobuz using ISRC code.
     * @description Provided by lava-src plugin.
     */
    QobuzISRC = "qbisrc",
    /**
     * Search on Qobuz for recommendations.
     * @description Provided by lava-src plugin.
     */
    QobuzRecommendations = "qbrec",

    /**
     * Search on JioSaavn.
     * @description Provided by lava-src plugin.
     */
    JioSaavn = "jssearch",
    /**
     * Search on JioSaavn using ISRC code.
     * @description Provided by lava-src plugin.
     */
    JioSaavnRecommendations = "jsrec",

    /**
     * Search on Twitch.
     * @description Provided by lavalink.
     */
    Twitch = "twsearch",
    /**
     * Search on Mixer.
     * @description Provided by lavalink.
     */
    Mixer = "mxsearch",
    /**
     * Search on Vimeo.
     * @description Provided by lavalink.
     */
    Vimeo = "vmsearch",
    /**
     * Play voice using flowery tts.
     */
    FloweryTTS = "ftts",
    /**
     * Play a local file.
     */
    Local = "local",
    /**
     * This is self-explanatory.
     * @description Provided by skybot-lavalink-plugin plugin.
     */
    PornHub = "phsearch",
    /**
     * Play voice using text to speech.
     * @description Provided by skybot-lavalink-plugin plugin.
     */
    TextToSpeech = "speak",
    /**
     * Search via http url.
     * @description Provided by lavalink.
     */
    HTTP = "http",
}

/**
 * The custom search source keys provided by users.
 */
export type CustomSearchSources = keyof CustomizableSources;

/**
 * The custom source names provided by users.
 */
export type CustomSourceNames = CustomizableSources[CustomSearchSources];

/**
 * The full source identifier accepted by the search API.
 */
export type SearchSource = SearchSources | CustomSearchSources;

/**
 * The debug levels for the manager.
 */
export enum DebugLevels {
    /**
     * Debug level for the manager.
     */
    Manager = 1,
    /**
     * Debug level for the node.
     */
    Node = 2,
    /**
     * Debug level for the player.
     */
    Player = 3,
    /**
     * Debug level for the rest.
     */
    Rest = 4,
    /**
     * Debug level for the queue.
     */
    Queue = 5,
    /**
     * Debug level for testing purposes.
     */
    Test = 6,
}

/**
 * The types of the metrics.
 */
export enum MetricTypes {
    /**
     * A request that was sent to a node.
     */
    Request = "request",
    /**
     * A message that was received from a node.
     */
    Message = "message",
}

/**
 * The events for the manager.
 */
export enum EventNames {
    /**
     * Emitted when the manager emits a debug message.
     */
    Debug = "debug",
    /**
     * Emitted when the manager emits an error.
     */
    Error = "error",
    /**
     * Emitted when the node gives a response.
     */
    NodeRaw = "nodeRaw",
    /**
     * Emitted when the node gives an error.
     */
    NodeError = "nodeError",
    /**
     * Emitted when the node is ready.
     */
    NodeReady = "nodeReady",
    /**
     * Emitted when the node is disconnected.
     */
    NodeDisconnect = "nodeDisconnect",
    /**
     * Emitted when the node reconnects.
     */
    NodeReconnecting = "nodeReconnecting",
    /**
     * Emitted when the node is destroyed.
     */
    NodeDestroy = "nodeDestroy",
    /**
     * Emitted when the node is resumed.
     */
    NodeResumed = "nodeResumed",
    /**
     * Emitted when the node is created.
     */
    NodeCreate = "nodeCreate",

    /**
     * Emitted when the player is created.
     */
    PlayerCreate = "playerCreate",
    /**
     * Emitted when the player updates.
     */
    PlayerUpdate = "playerUpdate",
    /**
     * Emitted when the player is destroyed.
     */
    PlayerDestroy = "playerDestroy",
    /**
     * Emitted when the player has an error.
     */
    PlayerError = "playerError",
    /**
     * Emitted when the player is paused.
     */
    PlayerPaused = "playerPaused",
    /**
     * Emitted when the player is resumed.
     */
    PlayerResumed = "playerResumed",
    /**
     * Emitted when the player should be playing but its position stopped moving.
     */
    PlayerStalled = "playerStalled",
    /**
     * Emitted when the player is disconnected from the voice channel.
     */
    PlayerDisconnect = "playerDisconnect",
    /**
     * Emitted when the player is moved to a different voice channel.
     */
    PlayerMove = "playerMove",

    /**
     * Emitted when a track starts playing.
     */
    TrackStart = "trackStart",
    /**
     * Emitted when a track ends.
     */
    TrackEnd = "trackEnd",
    /**
     * Emitted when a track is stuck.
     */
    TrackStuck = "trackStuck",
    /**
     * Emitted when a track is errored.
     */
    TrackError = "trackError",

    /**
     * Emitted when lyrics are found.
     */
    LyricsFound = "lyricsFound",
    /**
     * Emitted when lyrics are not found.
     */
    LyricsNotFound = "lyricsNotFound",
    /**
     * Emitted when a line of lyrics is updated.
     */
    LyricsLine = "lyricsLine",
    /**
     * Emitted when the segments to skip of a track are loaded.
     */
    SegmentsLoaded = "segmentsLoaded",
    /**
     * Emitted when a segment of a track is skipped.
     */
    SegmentSkipped = "segmentSkipped",
    /**
     * Emitted when the chapters of a track are loaded.
     */
    ChaptersLoaded = "chaptersLoaded",
    /**
     * Emitted when a chapter of a track starts.
     */
    ChapterStarted = "chapterStarted",

    /**
     * Emitted when the queue ends.
     */
    QueueEnd = "queueEnd",
    /**
     * Emitted when the queue updates.
     */
    QueueUpdate = "queueUpdate",

    /**
     * Emitted when the socket is closed.
     */
    WebSocketClosed = "socketClosed",
}

/**
 * The destroy reasons for the player.
 */
export enum DestroyReasons {
    /**
     * The player was stopped.
     */
    Stop = "Player-Stop",
    /**
     * The player was destroyed by user request.
     */
    Requested = "Player-Requested",
    /**
     * The player was destroyed because the queue was empty.
     */
    Empty = "Player-Empty",
    /**
     * The player was destroyed because the node was disconnected.
     */
    NodeDisconnected = "Player-NodeDisconnected",
    /**
     * The player was destroyed because the node was destroyed.
     */
    NodeDestroy = "Player-NodeDestroy",
    /**
     * The player was destroyed because the voice channel was deleted.
     */
    VoiceChannelDeleted = "Player-VoiceChannelDeleted",
    /**
     * The player was destroyed because it left the voice channel.
     */
    VoiceChannelLeft = "Player-VoiceChannelLeft",
    /**
     * The player was destroyed because it failed to reconnect.
     */
    ReconnectFailed = "Player-ReconnectFailed",
    /**
     * The player was destroyed because a track threw an error and `onError.autoDestroy` is enabled.
     */
    TrackError = "Player-TrackError",
}

/**
 * The client data for the manager.
 */
export interface ClientInfo extends Record<string | number | symbol, unknown> {
    /**
     * The id of the client.
     * @type {string}
     */
    id: string;
    /**
     * The username of the client.
     * @type {string}
     */
    username?: string;
}

/**
 * Gateway send payload.
 */
export interface GatewaySendPayload {
    /**
     * Payload op code.
     * @type {number}
     */
    op: number;
    /**
     * Payload data.
     * @type {GatewayPayload}
     */
    d: GatewayPayload;
}

/**
 * Gateway payload.
 */
export interface GatewayPayload {
    /**
     * Payload guild id.
     * @type {string}
     */
    guild_id: string;
    /**
     * Payload channel id.
     * @type {string | null}
     */
    channel_id: string | null;
    /**
     * Payload self mute.
     * @type {boolean}
     */
    self_mute: boolean;
    /**
     * Payload self deafen.
     * @type {boolean}
     */
    self_deaf: boolean;
}

/**
 * The options for the manager.
 */
export interface HoshimiOptions {
    /**
     *
     * Send the payload to discord.
     * @param {string} guildId The guild id to send the payload to.
     * @param {GatewaySendPayload} payload The payload to send.
     */
    sendPayload(guildId: string, payload: GatewaySendPayload): Awaitable<void>;
    /**
     * The nodes to use.
     * @type {NodeOptions[]}
     */
    nodes: NodeOptions[];
    /**
     * The client data to use.
     * @type {ClientInfo}
     */
    client?: Partial<ClientInfo>;
    /**
     * The default search source to use.
     * @type {SearchSources}
     * @default SearchSources.Youtube
     */
    defaultSearchSource?: SearchSource;
    /**
     * Called for each request and each message of a node, to count and time them with any metrics library.
     * @param {HoshimiMetric} metric What happened, and how long it took.
     */
    onMetric?(metric: HoshimiMetric): void;
    /**
     * The links that can be searched, for example to keep users from making the node open internal addresses.
     * @type {UrlFilterOptions | undefined}
     */
    urlFilter?: UrlFilterOptions;
    /**
     * Keeps search results, so a repeated search does not reach the node.
     * @type {SearchCacheOptions | undefined}
     */
    searchCache?: SearchCacheOptions;
    /**
     * The queue options to use.
     * @type {HoshimiQueueOptions}
     */
    queueOptions?: HoshimiQueueOptions;
    /**
     * The node options to use.
     * @type {HoshimiNodeOptions}
     */
    nodeOptions?: HoshimiNodeOptions;
    /**
     * The rest options to use.
     * @type {HoshimiRestOptions}
     */
    restOptions?: HoshimiRestOptions;
    /**
     * The player options to use.
     * @type {HoshimiPlayerOptions}
     */
    playerOptions?: HoshimiPlayerOptions;
}

/**
 * The events for the manager.
 */
export interface HoshimiEvents {
    /**
     * Emitted when the manager emits a debug message.
     * @param {DebugLevels} level The debug level of the message.
     * @param {string} message The message that was emitted.
     */
    debug: [level: DebugLevels, message: string];
    /**
     * Emitted when the manager emits an error.
     * @param {Error | unknown} error The error that was emitted.
     */
    error: [error: Error | unknown];

    /**
     * Emitted when the node gives a response.
     * @param {NodeStructure} node The node that emitted the event.
     * @param {LavalinkEventPayload} message The message that was received.
     */
    nodeRaw: [node: NodeStructure, message: LavalinkEventPayload];
    /**
     * Emitted when the node gives an error.
     * @param {NodeStructure} node The node that emitted the event.
     * @param {Error | unknown} error The error that was received.
     */
    nodeError: [node: NodeStructure, error: Error | unknown];
    /**
     * Emitted when the node is ready.
     * @param {NodeStructure} node The node that emitted the event.
     * @param {number} retries The number of retries after the node was ready.
     * @param {Ready} payload The payload of the event.
     */
    nodeReady: [node: NodeStructure, retries: number, payload: Ready];
    /**
     * Emitted when the node is disconnected.
     * @param {NodeStructure} node The node that was disconnected.
     */
    nodeDisconnect: [node: NodeStructure];
    /**
     * Emitted when the node reconnects.
     * @param {NodeStructure} node The node that was reconnected.
     * @param {number} retriesLeft The number of retries left.
     * @param {number} delay The delay before the next retry.
     */
    nodeReconnecting: [node: NodeStructure, retriesLeft: number, delay: number];
    /**
     * Emitted when the node is destroyed.
     * @param {NodeStructure} node The node that was destroyed.
     * @param {NodeDestroyInfo} options The options for the destroy.
     */
    nodeDestroy: [node: NodeStructure, destroy: NodeDestroyInfo];
    /**
     * Emitted when the node is resumed.
     * @param {NodeStructure} node The node that was resumed.
     * @param {LavalinkPlayer[]} players The players that were resumed.
     * @param {Ready} payload The payload of the event.
     */
    nodeResumed: [node: NodeStructure, players: LavalinkPlayer[], payload: Ready];
    /**
     * Emitted when the node is created.
     * @param {NodeStructure} node The node that was created.
     */
    nodeCreate: [node: NodeStructure];

    /**
     * Emitted when the player is created.
     * @param {PlayerStructure} player The player that was created.
     */
    playerCreate: [player: PlayerStructure];
    /**
     * Emitted when the player updates.
     * @param {PlayerStructure} newPlayer The new player.
     * @param {PlayerJSON} oldPlayer The old player.
     */
    playerUpdate: [newPlayer: PlayerStructure, oldPlayer: PlayerJSON, payload: PlayerUpdate];
    /**
     * Emitted when the player is destroyed.
     * @param {PlayerStructure} player The player that was destroyed.
     * @param {Hint<DestroyReasons>} reason The reason for the destroy.
     */
    playerDestroy: [player: PlayerStructure, reason: Hint<DestroyReasons>];
    /**
     * Emitted when the player has an error.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {Error | unknown} error The error that was emitted.
     */
    playerError: [player: PlayerStructure, error: Error | unknown];
    /**
     * Emitted when the player is paused.
     * @param {PlayerStructure} player The player that was paused.
     * @param {TrackStructure | null} track The track that was paused.
     */
    playerPaused: [player: PlayerStructure, track: TrackStructure | null];
    /**
     * Emitted when the player is resumed.
     * @param {PlayerStructure} player The player that was resumed.
     * @param {TrackStructure | null} track The track that was resumed.
     */
    playerResumed: [player: PlayerStructure, track: TrackStructure | null];
    /**
     * Emitted when the player should be playing but its position stopped moving. Needs `onStall.threshold`.
     * @param {PlayerStructure} player The player that stalled.
     * @param {TrackStructure} track The track that stalled.
     * @param {number} position The position it stalled at.
     */
    playerStalled: [player: PlayerStructure, track: TrackStructure, position: number];
    /**
     * Emitted once when the player leaves its voice channel, on its own or because the bot was kicked. Not
     * emitted while `onDisconnect.autoReconnect` brings it back.
     * @param {PlayerStructure} player The player that was disconnected.
     * @param {string} oldChannelId The voice channel id the player was in.
     */
    playerDisconnect: [player: PlayerStructure, oldChannelId: string];
    /**
     * Emitted when the player is moved to a different voice channel.
     * @param {PlayerStructure} player The player that was moved.
     * @param {string} oldChannelId The voice channel id the player was moved from.
     * @param {string} newChannelId The voice channel id the player was moved to.
     */
    playerMove: [player: PlayerStructure, oldChannelId: string, newChannelId: string];

    /**
     * Emitted when a track starts playing.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that was started.
     * @param {TrackStartEvent} payload The payload of the event.
     */
    trackStart: [player: PlayerStructure, track: TrackStructure | null, payload: TrackStartEvent];
    /**
     * Emitted when a track ends.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that ended.
     * @param {TrackEndEvent} payload The payload of the event.
     */
    trackEnd: [player: PlayerStructure, track: TrackStructure | null, payload: TrackEndEvent];
    /**
     * Emitted when the track is stuck.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that was stuck.
     * @param {TrackStuckEvent} payload The payload of the event.
     */
    trackStuck: [player: PlayerStructure, track: TrackStructure | null, payload: TrackStuckEvent];
    /**
     * Emitted when a track is errored.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that was errored.
     * @param {TrackExceptionEvent} payload The payload of the event.
     */
    trackError: [player: PlayerStructure, track: TrackStructure | null, payload: TrackExceptionEvent];

    /**
     * Emitted when lyrics are found.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that was found.
     * @param {LyricsFoundEvent} payload The lyrics that were found.
     */
    lyricsFound: [player: PlayerStructure, track: TrackStructure | null, payload: LyricsFoundEvent];
    /**
     * Emitted when lyrics are not found.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that was not found.
     * @param {LyricsNotFoundEvent} payload The lyrics that were not found.
     */
    lyricsNotFound: [player: PlayerStructure, track: TrackStructure | null, payload: LyricsNotFoundEvent];
    /**
     * Emitted when a line of lyrics is updated.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The track that was updated.
     * @param {LyricsLineEvent} payload The lyrics that were updated.
     */
    lyricsLine: [player: PlayerStructure, track: TrackStructure | null, payload: LyricsLineEvent];
    /**
     * Emitted when the segments to skip of a track are loaded.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The current track.
     * @param {SegmentsLoadedEvent} payload The payload of the event.
     */
    segmentsLoaded: [player: PlayerStructure, track: TrackStructure | null, payload: SegmentsLoadedEvent];
    /**
     * Emitted when a segment of a track is skipped.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The current track.
     * @param {SegmentSkippedEvent} payload The payload of the event.
     */
    segmentSkipped: [player: PlayerStructure, track: TrackStructure | null, payload: SegmentSkippedEvent];
    /**
     * Emitted when the chapters of a track are loaded.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The current track.
     * @param {ChaptersLoadedEvent} payload The payload of the event.
     */
    chaptersLoaded: [player: PlayerStructure, track: TrackStructure | null, payload: ChaptersLoadedEvent];
    /**
     * Emitted when a chapter of a track starts.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {TrackStructure | null} track The current track.
     * @param {ChapterStartedEvent} payload The payload of the event.
     */
    chapterStarted: [player: PlayerStructure, track: TrackStructure | null, payload: ChapterStartedEvent];

    /**
     * Emitted when the queue ends.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {QueueStructure} queue The queue that ended.
     */
    queueEnd: [player: PlayerStructure, queue: QueueStructure];
    /**
     * Emitted when the queue updates.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {QueueStructure} queue The queue that updated.
     */
    queueUpdate: [player: PlayerStructure, queue: QueueStructure];

    /**
     * Emitted when the socket is closed.
     * @param {PlayerStructure} player The player that emitted the event.
     * @param {WebSocketClosedEvent} payload The payload of the event.
     */
    socketClosed: [player: PlayerStructure, payload: WebSocketClosedEvent];
}

/**
 * The manager search result.
 */
export interface QueryResult {
    /**
     * The load type of the search result.
     * @type {LoadType}
     */
    loadType: LoadType;
    /**
     * The playlist of the search result.
     * @type {Playlist | null}
     */
    playlist: Playlist | null;
    /**
     * The exception of the search result.
     * @type {Exception | null}
     */
    exception: Exception | null;
    /**
     * The tracks of the search result.
     * @type {TrackStructure[]}
     */
    tracks: TrackStructure[];
    /**
     * The plugin info of the search result.
     * @type {PluginInfo | null}
     */
    pluginInfo: PluginInfo | null;
}

/**
 * Where search results are kept.
 */
export interface SearchCacheStorage {
    /**
     * Get a result that has not expired.
     * @param {string} key The key of the search.
     * @returns {Awaitable<LavalinkSearchResponse | undefined>} The result, if there is one.
     */
    get(key: string): Awaitable<LavalinkSearchResponse | undefined>;
    /**
     * Keep a result.
     * @param {string} key The key of the search.
     * @param {LavalinkSearchResponse} value The result, safe to store as JSON.
     * @param {number} ttl How long to keep it in milliseconds.
     * @returns {Awaitable<unknown>}
     */
    set(key: string, value: LavalinkSearchResponse, ttl: number): Awaitable<unknown>;
}

/**
 * The options for keeping search results. Empty results and errors are not kept.
 */
export interface SearchCacheOptions {
    /**
     * How long a result is kept in milliseconds. Set to 0 to disable.
     * @type {number | undefined}
     * @default 0
     */
    ttl?: number;
    /**
     * The amount of results kept in memory. A custom storage has its own limit.
     * @type {number | undefined}
     * @default 100
     */
    maxSize?: number;
    /**
     * Where the results are kept, the memory by default.
     * @type {SearchCacheStorage | undefined}
     */
    storage?: SearchCacheStorage;
}

/**
 * The options for refusing links. A string matches a host and its subdomains, a regular expression the whole link.
 * Only the link in the query is checked: not where it redirects to, nor the tracks that are played directly.
 */
export interface UrlFilterOptions {
    /**
     * The links to allow. Every other link is refused, unless the list is empty.
     * @type {(string | RegExp)[] | undefined}
     * @default []
     */
    allow?: (string | RegExp)[];
    /**
     * The links to refuse, even if they are allowed above.
     * @type {(string | RegExp)[] | undefined}
     * @default []
     */
    block?: (string | RegExp)[];
}

/**
 * A request that was sent to a node.
 */
export interface RequestMetric {
    /**
     * The type of the metric.
     * @type {MetricTypes.Request}
     */
    type: MetricTypes.Request;
    /**
     * The id of the node.
     * @type {string}
     */
    node: string;
    /**
     * The method of the request.
     * @type {HttpMethods}
     */
    method: HttpMethods;
    /**
     * The route of the request, with names in place of the session and guild ids.
     * @type {string}
     */
    route: string;
    /**
     * The status of the answer, or null when the node did not answer.
     * @type {number | null}
     */
    status: number | null;
    /**
     * How long the node took to answer in milliseconds.
     * @type {number}
     */
    duration: number;
}

/**
 * A message that was received from a node.
 */
export interface MessageMetric {
    /**
     * The type of the metric.
     * @type {MetricTypes.Message}
     */
    type: MetricTypes.Message;
    /**
     * The id of the node.
     * @type {string}
     */
    node: string;
    /**
     * The operation code of the message.
     * @type {OpCodes}
     */
    op: OpCodes;
    /**
     * The type of the player event, when it is one.
     * @type {string | undefined}
     */
    event?: string;
    /**
     * How long it took to handle in milliseconds, with the wait for earlier events of the player.
     * @type {number}
     */
    duration: number;
}

/**
 * What the `onMetric` option is called with.
 */
export type HoshimiMetric = RequestMetric | MessageMetric;

/**
 * The query options.
 */
export interface SearchOptions extends SearchQuery {
    /**
     * The requester of the query.
     * @type {TrackRequester | null}
     */
    requester: TrackRequester | null;
    /**
     * The node or the node id to make the query.
     * @type {NodeIdentifier}
     */
    node?: NodeIdentifier;
}

/**
 * The channel deleted data packet.
 */
export interface ChannelDelete {
    /**
     * Guild id
     * @type {string}
     */
    guild_id: string;
    /**
     * Channel id
     * @type {string}
     */
    id: string;
}

/**
 * The voice state packet.
 */
export interface VoiceState {
    /**
     * The op code for the voice state.
     * @type {string}
     */
    op: "voiceUpdate";
    /**
     * The guild id of the voice state.
     * @type {string}
     */
    guildId: string;
    /**
     * The voice state event.
     * @type {VoiceServer}
     */
    event: VoiceServer;
    /**
     * The guild id of the voice state.
     * @type {string}
     */
    guild_id: string;
    /**
     * The user id of the voice state.
     * @type {string}
     */
    user_id: string;
    /**
     * The session id of the voice state.
     * @type {string}
     */
    session_id: string;
    /**
     * The channel id of the voice state.
     * @type {string}
     */
    channel_id: string;
    /**
     * The server mute status of the voice state.
     * @type {boolean}
     */
    mute: boolean;
    /**
     * The server deaf status of the voice state.
     * @type {boolean}
     */
    deaf: boolean;
    /**
     * The self deaf status of the voice state.
     * @type {boolean}
     */
    self_deaf: boolean;
    /**
     * The self mute status of the voice state.
     * @type {boolean}
     */
    self_mute: boolean;
    /**
     * The self video status of the voice state.
     * @type {boolean}
     */
    self_video: boolean;
    /**
     * The self stream status of the voice state.
     * @type {boolean}
     */
    self_stream: boolean;
    /**
     * Whatetever the user is requesting to speak in a stage channel.
     * @type {boolean}
     */
    request_to_speak_timestamp: boolean;
    /**
     * The suppress status of the voice state stage channel.
     * @type {boolean}
     */
    suppress: boolean;
}

/**
 * The voice server packet.
 */
export interface VoiceServer {
    /**
     * The voice server token.
     * @type {string}
     */
    token: string;
    /**
     * The voice server guild id.
     * @type {string}
     */
    guild_id: string;
    /**
     * The voice server endpoint.
     * @description Null while Discord reallocates the guild's voice server; a fresh update with a real endpoint follows.
     * @type {string | null}
     */
    endpoint: string | null;
}

/**
 * The voice packet.
 */
export interface VoicePacket {
    /**
     * The packet type.
     * @type {string}
     */
    t: "VOICE_SERVER_UPDATE" | "VOICE_STATE_UPDATE";
    /**
     * The packet data.
     * @type {VoiceState | VoiceServer}
     */
    d: VoiceState | VoiceServer;
}

/**
 * The channel delete packet.
 */
export interface ChannelDeletePacket {
    /**
     * The packet type
     * @type {string}
     */
    t: "CHANNEL_DELETE";
    /**
     * The packet data.
     * @type {ChannelDelete}
     */
    d: ChannelDelete;
}

/**
 * Make a function awaitable by returning a promise or the value.
 */
export type Awaitable<T> = Promise<T> | T;

/**
 * Create a type that infers the value of a key from an object.
 */
export type Inferable<T, K extends string, D = unknown> = T extends { [key in K]: infer R } ? R : D;

/**
 * Create a type that infers the value of a key from an object.
 */
export type Omit<T, K extends keyof T> = Pick<T, Exclude<keyof T, K>>;

/**
 * Create a type that can be a rest or an array.
 */
export type RestOrArray<T> = T[] | [T[]];

/**
 * Conditional type to check if T is true, then A, else B or A | null.
 */
export type If<T extends boolean, A, B = null> = T extends true ? A : B extends null ? A | null : B;

/**
 * A hint type that can be either the type or a string.
 */
export type Hint<T> = T | (string & {});

/**
 * Make a type required.
 */
export type PickRequired<T, K extends keyof T> = {
    [P in K]-?: T[P];
} & Omit<T, K>;

/**
 * Make a type nullable.
 */
export type PickNullable<T, K extends keyof T> = {
    [P in K]: T[P] | null;
} & Omit<T, K>;

/**
 * Make a type nullable.
 */
export type Nullable<T> = {
    [P in keyof T]: T[P] | null;
};

/**
 * The type to prettify the object.
 */
export type Prettify<T> = {
    [K in keyof T]: T[K];
} & {};

/**
 * Make a type required.
 */
export type DeepRequired<T> = T extends (...args: any[]) => any
    ? T
    : T extends any[]
      ? T
      : T extends Date | RegExp | string | number | boolean
        ? T
        : T extends object
          ? { [K in keyof T]-?: DeepRequired<T[K]> }
          : T;

/**
 * The required options for the manager.
 */
export type RequiredHoshimiOptions = DeepRequired<HoshimiOptions>;

/**
 * The default queue options. The storage is the only option without a default value: an instance there
 * would be shared by every manager, so each one creates its own instead.
 */
export interface DefaultHoshimiQueueOptions extends Omit<RequiredHoshimiOptions["queueOptions"], "storage"> {
    /**
     * The storage manager to use for the queue.
     * @type {QueueStorageAdapter | undefined}
     */
    storage: HoshimiQueueOptions["storage"];
}

/**
 * The default node options. Without a session store, sessions are not kept.
 */
export interface DefaultHoshimiNodeOptions extends Omit<RequiredHoshimiOptions["nodeOptions"], "sessionOptions"> {
    /**
     * The default session options.
     * @type {NodeSessionOptions}
     */
    sessionOptions: Omit<RequiredHoshimiOptions["nodeOptions"]["sessionOptions"], "store"> & Pick<NodeSessionOptions, "store">;
}

/**
 * The default options for the manager.
 */
export interface DefaultHoshimiOptions extends Omit<RequiredHoshimiOptions, "queueOptions" | "nodeOptions" | "searchCache"> {
    /**
     * The default node options.
     * @type {DefaultHoshimiNodeOptions}
     */
    nodeOptions: DefaultHoshimiNodeOptions;
    /**
     * The default search cache options.
     * @type {SearchCacheOptions}
     */
    searchCache: SearchCacheOptions;
    /**
     * The default queue options.
     * @type {DefaultHoshimiQueueOptions}
     */
    queueOptions: DefaultHoshimiQueueOptions;
}

/**
 * The required options for the node.
 */
export type RequiredHoshimiNodeOptions = DeepRequired<NodeOptions>;

/**
 * A node identifier can be either a string or a node structure.
 */
export type NodeIdentifier = NodeStructure | string;

/**
 * Custom structures for Hoshimi.
 */
export interface CustomizableStructures {}
