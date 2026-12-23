import { randomUUID } from "node:crypto";
import { DebugLevels, DestroyReasons, EventNames, type NodeIdentifier, type QueryResult, type SearchOptions } from "../../types/Manager";
import { type LyricsResult, type SourceName, State } from "../../types/Node";
import {
    type DestroyOptions,
    type LavalinkPlayerVoice,
    type LavalinkPlayOptions,
    LoopMode,
    type LyricsMethods,
    type PlayerJSON,
    type PlayerOptions,
    type PlayerSnapshot,
    type PlayOptions,
    type SkipOptions,
    type StopOptions,
} from "../../types/Player";
import { HttpStatusCodes, type LavalinkPlayer, type UpdatePlayerInfo } from "../../types/Rest";
import {
    type NodeStructure,
    type PlayerVoiceStateStructure,
    type QueueStructure,
    Structures,
    type TrackStructure,
} from "../../types/Structures";
import type { PromiseWithResolvers } from "../../types/Utility";
import { LoopValues } from "../../util/constants";
import { isTakenOver } from "../../util/events/player";
import { endedTracks, type PlayAttempt, startPlayAttempt } from "../../util/functions/player";
import { createResolver } from "../../util/functions/utils";
import { Validations } from "../../util/functions/validations";
import { PlayerError, RestError } from "../Errors";
import type { Hoshimi } from "../Hoshimi";
import type { PlayerStorageAdapter } from "../storage/adapters/PlayerAdapter";
import type { TrackResolvableStructure } from "../Track";
import type { FilterManager } from "./filters/Manager";
import { SponsorBlock } from "./SponsorBlock";
import type { NullableVoiceChannelUpdate } from "./Voice";

/**
 * The nodes each player is being removed from.
 * @type {WeakMap<Player, Map<NodeStructure, Promise<void>>>}
 */
const removals: WeakMap<Player, Map<NodeStructure, Promise<void>>> = new WeakMap();

/**
 *
 * Remove the player from a node, keeping track of it so nothing is sent there meanwhile.
 * @param {Player} this The player to remove.
 * @param {NodeStructure} node The node to remove the player from.
 * @returns {Promise<void>}
 */
async function removeFrom(this: Player, node: NodeStructure): Promise<void> {
    const pending: Map<NodeStructure, Promise<void>> = removals.get(this) ?? new Map();
    removals.set(this, pending);

    const removal: Promise<void> = node.destroyPlayer(this.guildId);
    pending.set(node, removal);

    try {
        await removal;
    } finally {
        if (pending.get(node) === removal) pending.delete(node);
    }
}

/**
 *
 * Wait until the player is not being removed from its node anymore. Requests can arrive in another order
 * than they were sent, so an update sent before that could be removed with the player.
 * @param {Player} this The player to wait for.
 * @returns {Promise<void>}
 */
async function waitForRemoval(this: Player): Promise<void> {
    let removal: Promise<void> | undefined = removals.get(this)?.get(this.node);

    while (removal) {
        // Whoever started the removal handles its error.
        await removal.catch((): void => {});
        removal = removals.get(this)?.get(this.node);
    }
}

/**
 *
 * Send an update to the node of the player, unless the player was destroyed.
 * @param {Player} this The player to update.
 * @param {(node: NodeStructure) => Promise<LavalinkPlayer | null>} update The request to send.
 * @returns {Promise<LavalinkPlayer | null>} The updated player, or null when there is none.
 */
async function sendUpdate(this: Player, update: (node: NodeStructure) => Promise<LavalinkPlayer | null>): Promise<LavalinkPlayer | null> {
    if (removals.get(this)?.has(this.node)) await waitForRemoval.call(this);

    // An update for a destroyed player would create it again on the node, where nothing removes it.
    if (this.destroyed) {
        this.manager.debug(DebugLevels.Player, `[Player] -> [Update] Skipped the update of a destroyed player for guild: ${this.guildId}`);
        return null;
    }

    const { node } = this;
    const player: LavalinkPlayer | null = await update(node);

    // The player was destroyed or moved while the node answered, so the update created it there again. The
    // guild can already have another player, which only counts when it uses this node.
    if (this.manager.playerManager.get(this.guildId)?.node !== node) await removeFrom.call(this, node);

    return player;
}

