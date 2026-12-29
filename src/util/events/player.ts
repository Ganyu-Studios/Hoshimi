import { PlayerError, ResolveError, RestError } from "../../classes/Errors";
import type { TrackResolvableStructure } from "../../classes/Track";
import { DebugLevels, DestroyReasons, EventNames } from "../../types/Manager";
import { State } from "../../types/Node";
import {
    LoopMode,
    PlayerEventType,
    type PlayerJSON,
    PlayerScope,
    type PlayerUpdate,
    type PlayOptions,
    type TrackEndEvent,
    TrackEndReason,
    type TrackExceptionEvent,
    type TrackStartEvent,
    type TrackStuckEvent,
    type WebSocketClosedEvent,
} from "../../types/Player";
import { HttpStatusCodes } from "../../types/Rest";
import type { NodeStructure, PlayerStructure, TrackStructure } from "../../types/Structures";
import { endedTracks, getPlayAttempt, isPlayerGone } from "../functions/player";
import { TrackResolution } from "../functions/track";
import { reachesLimit } from "../functions/utils";

/**
 * When the tracks of each player failed. Weakly held, so it goes with a destroyed player.
 * @type {WeakMap<PlayerStructure, number[]>}
 */
const failures: WeakMap<PlayerStructure, number[]> = new WeakMap();

/**
 *
 * Count a failed track of a player.
 * @param {PlayerStructure} this The player whose track failed.
 * @returns {boolean} True when too many tracks failed and the player has to stop.
 */
function hasFailedTooOften(this: PlayerStructure): boolean {
    const { maxAmount, threshold } = this.manager.options.playerOptions.onError.limit;

    const times: number[] = failures.get(this) ?? [];
    failures.set(this, times);

    if (!reachesLimit(times, maxAmount, threshold)) return false;

    this.manager.debug(DebugLevels.Player, `[Player] -> [Error] Too many tracks failed for guild: ${this.guildId}`);

    return true;
}

/**
 *
 * Record a track in the history, newest first.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackStructure | null} track The track to record, read by the caller before it awaits anything.
 * @returns {Promise<void>}
 */
async function addToHistory(this: PlayerStructure, track: TrackStructure | null): Promise<void> {
    if (!track) return;

    const index: number = this.queue.history.findIndex(
        ({ info }): boolean => info.identifier === track.info.identifier && info.title === track.info.title,
    );
    if (index === 0) return;
    // One that played again is the newest one again.
    if (index > 0) this.queue.history.splice(index, 1);

    this.queue.history.unshift(track);
    if (this.queue.history.length > this.manager.options.queueOptions.maxHistory!)
        this.queue.history.splice(this.manager.options.queueOptions.maxHistory!, this.queue.history.length);

    await this.queue.utils.save();

    this.manager.debug(
        DebugLevels.Player,
        `[Player] -> [Previous] The track: ${track.info.title} has been added to the previous track list.`,
    );
}

/**
 *
 * Emitted when a queue track ends.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {boolean} repeat Whether the track loop plays the ended track again.
 * @returns {Promise<void>} Yeah, this is something weird but it works.
 */
async function onEnd(this: PlayerStructure, repeat: boolean): Promise<void> {
    await addToHistory.call(this, this.queue.current);

    if (repeat && this.queue.current) await this.queue.unshift(this.queue.current);
    if (this.loop === LoopMode.Queue && this.queue.current) await this.queue.add(this.queue.current);

    // No shift here: play() is the sole place the queue advances (it shifts the next track into
    // current). onEnd only records history and applies the loop mode.

    await this.queue.utils.save();

    return;
}

/**
 *
 * Whether a command took the player over while a handler was awaiting, logging the step it skips.
 *
 * Event handlers run one at a time, but the bot's commands do not wait for them: a `play()`, `stop()` or
 * `destroy()` can land while a handler awaits the storage or the autoplay search. Read from the player's
 * own state, so it holds for a subclass too: destroyed, another current track (a `play()`), or a stop
 * waiting to be read. That stop is applied here, since its own TrackEnd may never come: the track had
 * already ended when it was sent.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackStructure | null} expected The track the handler expects to be current.
 * @param {string} step What the handler would have done, for the debug line.
 * @returns {Promise<boolean>} True when the handler has to step back.
 */
