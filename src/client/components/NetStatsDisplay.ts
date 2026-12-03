import { EventBus, type GameEvent } from "@openfront/shared/EventBus";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import type { Controller } from "../Controller";
import { translateText } from "../Utils";

/** Average this many pings, so one slow reply doesn't make the number jump. */
const PING_SAMPLES = 3;
/** How often to ping the server when no game connection is doing it. */
const HTTP_PING_MS = 5000;
/** Game-socket pings count as current for this long (they come every 5 s). */
const SOCKET_PING_FRESH_MS = 12000;

/** OpenPlus: a ping to the game server came back after `ms` milliseconds. */
export class PingMeasuredEvent implements GameEvent {
  constructor(public readonly ms: number) {}
}

const pingColor = (ms: number) =>
  ms < 80 ? "text-green-400" : ms < 150 ? "text-yellow-300" : "text-red-400";
const fpsColor = (fps: number) =>
  fps >= 50 ? "text-green-400" : fps >= 30 ? "text-yellow-300" : "text-red-400";

/**
 * OpenPlus: ping and FPS in the bottom-left corner, on the menus and in
 * games.
 *   - In a multiplayer game, ping is the game WebSocket's ping/pong round
 *     trip (Transport sends one every 5 seconds, ClientGameRunner emits
 *     PingMeasuredEvent; GameRenderer hands this element the game's bus).
 *   - Everywhere else (menus, solo games, replays) it times a request to
 *     the game server's /api/health every 5 seconds.
 */
@customElement("net-stats-display")
export class NetStatsDisplay extends LitElement implements Controller {
  public eventBus?: EventBus;

  @state() private ping: number | null = null;
  @state() private fps: number | null = null;
  /** Pixels to lift the pill by, to clear HUD panels in the corner. */
  @state() private lift = 0;
  private pings: number[] = [];
  private lastSocketPingAt = -Infinity;
  private httpPingInFlight = false;
  private frame = 0;
  private frames = 0;
  private windowStart = 0;
  private httpTimer: ReturnType<typeof setInterval> | null = null;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.windowStart = performance.now();
    const loop = (now: number) => {
      this.frames++;
      const elapsed = now - this.windowStart;
      if (elapsed >= 1000) {
        this.fps = Math.round((this.frames * 1000) / elapsed);
        this.frames = 0;
        this.windowStart = now;
        this.lift = this.cornerClearance();
      }
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
    void this.httpPing();
    this.httpTimer = setInterval(() => void this.httpPing(), HTTP_PING_MS);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    cancelAnimationFrame(this.frame);
    if (this.httpTimer !== null) clearInterval(this.httpTimer);
    this.httpTimer = null;
  }

  /** A game started: listen to its socket pings until it ends. */
  init() {
    const bus = this.eventBus;
    if (bus === undefined) return;
    bus.on(PingMeasuredEvent, this.onSocketPing);
    return () => {
      bus.off(PingMeasuredEvent, this.onSocketPing);
      this.lastSocketPingAt = -Infinity;
    };
  }

  private onSocketPing = (e: PingMeasuredEvent) => {
    this.lastSocketPingAt = performance.now();
    this.record(e.ms);
  };

  private async httpPing() {
    if (this.httpPingInFlight || document.hidden) return;
    if (performance.now() - this.lastSocketPingAt < SOCKET_PING_FRESH_MS) {
      return;
    }
    this.httpPingInFlight = true;
    const t0 = performance.now();
    try {
      await fetch("/api/health", { cache: "no-store" });
      // A socket ping that arrived meanwhile is the better number.
      if (performance.now() - this.lastSocketPingAt >= SOCKET_PING_FRESH_MS) {
        this.record(performance.now() - t0);
      }
    } catch {
      // Offline or the server is restarting: keep the last number.
    } finally {
      this.httpPingInFlight = false;
    }
  }

  private record(ms: number) {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.pings.push(ms);
    if (this.pings.length > PING_SAMPLES) this.pings.shift();
    this.ping = Math.round(
      this.pings.reduce((a, b) => a + b, 0) / this.pings.length,
    );
  }

  /**
   * On landscape tablets the chat/events column sits in the bottom-left
   * corner during a game (index.html): move up above whatever of it is
   * showing there.
   */
  private cornerClearance(): number {
    const pill = this.firstElementChild?.getBoundingClientRect();
    const width = pill?.width ?? 120;
    let top = window.innerHeight;
    for (const tag of ["chat-display", "events-display", "actionable-events"]) {
      const r = document.querySelector(tag)?.getBoundingClientRect();
      if (!r || r.width === 0 || r.height === 0) continue;
      const inCorner = r.left < width + 8 && r.bottom > window.innerHeight - 24;
      if (inCorner) top = Math.min(top, r.top);
    }
    return top < window.innerHeight ? window.innerHeight - top + 2 : 0;
  }

  render() {
    if (this.fps === null && this.ping === null) return nothing;
    return html`<div
      style=${this.lift > 0 ? `bottom:${this.lift}px` : ""}
      class="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom)+2px)] left-[calc(env(safe-area-inset-left)+4px)] z-[1050] flex flex-col gap-0.5 rounded bg-black/50 px-1.5 py-0.5 font-mono text-xs font-bold leading-tight text-white/70"
    >
      ${
        this.fps === null
          ? nothing
          : html`<span class=${fpsColor(this.fps)}
              >${translateText("net_stats.fps", { fps: this.fps })}</span
            >`
      }
      ${
        this.ping === null
          ? nothing
          : html`<span class=${pingColor(this.ping)}
              >${translateText("net_stats.ping", { ms: this.ping })}</span
            >`
      }
    </div>`;
  }
}