/**
 * Class representing a Hoshimi player.
 * @class Player
 */
export class Player {
    /**
     * Promise of the destroying player.
     * @type {PromiseWithResolvers<void>["promise"] | null}
     */
    private destroyPromise: PromiseWithResolvers<void>["promise"] | null = null;

    /**
     * The data for the player.
     * @type {PlayerStorageAdapter}
     * @readonly
     */
    readonly data: PlayerStorageAdapter;

    /**
     * The options for the player.
     * @type {PlayerOptions}
     * @readonly
     */
    readonly options: PlayerOptions;

    /**
     * The manager for the player.
     * @type {Hoshimi}
     * @readonly
     */
    readonly manager: Hoshimi;

    /**
     * The queue for the player.
     * @type {Queue}
     * @readonly
     */
    readonly queue: QueueStructure;

    /**
     * The filter manager for the player.
     * @type {FilterManager}
     * @readonly
     */
    readonly filterManager: FilterManager;

    /**
     * The node for the player.
     * @type {NodeStructure}
     */
    public node: NodeStructure;

    /**
     * Check if the player is self deafened.
     * @type {boolean}
     */
    public selfDeaf: boolean = false;

    /**
     * Check if the player is self muted.
     * @type {boolean}
     */
    public selfMute: boolean = false;

    /**
     * Loop mode of the player.
     * @type {LoopMode}
     * @default LoopMode.Off
     */
    public loop: LoopMode = LoopMode.Off;

    /**
     * Check if the player is playing.
     * @type {boolean}
     * @default false
     */
    public playing: boolean = false;

    /**
     * Check if the player is paused.
     * @type {boolean}
     * @default false
     */
    public paused: boolean = false;

    /**
     * Check if the player is connected.
     * @type {boolean}
     * @default false
     */
    public connected: boolean = false;

    /**
     * Check if the player is destroyed.
     * @type {boolean}
     */
    public get destroyed(): boolean {
        return this.destroyPromise != null || this.manager.playerManager.get(this.guildId) !== this;
    }

    /**
     * Volume of the player.
     * @type {number}
     * @default 100
     */
    public volume: number = 100;

    /**
     * Guild id of the player.
     * @type {string}
     */
    public guildId: string;

    /**
     * Voice channel id of the player.
     * @type {string | undefined}
     */
    public voiceId: string | undefined = undefined;

    /**
     * Text channel id of the player.
     * @type {string | undefined}
     */
    public textId: string | undefined = undefined;

    /**
     * The ping of the player.
     * @type {number}
     */
    public ping: number = 0;

    /**
     * The timestamp when the player was created.
     * @type {number}
     */
    public createdTimestamp: number = 0;

    /**
     * The last position received from Lavalink.
     * @type {number}
     */
    public lastPosition: number = 0;

    /**
     * The timestamp when the last position change update happened.
     * @type {number | null}
     */
    public lastPositionUpdate: number | null = null;

    /**
     * The current calculated position of the player.
     * @type {number}
     * @readonly
     */
    public get position(): number {
        return this.lastPosition + (this.lastPositionUpdate ? Date.now() - this.lastPositionUpdate : 0);
    }

    /**
     * The voice connection details.
     * @type {PlayerVoiceStateStructure}
     */
    public readonly voice: PlayerVoiceStateStructure;

    /**
     *
     * Create a new player.
     * @param {Hoshimi} manager The manager for the player.
     * @param {PlayerOptions} options The options for the player.
     * @example
     * ```ts
     * const player = Structures.Player(manager, {
     * 	guildId: "guildId",
     * 	voiceId: "voiceId",
     * 	textId: "textId",
     * 	selfDeaf: true,
     * 	selfMute: false,
     * 	volume: 100,
     * });
     *
     * console.log(player.guildId); // guildId
     * console.log(player.voiceId); // voiceId
     * console.log(player.textId); // textId
     */
    constructor(manager: Hoshimi, options: PlayerOptions) {
        this.manager = manager;
        this.options = options;

        this.guildId = options.guildId;
        this.voiceId = options.voiceId;

        this.selfDeaf = options.selfDeaf ?? true;
        this.selfMute = options.selfMute ?? false;
        this.volume = options.volume ?? 100;
        this.textId = options.textId;

        const node: NodeStructure | undefined =
            typeof this.options.node === "string" ? this.manager.nodeManager.get(this.options.node) : this.options.node;

        this.node = node && !node.draining ? node : this.manager.nodeManager.getLeastUsed(undefined, options.region);

        Validations.validatePlayerOptions(this.options);

        this.data = Structures.PlayerStorageAdapter(this.guildId);
        this.queue = Structures.Queue(this);
        this.filterManager = Structures.FilterManager(this);
        this.voice = Structures.PlayerVoiceState(this);
    }