export async function isTakenOver(this: PlayerStructure, expected: TrackStructure | null, step: string): Promise<boolean> {
    if (this.destroyed || this.queue.current !== expected) {
        this.manager.debug(
            DebugLevels.Player,
            `[Player] -> [Event] Skipped ${step}: a command took the player over for guild: ${this.guildId}`,
        );
        return true;
    }

    if (!(await this.data.get("internal_stopPlaying"))) return false;

    await this.data.delete("internal_stopPlaying");

    this.playing = false;
    this.paused = false;
    this.queue.current = null;

    await this.queue.utils.save();

    this.manager.debug(DebugLevels.Player, `[Player] -> [Event] Skipped ${step}: the player was stopped for guild: ${this.guildId}`);

    return true;
}

/**
 * How many times in a row the node can fail to play a track before the player stops. It keeps a node that
 * is not working from emptying the queue.
 * @type {number}
 */
const MaxNodeFailures: number = 3;

/**
 *
 * Leave the player with nothing playing, keeping the queue.
 * @param {PlayerStructure} this The player.
 * @returns {void}
 */
function setIdle(this: PlayerStructure): void {
    this.playing = false;
    this.paused = false;
    this.queue.current = null;
}

/**
 *
 * Whether the node or the search answered that a track cannot be played. Without an answer, or from a node
 * that forgot the session, nothing is known of the track.
 * @param {unknown} error The error of the `play()`.
 * @returns {boolean} True when the track is the one to blame.
 */
function isUnplayable(error: unknown): boolean {
    if (error instanceof ResolveError) return true;
    return error instanceof RestError && error.status !== HttpStatusCodes.NotFound;
}

/**
 *
 * Play the next track of the queue, passing over the ones that cannot be played.
 * @param {PlayerStructure} this The player whose track ended.
 * @param {Partial<PlayOptions>} [options={}] The options to play it with.
 * @returns {Promise<boolean>} False when the queue ran out and nothing plays.
 * @throws {Error} If the node was lost or did not answer, the player was destroyed or given another track, or only the save failed.
 */
async function playNext(this: PlayerStructure, options: Partial<PlayOptions> = {}): Promise<boolean> {
    // A move may have just started the ended track again, which the next track has to replace.
    let noReplace: boolean = !(await this.data.get("internal_nodeChange"));
    let retried: TrackResolvableStructure | null = null;
    let nodeFailures: number = 0;

    while (retried || this.queue.size) {
        const { node } = this;
        const { sessionId } = node;
        const next: TrackResolvableStructure = retried ?? this.queue.tracks[0]!;
        const count: number = getPlayAttempt(this).count + 1;

        const isReplaced = (): boolean => getPlayAttempt(this).count > count;

        // Whatever is still current is over: it ended, or it could not be played.
        if (this.queue.current && this.queue.current !== retried) endedTracks.add(this.queue.current);

        try {
            if (retried) await this.play({ ...options, noReplace, track: retried });
            else await this.play({ ...options, noReplace });

            return true;
        } catch (error) {
            // With the track accepted, it plays: only saving the queue failed.
            if (this.destroyed || getPlayAttempt(this).isAccepted) throw error;

            const isRefused: boolean = isUnplayable(error);
            const isLost: boolean = this.node !== node || node.state !== State.Connected || node.sessionId !== sessionId;

            // Not current yet, so the move or the resume that follows would not continue it.
            const isPending: boolean = !this.queue.current || endedTracks.has(this.queue.current);

            // A request to a node that went away can fail before its socket closes, so a second one without an
            // answer is not the fault of the track. Waiting here instead would hold the events that follow.
            if (isReplaced() || isLost || (!isRefused && retried)) {
                if (isPending) {
                    if (!isReplaced()) setIdle.call(this);
                    await this.queue.unshift(next);
                }

                throw error;
            }

            if (isRefused) {
                this.manager.emit(EventNames.PlayerError, this, error);
                this.manager.debug(
                    DebugLevels.Player,
                    `[Player] -> [Next] The track: ${next.info.title} could not be played for guild: ${this.guildId}`,
                );

                if (!(error instanceof ResolveError)) nodeFailures++;
            }

            if ((await isTakenOver.call(this, this.queue.current, "the next track")) || isReplaced()) {
                if (!isRefused && isPending && !this.destroyed) await this.queue.unshift(next);
                return true;
            }

            if (!isRefused) {
                retried = next;
                if (!isPending) retried = this.queue.current;

                continue;
            }
        }

        const isLimited: boolean = hasFailedTooOften.call(this);
        if (isLimited && this.manager.options.playerOptions.onError.limit.destroy) {
            await this.destroy({ reason: DestroyReasons.TrackError });
            return true;
        }

        if (isLimited || nodeFailures >= MaxNodeFailures) {
            setIdle.call(this);
            await this.queue.utils.save();
            return true;
        }

        retried = null;
        // The node may have started the failed track before it refused it.
        noReplace = false;
    }

    return false;
}

