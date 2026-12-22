// Exports related to package classes.
export * from "./classes/Errors";
export * from "./classes/Hoshimi";

// Exports related to the node, lyrics manager, node manager and the rest.
export * from "./classes/node/Breaker";
export * from "./classes/node/Lyrics";
export * from "./classes/node/Manager";
export * from "./classes/node/Node";
export * from "./classes/node/Rest";
export * from "./classes/node/Route";

// Exports related to filters.
export * from "./classes/player/filters/DSPXPlugin";
export * from "./classes/player/filters/LavalinkPlugin";
export * from "./classes/player/filters/Manager";

// Exports related to player.
export * from "./classes/player/Manager";
export * from "./classes/player/Player";
export * from "./classes/player/SponsorBlock";
export * from "./classes/player/Voice";

// Exports related to queue.
export * from "./classes/queue/Queue";

// Exports related to storage and adapters.
export * from "./classes/storage/adapters/PlayerAdapter";
export * from "./classes/storage/adapters/QueueAdapter";
export * from "./classes/storage/PlayerMemory";
export * from "./classes/storage/QueueMemory";
export * from "./classes/storage/SearchMemory";

// Exports related to tracks.
export * from "./classes/Track";

// Exports related to the registry.
export * from "./registry/FiltersRegistry";
export * from "./registry/PluginRegistry";
export * from "./registry/SourceRegistry";

// Exports related to types.
export * from "./types/Filters";
export * from "./types/Manager";
export * from "./types/Node";
export * from "./types/Player";
export * from "./types/Queue";
export * from "./types/Rest";
export * from "./types/Route";
export * from "./types/Structures";

// Exports related to constants.
export * from "./util/constants";

// Exports related to the typed event emitter. Part of the public surface because `Hoshimi` extends
// it: without this, a consumer's `Hoshimi` type would reference a name they cannot resolve.
export * from "./util/emitter";
// The built-in `byLibrary` resume handler, exported so a custom `resumeFn` can reuse or wrap it.
export { resumeByLibrary } from "./util/events/resume";
// Exports related to track utilities.
export { TrackResolution } from "./util/functions/track";