    /**
     * The lyrics methods for the player.
     * @type {LyricsMethods}
     * @readonly
     */
    readonly lyrics: LyricsMethods = {
        subscribe: (skipSource): Promise<void> => this.node.lyricsManager.subscribe(this.guildId, skipSource),
        unsubscribe: (): Promise<void> => this.node.lyricsManager.unsubscribe(this.guildId),
        current: (skipSource): Promise<LyricsResult | null> => this.node.lyricsManager.current(this.guildId, skipSource),
        get: (track, skipSource): Promise<LyricsResult | null> => this.node.lyricsManager.get(track, skipSource),
    };

    /**
     * The segments the SponsorBlock plugin skips for the player.
     * @type {SponsorBlock}
     * @readonly
     */
    public get sponsorBlock(): SponsorBlock {
        return new SponsorBlock(this);
    }

    /**
     *
     * Check if the player is currently playing a track.
     * @returns {boolean} Whether the player is currently playing a track.
     */
    public isPlaying(): boolean {
        return this.playing && !this.paused;
    }

    /**
     * Check if the player is currently paused.
     * @returns {boolean} Whether the player is currently paused.
     */
    public isPaused(): boolean {
        return !this.playing && this.paused;
    }

    /**
     * Check if the player is currently idle.
     * @returns {boolean} Whether the player is currently idle.
     */
    public isIdle(): boolean {
        return !this.playing && !this.paused;
    }

    /**
     *
     * Search for a track or playlist.
     * @param {SearchOptions} options The options for the search.
     * @returns {Promise<QueryResult>} The search result.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * const result = await player.search({
     * 	query: "track name",
     * 	source: SearchSource.Youtube,
     * 	requester: {},
     * });
     *
     * console.log(result) // the search result
     * ```
     */
    public search(options: SearchOptions): Promise<QueryResult> {
        return this.manager.search({
            ...options,
            node: this.node,
        });
    }

    /**
     * Connect the player to the voice channel.
     * @returns {Promise<this>} The player instance.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.connect();
     * ```
     */
    public async connect(): Promise<this> {
        await this.voice.connect();
        return this;
    }

    /**
     *
     * Disconnect the player from the voice channel.
     * @returns {Promise<this>} The player instance.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.disconnect();
     * ```
     */
    public async disconnect(): Promise<this> {
        await this.voice.disconnect();
        return this;
    }