/**
 *
 * The queue end event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackStructure | null} track The track that ended.
 * @param {TrackEndEvent | TrackStuckEvent | TrackExceptionEvent} payload The payload of the event.
 * @param {boolean} [isReported=false] Whether the end of the track was already emitted.
 * @returns {Promise<void>} Let's start a new queue!
 */
async function queueEnd(
    this: PlayerStructure,
    track: TrackStructure | null,
    payload: TrackEndEvent | TrackStuckEvent | TrackExceptionEvent,
    isReported: boolean = false,
): Promise<void> {
    if (await isTakenOver.call(this, track, "the queue end")) return;

    // The queue is over: the playing state goes first, before any other await. Anything that runs while
    // this handler waits on the storage (another event, a command) then sees an ended player instead of
    // one still holding the track that just finished.
    this.playing = false;
    this.paused = false;
    this.queue.current = null;

    // Only the history applies here, never the loop modes: the queue is over. A track ended by `stop()`
    // never gets here, trackEnd handles it.
    await addToHistory.call(this, track);

    // A /play during the save started a new song: the queue did not end after all.
    if (await isTakenOver.call(this, null, "the autoplay and the queue end")) return;

    // Autoplay enablement is the caller's decision, not the function's: gating here means a custom
    // autoplayFn no longer has to re-implement the check, and the built-in isn't called (nor logged
    // as "executed") on every queue end when autoplay is off.
    const isAutoplayEnabled: boolean = !!(await this.data.get("enabledAutoplay")) || this.manager.options.queueOptions.autoPlay;

    this.manager.debug(DebugLevels.Player, `[Queue] -> [Autoplay] Autoplay enabled: ${isAutoplayEnabled} | Guild: ${this.guildId}`);

    if (isAutoplayEnabled && typeof this.manager.options.queueOptions.autoplayFn === "function") {
        try {
            await this.manager.options.queueOptions.autoplayFn(this, track);

            this.manager.debug(DebugLevels.Player, "[Queue] -> [Autoplay] Autoplay function executed.");
        } catch (error) {
            this.manager.emit(EventNames.PlayerError, this, error);
        }

        // Autoplay seeds the queue; play() shifts the first track into current and plays it. Running
        // onEnd here first would shift one track in, and play()'s own shift would then skip past it —
        // and with a single seeded track the second shift hits an empty queue and crashes in build().
        // So go straight to play(), which advances exactly once.
        if (this.queue.size > 0) {
            // The search takes a while: a song played meanwhile stays current, and the recommendations stay
            // queued after it. After a stop or a destroy(), nothing plays.
            if (await isTakenOver.call(this, null, "the autoplay")) return;

            if (payload.type === PlayerEventType.TrackEnd && !isReported) this.manager.emit(EventNames.TrackEnd, this, track, payload);

            this.manager.debug(DebugLevels.Player, "[Queue] -> [Autoplay] Track(s) queued from autoplay function.");

            if (await playNext.call(this, { paused: false })) return;

            setIdle.call(this);
        }
    }

    // Persists the cleared current track. The history was already recorded above, and with no current
    // track `onEnd` had nothing left to do but this save.
    await this.queue.utils.save();

    if (await isTakenOver.call(this, null, "the queue end")) return;

    this.manager.emit(EventNames.QueueEnd, this, this.queue);
    this.manager.debug(DebugLevels.Player, "[Player] -> [Queue] The queue has ended.");
}

