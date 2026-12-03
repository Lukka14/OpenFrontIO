// OpenPlus world events: the schedule and message keys, shared by the engine
// (packages/engine/src/execution/WorldEventsExecution.ts runs them) and the
// client (src/client/hud/layers/WorldEventIndicator.ts shows them).

export type WorldEventKind = "meteors" | "gold_rush" | "plague";
export const WORLD_EVENT_KINDS: readonly WorldEventKind[] = [
  "meteors",
  "gold_rush",
  "plague",
];

/** One event every this many seconds after spawn, the first one this far in. */
export const WORLD_EVENT_INTERVAL_SECONDS = 10 * 60;
/** The event is announced this long before it starts. */
export const WORLD_EVENT_WARNING_SECONDS = 10;
/** How long each event lasts once it starts. */
export const WORLD_EVENT_DURATION_SECONDS: Record<WorldEventKind, number> = {
  meteors: 30,
  gold_rush: 60,
  plague: 60,
};
/** Meteors per shower (dropped evenly over its duration). */
export const METEOR_SHOWER_COUNT = 60;

// Spelled out so the translation checker sees every key.
export const WORLD_EVENT_SOON_KEYS: Record<WorldEventKind, string> = {
  meteors: "events_display.world_event_soon_meteors",
  gold_rush: "events_display.world_event_soon_gold_rush",
  plague: "events_display.world_event_soon_plague",
};
export const WORLD_EVENT_START_KEYS: Record<WorldEventKind, string> = {
  meteors: "events_display.world_event_meteors",
  gold_rush: "events_display.world_event_gold_rush",
  plague: "events_display.world_event_plague",
};