    /**
     *
     * Play a track in the player.
     * @param {Partial<PlayOptions>} [options] The options to play the track.
     * @returns {Promise<void>}
     * @throws {PlayerError} If there are no tracks to play.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     *
     * player.play({
     * 	track: track,
     * 	noReplace: true,
     * });
     * ```
     */
    public async play(options: Partial<PlayOptions> = {}): Promise<void> {
        if (typeof options !== "object") throw new PlayerError("The play options must be an object.");

        const attempt: PlayAttempt = startPlayAttempt(this);

        const lastStop: unknown = await this.data.get("internal_lastStop");

        // A new playback supersedes a stop still waiting to be read, so a stop never outlives the track it
        // was meant for.
        await this.data.delete("internal_stopPlaying");
        await this.data.delete("internal_stuck");

        const next: TrackResolvableStructure | null = options.track ? null : await this.queue.shift();
        const current: TrackStructure | null = await this.queue.utils.build(options.track ?? next);

        // Resolving the track can take a while, and a stop() made meanwhile is the newer command.
        if (lastStop !== (await this.data.get("internal_lastStop"))) {
            // The end of this one was already handled, so nothing else would clear it.
            if (this.queue.current && endedTracks.has(this.queue.current)) this.queue.current = null;

            if (next) await this.queue.unshift(next);
            else await this.queue.utils.save();

            this.manager.debug(DebugLevels.Player, `[Player] -> [Play] The player was stopped before the track started: ${this.guildId}`);
            return;
        }

        this.queue.current = current;

        if (!this.queue.current) throw new PlayerError("No track to play.");

        endedTracks.delete(this.queue.current);

        this.queue.current.userData = {
            requester: this.queue.current.requester,
            ...(options.track?.userData ?? {}),
            ...(this.queue.current.userData ?? {}),
        };

        this.manager.debug(DebugLevels.Player, `[Player] -> [Play] A new track is playing: ${this.queue.current.info.title ?? "Unknown"}`);

        // Reset position to start when playing a new track (unless a specific position is provided)
        const position: number = options.position ?? 0;

        this.lastPosition = position;
        this.lastPositionUpdate = Date.now();

        // `noReplace` is a query parameter, not a player field, so it stays out of the body; `track` is
        // rebuilt below from the resolved current track.
        const { noReplace, track: _, ...playerOptions } = options;

        const remote: LavalinkPlayer | null = await this.updatePlayer({
            noReplace,
            playerOptions: {
                ...playerOptions,
                position,
                track: {
                    encoded: this.queue.current.encoded,
                    userData: this.queue.current.userData,
                },
            },
        });

        attempt.isAccepted = true;

        // The node ignores the request when it already has a track, and stays paused if it was.
        if (noReplace && remote?.paused) {
            this.paused = true;
            this.playing = false;
        }

        await this.queue.utils.save();

        return;
    }

    /**
     * Stop the player from playing.
     * @description Without destroying, the current track stops and nothing else starts: not the next track,
     * the loop or the autoplay. The queue is kept unless `clearQueue` is set, so `play()` resumes from the
     * next track. To move on to the next track instead, use {@link Player.skip}.
     * @param {Partial<StopOptions>} [options] The options for stopping the player.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * // Stop and destroy the player (default)
     * const player = manager.playerManager.get("guildId");
     * await player.stop();
     *
     * // Stop without destroying, keeping the queue for a later play()
     * await player.stop({ destroy: false });
     *
     * // Stop without destroying, only clear queue
     * await player.stop({ destroy: false, clearQueue: true });
     *
     * // Stop and leave voice channel
     * await player.stop({ destroy: false, leaveVoice: true });
     * ```
     */
    public async stop(options: Partial<StopOptions> = {}): Promise<void> {
        const { destroy = true, clearQueue = false, leaveVoice = false } = options;

        // Set before anything else, so a play() still resolving its track can tell that it was stopped.
        await this.data.set("internal_lastStop", randomUUID());

        if (clearQueue) await this.queue.clear();

        // Set before the request: the node can report the TrackEnd while it is still answering. Also set with
        // nothing playing, since a handler still ending the previous track (the autoplay search, a save)
        // reads it before it plays anything. Whatever reads it clears it, and so does the next play().
        await this.data.set("internal_stopPlaying", true);
        await sendUpdate.call(this, (node): Promise<LavalinkPlayer | null> => node.stopPlayer(this.guildId));

        if (destroy) await this.destroy({ reason: DestroyReasons.Stop });
        if (leaveVoice) await this.voice.disconnect();

        this.manager.debug(DebugLevels.Player, `[Player] -> [Stop] Player stopped for guild: ${this.guildId}`);

        this.playing = false;
        this.paused = false;
        this.lastPosition = 0;
        this.lastPositionUpdate = null;
    }