/**
 *
 * The track start event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackStartEvent} payload The payload of the event.
 * @returns {Promise<void>} I mean, it's a track start event, what do you expect?
 */
export async function trackStart(this: PlayerStructure, payload: TrackStartEvent): Promise<void> {
    if (isPlayerGone(this, PlayerScope.Start)) return;

    // A track can start paused: `paused` was already set by the update that started it.
    this.playing = !this.paused;

    if (this.queue.current) await this.queue.utils.save();

    this.manager.emit(EventNames.TrackStart, this, this.queue.current, payload);
    this.manager.debug(
        DebugLevels.Player,
        `[Player] -> [Start] The track: ${this.queue.current?.info.title ?? "Unknown"} has started playing.`,
    );
}

/**
 *
 * Emitted when a track ends.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackEndEvent} payload The payload of the event.
 * @returns {Promise<void>} The track ended... sadge.
 */
export async function trackEnd(this: PlayerStructure, payload: TrackEndEvent): Promise<void> {
    if (isPlayerGone(this, PlayerScope.End)) return;

    // Before anything is awaited, so a move() from here on does not play the ended track again.
    if (this.queue.current && payload.reason !== TrackEndReason.Replaced && payload.track?.encoded === this.queue.current.encoded)
        endedTracks.add(this.queue.current);

    // Playback was stopped by onError.autoStop; swallow the trailing TrackEnd so the queue isn't advanced.
    if (await this.data.get("internal_errorStopped")) {
        await this.data.delete("internal_errorStopped");
        this.manager.debug(
            DebugLevels.Player,
            `[Player] -> [End] Skipping track end handling; playback was stopped by onError for guild: ${this.guildId}`,
        );
        return;
    }

    // Playback was stopped by stop(): nothing advances, not the queue, the loop or the autoplay, and the
    // queue is kept for a later play(). Checked before anything else can return, so the flag is always
    // cleared by the end it was set for.
    if (await this.data.get("internal_stopPlaying")) {
        await this.data.delete("internal_stopPlaying");

        const stopped: TrackStructure | null = this.queue.current;

        // With a play() between the stop and this end, the new track is current: it is left alone.
        if (!stopped || (payload.track?.encoded && payload.track.encoded !== stopped.encoded)) return;

        this.playing = false;
        this.paused = false;
        this.queue.current = null;

        await this.queue.utils.save();

        this.manager.emit(EventNames.TrackEnd, this, stopped, payload);
        this.manager.debug(DebugLevels.Player, `[Player] -> [End] The track: ${stopped.info.title} was stopped.`);

        return;
    }

    // Just use queue.current - it should be correct now because trackStart handles sync
    const current: TrackStructure | null = this.queue.current;

    if (payload.reason === TrackEndReason.Replaced) {
        // A replace is a user-forced play() over active playback. Mirror lavalink-client: emit the
        // end event and return WITHOUT touching history. `queue.current` has already been advanced
        // to the replacement by play(), so it is not the ended track; and the outgoing track should
        // not be pushed to history from a replace at all (natural ends are what populate history).
        this.manager.emit(EventNames.TrackEnd, this, current, payload);
        return;
    }

    // The end of a track that is no longer the current one was already handled: the node reported it
    // twice, or a stuck handler ended it first. Handling it again ran a second queueEnd.
    if (!current || (payload.track?.encoded && payload.track.encoded !== current.encoded)) {
        this.manager.debug(DebugLevels.Player, `[Player] -> [End] Ignoring the end of a track that is no longer current: ${this.guildId}`);
        return;
    }

    // A stuck track is stopped by its handler, so only this flag tells it apart from a skip().
    const isStuck: boolean = await this.data.delete("internal_stuck");
    const isSkip: boolean = payload.reason === TrackEndReason.Stopped && !isStuck;

    if (!isSkip && !this.manager.options.playerOptions.autoSkip) {
        this.playing = false;
        this.paused = false;
        this.queue.current = null;

        await addToHistory.call(this, current);
        await this.queue.utils.save();

        this.manager.emit(EventNames.TrackEnd, this, current, payload);
        this.manager.debug(DebugLevels.Player, `[Player] -> [End] The track: ${current.info.title} has ended and autoSkip is disabled.`);

        return;
    }

    let replacement: TrackResolvableStructure | null = null;

    if (isStuck || payload.reason === TrackEndReason.LoadFailed) {
        try {
            replacement = await this.manager.options.playerOptions.onError.replaceFn(this, current);
        } catch (error) {
            this.manager.emit(EventNames.PlayerError, this, error);
        }

        if (await isTakenOver.call(this, current, "the replacement")) return;
        if (replacement) await this.queue.unshift(replacement);
    }

    const repeat: boolean = this.loop === LoopMode.Track && payload.reason !== TrackEndReason.Stopped && !replacement;

    if (!this.queue.size && !repeat && this.loop !== LoopMode.Queue) return queueEnd.call(this, current, payload);

    await onEnd.call(this, repeat);

    this.manager.emit(EventNames.TrackEnd, this, current, payload);
    this.manager.debug(DebugLevels.Player, `[Player] -> [End] The track: ${current.info.title} has ended.`);

    if (await isTakenOver.call(this, current, "the next track")) return;
    if (await playNext.call(this)) return;

    // Nothing left could be played, so the last track that did is the one that ends the queue.
    this.queue.current = current;

    return queueEnd.call(this, current, payload, true);
}

