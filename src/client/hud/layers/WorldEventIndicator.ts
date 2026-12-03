import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import {
  WORLD_EVENT_DURATION_SECONDS,
  WORLD_EVENT_INTERVAL_SECONDS,
  WORLD_EVENT_KINDS,
  WORLD_EVENT_SOON_KEYS,
  WORLD_EVENT_START_KEYS,
  type WorldEventKind,
} from "@openfront/engine-api/WorldEvents";
import { EventBus } from "@openfront/shared/EventBus";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { Controller } from "../../Controller";
import { SendTestActionEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView } from "../../view";

const ICONS: Record<WorldEventKind, string> = {
  meteors: "☄️",
  gold_rush: "💰",
  plague: "🦠",
};

// Spelled out so the translation checker sees every key.
const NAME_KEYS: Record<WorldEventKind, string> = {
  meteors: "world_event_indicator.meteors",
  gold_rush: "world_event_indicator.gold_rush",
  plague: "world_event_indicator.plague",
};

const kindOf = (keys: Record<WorldEventKind, string>, message: string) =>
  WORLD_EVENT_KINDS.find((k) => keys[k] === message) ?? null;

const mmss = (seconds: number) => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * OpenPlus: the world event indicator, top right under the timer/settings
 * bar. Shows the next event (❔ until it is announced 10 s ahead, then its
 * icon) with a countdown, and the running event with the time it has left.
 * The schedule comes from engine-api/WorldEvents, the same numbers the engine
 * runs on, and the announcements from the game's world event messages.
 *
 * In the Test Room it also holds the sandbox buttons, so they stack in the
 * right column instead of covering the leaderboard.
 */
@customElement("world-event-indicator")
export class WorldEventIndicator extends LitElement implements Controller {
  public game?: GameView;
  public eventBus?: EventBus;

  @state() private now = 0;
  @state() private announced: WorldEventKind | null = null;
  @state() private active: { kind: WorldEventKind; endsAt: number } | null =
    null;
  @state() private testOpen = true;

  createRenderRoot() {
    return this;
  }

  init() {
    this.announced = null;
    this.active = null;
    this.now = 0;
    // `game` is set before init but isn't reactive: draw with it now.
    this.requestUpdate();
  }

  tick() {
    const game = this.game;
    if (game === undefined) return;
    this.now = game.elapsedGameSeconds();
    const messages = game.updatesSinceLastTick()?.[GameUpdateType.DisplayEvent];
    for (const m of messages ?? []) {
      const soon = kindOf(WORLD_EVENT_SOON_KEYS, m.message);
      if (soon !== null) this.announced = soon;
      const started = kindOf(WORLD_EVENT_START_KEYS, m.message);
      if (started !== null) {
        this.active = {
          kind: started,
          endsAt: this.now + WORLD_EVENT_DURATION_SECONDS[started],
        };
        this.announced = null;
      }
    }
    if (this.active !== null && this.now >= this.active.endsAt) {
      this.active = null;
    }
  }

  render() {
    const game = this.game;
    if (game === undefined) return nothing;
    const config = game.config().gameConfig();
    if (config.tutorial === true || game.gameOver()) return nothing;
    return html`<div class="flex flex-col items-end gap-2">
      ${this.renderIndicator()}
      ${config.testRoom === true ? this.renderTestRoom() : nothing}
    </div>`;
  }

  private renderIndicator() {
    const untilNext =
      WORLD_EVENT_INTERVAL_SECONDS - (this.now % WORLD_EVENT_INTERVAL_SECONDS);
    const active = this.active;
    const kind = active?.kind ?? this.announced;
    const icon = kind === null ? "❔" : ICONS[kind];
    const name =
      kind === null
        ? translateText("world_event_indicator.next")
        : translateText(NAME_KEYS[kind]);
    const time =
      active === null ? mmss(untilNext) : mmss(active.endsAt - this.now);
    const status =
      active === null
        ? translateText("world_event_indicator.starts_in")
        : translateText("world_event_indicator.ends_in");
    const tone =
      active !== null
        ? "border-amber-400/70 text-amber-300"
        : this.announced !== null
          ? "border-red-400/70 text-red-300 animate-pulse"
          : "border-white/10 text-white";
    return html`<div
      class="hud-panel pointer-events-auto flex w-24 flex-col items-center rounded-bl-lg border px-2 py-1 text-white ${tone}"
      title=${`${name} · ${status} ${time}`}
      @contextmenu=${(e: Event) => e.preventDefault()}
    >
      <span class="text-2xl leading-none">${icon}</span>
      <span class="mt-0.5 max-w-full truncate text-[10px] text-white/70"
        >${name}</span
      >
      <span class="font-mono text-sm font-bold leading-tight">${time}</span>
    </div>`;
  }

  private renderTestRoom() {
    const button = (
      label: string,
      action: "meteors" | "gold_rush" | "plague" | "gold",
    ) =>
      html`<button
        type="button"
        class="rounded bg-white/10 px-2 py-1 text-left text-xs font-bold hover:bg-white/20"
        @click=${() => this.eventBus?.emit(new SendTestActionEvent(action))}
      >
        ${label}
      </button>`;
    return html`<div
      class="pointer-events-auto flex w-44 flex-col gap-1 rounded-l-lg border border-sky-400/40 bg-black/75 p-2 text-white backdrop-blur"
    >
      <button
        type="button"
        class="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-sky-300"
        @click=${() => (this.testOpen = !this.testOpen)}
      >
        <span>🧪 ${translateText("test_room.title")}</span>
        <span>${this.testOpen ? "▾" : "▸"}</span>
      </button>
      ${
        this.testOpen
          ? html`${button(translateText("test_room.meteors"), "meteors")}
              ${button(translateText("test_room.gold_rush"), "gold_rush")}
              ${button(translateText("test_room.plague"), "plague")}
              ${button(translateText("test_room.gold"), "gold")}
              <p class="text-[10px] text-white/50">
                ${translateText("test_room.hint")}
              </p>`
          : nothing
      }
    </div>`;
  }
}