    /**
     *
     * Play the next track in the queue.
     * @param {SkipOptions} options The options for skipping tracks.
     * @returns {Promise<void>}
     * @throws {PlayerError} If there are no tracks to skip.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.skip({ to: 2 }); // skip 2 tracks
     * player.skip(); // skip 1 track
     * ```
     */
    public async skip(options: SkipOptions = {}): Promise<void> {
        const { to = 0, throwError = true } = options;

        if (typeof throwError !== "boolean") throw new PlayerError("Skip 'throwError' option must be a boolean.");
        if (typeof to !== "number" || Number.isNaN(to) || to < 0)
            throw new PlayerError("Skip 'to' option must be a positive and valid number.");

        if (!this.queue.size) {
            this.manager.debug(DebugLevels.Player, "[Player] -> [Skip] No tracks to skip.");

            if (throwError) throw new PlayerError("No tracks to skip.");
        }

        if (to > 1) {
            if (to > this.queue.size) throw new PlayerError("Cannot skip to a track that doesn't exist.");

            await this.queue.splice(0, to - 1);
        }

        if (!this.isPlaying() && !this.queue.current) {
            // Reachable only with `throwError: false` (an empty queue already threw above). Playing
            // here would hand `play()` a null track and surface a ResolveError the caller opted out of.
            if (this.queue.isEmpty()) {
                this.manager.debug(DebugLevels.Player, `[Player] -> [Skip] Nothing left to play for guild: ${this.guildId}`);
                return;
            }

            return this.play();
        }

        this.manager.debug(DebugLevels.Player, `[Player] -> [Skip] Skipping to next track for guild: ${this.guildId}`);

        await sendUpdate.call(this, (node): Promise<LavalinkPlayer | null> => node.stopPlayer(this.guildId));
    }

    /**
     *
     * Seek to a specific position in the current track.
     * @param {number} position The position to seek to in milliseconds.
     * @returns {Promise<void>}
     * @throws {PlayerError} If the position is invalid.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.seek(30000); // seek to 30 seconds
     * ```
     */
    public async seek(position: number): Promise<void> {
        if (!this.queue.current) throw new PlayerError("No track is currently playing.");

        if (typeof position !== "number" || Number.isNaN(position)) throw new PlayerError("Position must be a number.");

        if (position < 0 || position > this.queue.current.info.length)
            position = Math.max(0, Math.min(position, this.queue.current.info.length));

        this.manager.debug(DebugLevels.Player, `[Player] -> [Seek] Seeking to ${position} for guild: ${this.guildId}`);

        this.lastPosition = position;
        this.lastPositionUpdate = Date.now();

        await this.updatePlayer({ playerOptions: { position } });
    }

    /**
     *
     * Change the node the player is connected to.
     * @param {NodeIdentifier} node The node to change to.
     * @returns {Promise<void>} A promise that resolves when the node has been changed.
     * @throws {PlayerError} If the target node is not found, not connected, or missing source managers.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.move("newNodeId");
     * ```
     */
    public async move(node: NodeIdentifier): Promise<void> {
        const id: string = typeof node === "string" ? node : node.id;
        const target: NodeStructure | undefined = this.manager.nodeManager.get(id);

        if (!target) throw new PlayerError("Target node not found.");
        if (!target.info) throw new PlayerError("Target node info not available.");

        if (target.state !== State.Connected) throw new PlayerError("Target node is not connected.");
        if (target.id === this.node.id) return;
        if (target.draining) throw new PlayerError("Target node is draining.");

        const source: NodeStructure = this.node;
        const { sessionId } = source;
        const move: string = randomUUID();

        try {
            if (this.queue.current || this.queue.size) {
                const sources: SourceName[] = [this.queue.current, ...this.queue.tracks]
                    .filter((t) => !!t)
                    .map((t): SourceName | undefined => t.info.sourceName)
                    .filter((s) => !!s);

                const missings: SourceName[] = [...new Set(sources)].filter((s): boolean => !target.info!.sourceManagers.includes(s));
                if (missings.length) throw new PlayerError(`Target node is missing source managers for: ${missings.join(", ")}`);
            }

            const current: TrackStructure | null = this.queue.current;

            const voice: LavalinkPlayerVoice | null = this.voice.toNode();
            if (!voice) throw new PlayerError("Player voice connection data is incomplete.");

            // Changed before the first await, so every command from here on reaches the new node.
            this.node = target;

            await this.data.set("internal_nodeChange", move);

            try {
                if (source.state === State.Connected) await removeFrom.call(this, source);
            } catch (error) {
                // Only a node that answers keeps the player. One that was lost, or forgot the session, has none
                // left to destroy, and the new node may already be playing what a command sent there.
                const isRefused: boolean = error instanceof RestError && error.status !== HttpStatusCodes.NotFound;

                if (isRefused && source.state === State.Connected && source.sessionId === sessionId) {
                    this.node = source;
                    throw error;
                }
            }

            await waitForRemoval.call(this);

            if (this.destroyed || (await this.data.get("internal_nodeChange")) !== move) return;

            await this.connect();

            const playerOptions: LavalinkPlayOptions = { voice: this.voice.toNode() ?? voice, volume: this.volume };

            // A play() during the move has sent its own track, and an ended track is not played again.
            if (current && !endedTracks.has(current) && !(await isTakenOver.call(this, current, "the move"))) {
                // `position`, not `lastPosition`: the latter is the last value the old node reported, up
                // to a whole update interval behind. And without `paused` the new node always resumed.
                playerOptions.position = this.position;
                playerOptions.paused = this.paused;
                playerOptions.track = {
                    encoded: current.encoded,
                    info: current.info,
                    userData: current.userData,
                    pluginInfo: current.pluginInfo,
                };
            }

            await this.updatePlayer({ playerOptions });
            await this.filterManager.apply();

            this.manager.debug(DebugLevels.Player, `[Player] -> [Move] Player moved to node: ${target.id} for guild: ${this.guildId}`);
        } finally {
            // A failed move must not leave the flag behind: the track end
            // handlers ignore the player while it is set.
            if ((await this.data.get("internal_nodeChange")) === move) await this.data.delete("internal_nodeChange");
        }
    }