/**
 *
 * The track stuck event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackStuckEvent} payload The payload of the event.
 * @returns {Promise<void>} The track stuck? Try to unstuck it!
 */
export async function trackStuck(this: PlayerStructure, payload: TrackStuckEvent): Promise<void> {
    if (isPlayerGone(this, PlayerScope.Stuck)) return;

    this.manager.emit(EventNames.TrackStuck, this, this.queue.current, payload);
    this.manager.debug(DebugLevels.Player, `[Player] -> [Stuck] The track: ${this.queue.current?.info.title ?? "Unknown"} has stuck.`);

    // Advancing is left to the TrackEnd that stopping the track produces, so history, loop modes and the
    // next track go through one path. Handling them here as well applied the loop twice whenever the node
    // stopped the track on its own (NodeLink does after most stucks), and stalled the queue when it did
    // not (NodeLink's stalled-stream check), since nothing played the next track.
    //
    // The node may have already ended the track and the queue moved on while this handler waited: only
    // the stuck track is stopped, never the one that replaced it.
    if (this.queue.current?.encoded !== payload.track.encoded) return;

    const { node } = this;
    const { sessionId } = node;

    try {
        if (hasFailedTooOften.call(this)) {
            if (this.manager.options.playerOptions.onError.limit.destroy) return this.destroy({ reason: DestroyReasons.TrackError });

            return await this.stop({ destroy: false });
        }

        await this.data.set("internal_stuck", true);
        await node.updatePlayer({
            guildId: this.guildId,
            playerOptions: { track: { encoded: null } },
        });
    } catch {
        // The track was not stopped, so its end is not the one of a stuck track.
        await this.data.delete("internal_stuck");

        // The node was lost meanwhile: the move or the resume that follows continues the track.
        if (this.node !== node || node.state !== State.Connected || node.sessionId !== sessionId) return;

        return queueEnd.call(this, this.queue.current, payload);
    }
}

/**
 *
 * The track error event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {TrackExceptionEvent} payload The payload of the event.
 * @returns {Promise<void>} Aww, the track has an error? That's sad.
 */