    /**
     *
     * Destroy and disconnect the player.
     * @param {DestroyOptions} options The options for destroying the player.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.destroy({ reason: DestroyReasons.Stop });
     * ```
     */
    public async destroy(options: DestroyOptions = {}): Promise<void> {
        if (this.destroyed) {
            this.manager.debug(DebugLevels.Player, `[Player] -> [Destroy] Player for guild: ${this.guildId} is already being destroyed.`);

            if (!this.destroyPromise) return;

            return this.destroyPromise;
        }

        const { reason = DestroyReasons.Stop, disconnect = true } = options;
        const resolver = createResolver<void>();

        this.destroyPromise = resolver.promise;

        try {
            if (disconnect) await this.disconnect();

            await this.queue.utils.destroy();
            await this.node.destroyPlayer(this.guildId);
        } catch (error) {
            this.manager.debug(
                DebugLevels.Player,
                `[Player] -> [Destroy] Error during destroy for guild: ${this.guildId} | Error: ${(error as Error).message}`,
            );
        } finally {
            this.manager.playerManager.delete(this.guildId);
            this.manager.emit(EventNames.PlayerDestroy, this, reason);
            this.manager.debug(DebugLevels.Player, `[Player] -> [Destroy] Destroyed player for guild: ${this.guildId} | Reason: ${reason}`);
            resolver.resolve();
            this.destroyPromise = null;
        }
    }

    /**
     *
     * Pause or resume the player.
     * @param {boolean} [paused=!this.paused] Whether to pause; defaults to toggling the current state.
     * @returns {Promise<boolean>} The resulting paused state.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.setPaused();
     * ```
     */
    public async setPaused(paused: boolean = !this.paused): Promise<boolean> {
        this.manager.debug(DebugLevels.Player, `[Player] -> [Pause] Player is now ${paused} for guild: ${this.guildId}`);

        // When pausing, freeze the position where it is now, then stop the calculation. Nulling the update
        // alone made the position jump back to the last value Lavalink reported.
        if (paused) {
            this.lastPosition = this.position;
            this.lastPositionUpdate = null;
        } else {
            // When resuming, restart position calculation from current position
            this.lastPosition = this.position;
            this.lastPositionUpdate = Date.now();
        }

        await this.updatePlayer({ playerOptions: { paused } });

        if (paused) this.manager.emit(EventNames.PlayerPaused, this, this.queue.current);
        else this.manager.emit(EventNames.PlayerResumed, this, this.queue.current);

        return paused;
    }

    /**
     *
     * Set the volume of the player.
     * @param {number} volume The volume to set.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.setVolume(50); // set the volume to 50%
     * ```
     */
    public async setVolume(volume: number): Promise<void> {
        if (typeof volume !== "number" || Number.isNaN(volume) || volume < 0)
            throw new PlayerError("Volume must be a number greater than or equal to 0.");

        this.volume = Math.round(Math.max(Math.min(volume, 1000), 0));

        await this.updatePlayer({ playerOptions: { volume: this.volume } });

        this.manager.debug(DebugLevels.Player, `[Player] -> [Volume] Player volume set to ${this.volume}% for guild: ${this.guildId}`);

        return;
    }

    /**
     *
     * Save everything needed to rebuild the player with `manager.playerManager.restore()`. It can be stored as JSON.
     * @returns {PlayerSnapshot} The snapshot of the player.
     * @example
     * ```ts
     * const snapshot = player.snapshot();
     * await writeFile("player.json", JSON.stringify(snapshot));
     * ```
     */
    public snapshot(): PlayerSnapshot {
        return {
            version: 1,
            guildId: this.guildId,
            voiceId: this.voiceId ?? this.options.voiceId,
            textId: this.textId,
            selfDeaf: this.selfDeaf,
            selfMute: this.selfMute,
            volume: this.volume,
            loop: this.loop,
            paused: this.paused,
            position: this.position,
            filters: structuredClone(this.filterManager.toJSON()),
            queue: this.queue.toJSON(),
        };
    }

    /**
     *
     * Set the loop mode of the player.
     * @param {LoopMode} mode The loop mode to set.
     * @returns {this} The player instance.
     * @throws {PlayerError} If the loop mode is invalid.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.setLoop(LoopMode.Track);
     * ```
     */
    public setLoop(mode: LoopMode): this {
        if (!LoopValues.includes(mode)) throw new PlayerError(`Invalid loop mode. Valid modes are: ${LoopValues.join(", ")}`);

        this.loop = mode;
        this.manager.debug(DebugLevels.Player, `[Player] -> [Loop] Player loop mode set to ${mode} for guild: ${this.guildId}`);

        return this;
    }

    /**
     * Set the voice of the player.
     * @param {NullableVoiceChannelUpdate} options The voice state to set.
     * @returns {Promise<void>}
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * player.setVoice({ voiceId: "newVoiceId" });
     * ```
     */
    public async setVoice(options: NullableVoiceChannelUpdate = {}): Promise<void> {
        await this.voice.setState(options);
    }

    /**
     * Update the player with new data.
     * @param {NonGuildUpdatePlayerInfo} data The data to update the player with.
     * @returns {Promise<LavalinkPlayer | null>} The updated player data.
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * const updatedPlayer = await player.updatePlayer({ volume: 50 });
     * console.log(updatedPlayer); // the updated player data
     * ```
     */
    public updatePlayer(data: NonGuildUpdatePlayerInfo): Promise<LavalinkPlayer | null> {
        return sendUpdate.call(this, (node): Promise<LavalinkPlayer | null> => node.updatePlayer({ guildId: this.guildId, ...data }));
    }

    /**
     *
     * Return the player as a json object.
     * @returns {PlayerJSON}
     * @example
     * ```ts
     * const player = manager.playerManager.get("guildId");
     * const json = player.toJSON();
     * console.log(json); // the player as a json object
     * ```
     */
    public toJSON(): PlayerJSON {
        return {
            loop: this.loop,
            volume: this.volume,
            paused: this.paused,
            playing: this.playing,
            voiceId: this.voiceId,
            guildId: this.guildId,
            selfMute: this.selfMute,
            selfDeaf: this.selfDeaf,
            options: this.options,
            textId: this.textId,
            lastPosition: this.lastPosition,
            lastPositionUpdate: this.lastPositionUpdate,
            position: this.position,
            createdTimestamp: this.createdTimestamp,
            ping: this.ping,
            voice: this.voice.toJSON(),
            filters: this.filterManager.toJSON(),
            queue: this.queue.toJSON(),
            node: this.node.toJSON(),
        };
    }
}

/**
 * Type representing the update player information without guildId.
 */
type NonGuildUpdatePlayerInfo = Omit<UpdatePlayerInfo, "guildId">;

/**
 * Interface representing the customizable player storage.
 */
export interface CustomizablePlayerStorage {}