export async function trackError(this: PlayerStructure, payload: TrackExceptionEvent): Promise<void> {
    if (isPlayerGone(this, PlayerScope.Error)) return;

    this.manager.emit(EventNames.TrackError, this, this.queue.current, payload);
    this.manager.debug(DebugLevels.Player, `[Player] -> [Error] The track: ${this.queue.current?.info.title ?? "Unknown"} has error.`);

    const { autoDestroy, autoStop, limit } = this.manager.options.playerOptions.onError;
    const isLimited: boolean = hasFailedTooOften.call(this);

    // With no action configured, the queue advances by default: Lavalink emits TrackEnd(loadFailed)
    // right after the exception and the trackEnd handler moves on to the next track.
    if (autoDestroy || (isLimited && limit.destroy)) {
        this.manager.debug(
            DebugLevels.Player,
            `[Player] -> [Error] onError is set to destroy, destroying player for guild: ${this.guildId}`,
        );

        await this.destroy({ reason: DestroyReasons.TrackError });
        return;
    }

    if (autoStop || isLimited) {
        this.manager.debug(DebugLevels.Player, `[Player] -> [Error] onError is set to stop, stopping playback for guild: ${this.guildId}`);

        // Flag the upcoming TrackEnd(loadFailed) so it does not advance the queue.
        await this.data.set("internal_errorStopped", true);

        this.playing = false;
        this.paused = false;
        this.queue.current = null;
        this.lastPosition = 0;
        this.lastPositionUpdate = null;

        await this.queue.utils.save();
    }
}

/**
 *
 * The player update event.
 * @param {NodeStructure} this The node that emitted the event.
 * @param {PlayerUpdate} payload The payload of the event.
 * @returns {Promise<void>} Yeah, i don't know what to say here.
 */
export async function playerUpdate(this: NodeStructure, payload: PlayerUpdate): Promise<void> {
    const player: PlayerStructure | undefined = this.nodeManager.manager.playerManager.get(payload.guildId);
    if (!player || player.node !== this) return;

    const oldPlayer: PlayerJSON = player.toJSON();

    player.ping = payload.state.ping;
    player.connected = payload.state.connected;
    player.createdTimestamp = payload.state.time;
    player.lastPosition = payload.state.position || 0;
    player.lastPositionUpdate = Date.now();

    this.nodeManager.manager.emit(EventNames.PlayerUpdate, player, oldPlayer, payload);
    this.nodeManager.manager.debug(
        DebugLevels.Node,
        `[Player] -> [Update] Player updated: ${player.guildId} | Position: ${payload.state.position} | Ping: ${payload.state.ping} | Connected: ${payload.state.connected}`,
    );

    await resolveNext(player);
}

/**
 * The tracks that were resolved ahead of time, or failed to. They are not tried again.
 * @type {WeakSet<TrackResolvableStructure>}
 */
const triedTracks: WeakSet<TrackResolvableStructure> = new WeakSet();

/**
 *
 * Resolve the next track of the queue when the current one is about to end.
 * @param {PlayerStructure} player The player to check.
 * @returns {Promise<void>}
 */
async function resolveNext(player: PlayerStructure): Promise<void> {
    const { resolveAhead } = player.manager.options.queueOptions;
    const { current, tracks } = player.queue;
    const next: TrackResolvableStructure | undefined = tracks[0];

    if (!resolveAhead || !current || current.info.isStream || player.loop === LoopMode.Track) return;
    if (current.info.length - player.position > resolveAhead) return;
    if (!next || !TrackResolution.isUnresolved(next) || triedTracks.has(next)) return;

    triedTracks.add(next);

    try {
        const track: TrackStructure = await next.resolve(player);
        if (player.destroyed || player.queue.tracks[0] !== next) return;

        player.queue.tracks[0] = track;
        await player.queue.utils.save();
    } catch (error) {
        player.manager.debug(DebugLevels.Player, `[Player] -> [Resolve] The next track could not be resolved ahead of time: ${error}`);
    }
}

/**
 * Where the position of a player stands still.
 */
interface StillPosition {
    /**
     * The track that is playing.
     * @type {TrackStructure}
     */
    track: TrackStructure;
    /**
     * The last position the node reported.
     * @type {number}
     */
    position: number;
    /**
     * When that position was first reported.
     * @type {number}
     */
    since: number;
    /**
     * Whether the stall was already handled.
     * @type {boolean}
     */
    handled: boolean;
}

/**
 * The last position of each player that is being watched, only while it plays.
 * @type {WeakMap<PlayerStructure, StillPosition>}
 */
const positions: WeakMap<PlayerStructure, StillPosition> = new WeakMap();

/**
 * Where each player was last played again after a stall.
 * @type {WeakMap<PlayerStructure, Pick<StillPosition, "track" | "position">>}
 */
const recoveries: WeakMap<PlayerStructure, Pick<StillPosition, "track" | "position">> = new WeakMap();

/**
 *
 * Emit `playerStalled` when the position stood still for too long, and recover when that is enabled.
 * @param {PlayerStructure} this The player that was updated.
 * @param {PlayerUpdate} payload The update the node sent.
 * @returns {Promise<void>}
 */
export async function checkStall(this: PlayerStructure, payload: PlayerUpdate): Promise<void> {
    const { threshold, recover } = this.manager.options.playerOptions.onStall;
    const { position, connected } = payload.state;
    const track: TrackStructure | null = this.queue.current;

    if (!threshold || !track || track.info.isStream || !this.isPlaying() || !connected || this.destroyed) {
        positions.delete(this);
        return;
    }

    const last: StillPosition | undefined = positions.get(this);
    if (last?.track !== track || last.position !== position) {
        positions.set(this, { track, position, since: Date.now(), handled: false });
        return;
    }

    if (last.handled || Date.now() - last.since < threshold) return;

    last.handled = true;

    this.manager.emit(EventNames.PlayerStalled, this, track, position);
    this.manager.debug(
        DebugLevels.Player,
        `[Player] -> [Stall] The track: ${track.info.title} stalled at ${position} for: ${this.guildId}`,
    );

    if (!recover || (await isTakenOver.call(this, track, "the stall recovery"))) return;

    const previous: Pick<StillPosition, "track" | "position"> | undefined = recoveries.get(this);
    if (previous?.track === track && previous.position === position) {
        await this.node.stopPlayer(this.guildId);
        return;
    }

    recoveries.set(this, { track, position });
    positions.delete(this);

    await this.play({ track, position });
}

/**
 * The Discord voice close codes that joining again fixes: session no longer valid, session timeout and
 * voice server crashed. After the others Discord asks not to reconnect, or the same error would repeat.
 * @type {readonly number[]}
 */
const RecoverableVoiceCodes: readonly number[] = [4006, 4009, 4015];

/**
 * When each player tried to recover its voice connection.
 * @type {WeakMap<PlayerStructure, number[]>}
 */
const voiceAttempts: WeakMap<PlayerStructure, number[]> = new WeakMap();

/**
 * The websocket closed event.
 * @param {PlayerStructure} this The player that emitted the event.
 * @param {WebSocketClosedEvent} payload The payload of the event.
 * @returns {Promise<void>} Did you expect something new here?
 */
export async function socketClosed(this: PlayerStructure, payload: WebSocketClosedEvent): Promise<void> {
    this.manager.emit(EventNames.WebSocketClosed, this, payload);
    this.manager.debug(
        DebugLevels.Player,
        `[Player] -> [Socket] The socket has closed: ${this.guildId} | Code: ${payload.code} | Reason: ${payload.reason} | ByRemote: ${payload.byRemote}`,
    );

    const { maxAmount, threshold } = this.manager.options.playerOptions.onDisconnect.voiceRecovery;
    if (!maxAmount || !RecoverableVoiceCodes.includes(payload.code) || this.destroyed) return;

    // Cleared when the bot leaves, is kicked or loses its channel: none of those is undone here.
    if (!this.voiceId) return;

    const times: number[] = voiceAttempts.get(this) ?? [];
    voiceAttempts.set(this, times);

    if (reachesLimit(times, maxAmount + 1, threshold)) {
        this.manager.emit(
            EventNames.PlayerError,
            this,
            new PlayerError(`The voice connection could not be recovered after ${maxAmount} attempts. Close code: ${payload.code}`),
        );
        return;
    }

    try {
        await this.voice.setState();
    } catch (error) {
        this.manager.emit(EventNames.PlayerError, this, error);
    }
}
