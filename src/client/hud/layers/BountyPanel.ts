import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import { renderNumber } from "@openfront/engine-lib/Format";
import { EventBus } from "@openfront/shared/EventBus";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { Controller } from "../../Controller";
import { isHostedGame } from "../../HostSession";
import { SendBountyIntentEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView, PlayerView } from "../../view";

// Mirrors engine game/Bounties.ts MIN_PLAYER_BOUNTY (the engine enforces it).
const MIN_PLAYER_BOUNTY = 10_000_000;
const PRESETS = [10_000_000, 25_000_000, 50_000_000, 100_000_000];

/**
 * OpenPlus bounties, in the match HUD: the board of every bounty, and a form
 * to place, raise or remove your own. The spectating host gets the same form
 * for free bounties on any number of players. All rules are enforced in the
 * engine (game/Bounties.ts); this only offers what will be accepted.
 */
@customElement("bounty-panel")
export class BountyPanel extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;

  @state() private open = false;
  @state() private targetID = "";
  @state() private amount = MIN_PLAYER_BOUNTY;
  // Bumped every tick the board or gold changes, to re-render cheaply.
  @state() private version = 0;
  private lastKey = "";

  createRenderRoot() {
    return this;
  }

  init() {}

  tick() {
    if (!this.game) return;
    const me = this.game.myPlayer();
    const key =
      JSON.stringify(this.game.bounties()) +
      "|" +
      (me ? String(me.gold()) : "") +
      "|" +
      (this.open ? this.candidates().length : 0);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.version++;
    }
  }

  /** The host, watching the match rather than playing it. */
  private hostMode(): boolean {
    return this.game.myPlayer() === null && isHostedGame(this.game.gameID());
  }

  private candidates(): PlayerView[] {
    const me = this.game.myPlayer();
    return this.game
      .playerViews()
      .filter(
        (p) =>
          p.isAlive() &&
          p.type() !== PlayerType.Bot &&
          (me === null || (p !== me && !me.isOnSameTeam(p))),
      )
      .sort((a, b) => a.displayName().localeCompare(b.displayName()));
  }

  private nameOf(id: string | null): string {
    if (id === null) return translateText("bounty.host");
    // GameView.hasPlayer() is a stub that always answers false, so look the
    // player up directly; player() throws for an unknown id.
    try {
      return this.game.player(id).displayName();
    } catch {
      return "?";
    }
  }

  private myBountyTarget(): string | null {
    const me = this.game.myPlayer();
    if (me === null) return null;
    for (const b of this.game.bounties()) {
      if (b.contributions.some((c) => c.setter === me.id())) return b.target;
    }
    return null;
  }

  private send(target: string, gold: number, remove: boolean) {
    this.eventBus.emit(
      new SendBountyIntentEvent(target, gold, remove, this.hostMode()),
    );
  }

  render() {
    void this.version;
    if (!this.game) return nothing;
    const me = this.game.myPlayer();
    const host = this.hostMode();
    // Nothing to do for other spectators, or a player who is out.
    if (me === null && !host) return this.renderBoardOnly();
    if (me !== null && !me.isAlive()) return this.renderBoardOnly();

    return html`
      <div
        class="pointer-events-auto fixed left-2 top-28 z-[1100] w-64 text-white"
      >
        <button
          type="button"
          class="flex w-full items-center justify-between rounded-lg border border-amber-400/40 bg-black/70 px-3 py-1.5 text-sm font-bold backdrop-blur hover:bg-black/80"
          @click=${() => (this.open = !this.open)}
        >
          <span>🎯 ${translateText("bounty.title")}</span>
          <span class="text-amber-300">${this.game.bounties().length}</span>
        </button>
        ${this.open ? this.renderBody(me, host) : nothing}
      </div>
    `;
  }

  private renderBoardOnly() {
    if (this.game.bounties().length === 0) return nothing;
    return html`
      <div
        class="pointer-events-auto fixed left-2 top-28 z-[1100] w-64 rounded-lg border border-amber-400/40 bg-black/70 p-2 text-white backdrop-blur"
      >
        <div class="mb-1 text-xs font-bold uppercase text-amber-300">
          🎯 ${translateText("bounty.title")}
        </div>
        ${this.renderBoard()}
      </div>
    `;
  }

  private renderBoard() {
    const board = this.game.bounties();
    if (board.length === 0) {
      return html`<p class="text-xs text-white/50">
        ${translateText("bounty.none")}
      </p>`;
    }
    return html`<ol class="flex flex-col gap-0.5 text-sm">
      ${board.map(
        (b) =>
          html`<li class="flex justify-between gap-2">
            <span class="truncate">${this.nameOf(b.target)}</span>
            <span class="shrink-0 font-bold tabular-nums text-amber-300"
              >${renderNumber(b.total)}</span
            >
          </li>`,
      )}
    </ol>`;
  }

  private renderBody(me: PlayerView | null, host: boolean) {
    const mine = me === null ? null : this.myBountyTarget();
    const candidates = this.candidates();
    const target =
      mine ??
      (candidates.some((p) => p.id() === this.targetID) ? this.targetID : "");
    const gold = me === null ? Infinity : Number(me.gold());
    const min = host || mine !== null ? 1 : MIN_PLAYER_BOUNTY;
    const amountOk = this.amount >= min && this.amount <= gold;

    return html`
      <div
        class="mt-1 rounded-lg border border-amber-400/40 bg-black/80 p-2 backdrop-blur"
      >
        ${this.renderBoard()}
        <div class="my-2 h-px bg-white/10"></div>
        ${
          host
            ? html`<p class="mb-1 text-xs text-amber-200">
                ${translateText("bounty.host_hint")}
              </p>`
            : nothing
        }
        ${
          mine !== null
            ? html`<p class="mb-1 text-xs text-white/70">
                ${translateText("bounty.yours", { name: this.nameOf(mine) })}
              </p>`
            : html`<select
                class="mb-1 w-full rounded bg-white/10 px-2 py-1 text-sm"
                .value=${target}
                @change=${(e: Event) =>
                  (this.targetID = (e.target as HTMLSelectElement).value)}
              >
                <option value="">${translateText("bounty.pick_target")}</option>
                ${candidates.map(
                  (p) =>
                    html`<option value=${p.id()} ?selected=${p.id() === target}>
                      ${p.displayName()}
                    </option>`,
                )}
              </select>`
        }
        <div class="mb-1 flex flex-wrap gap-1">
          ${PRESETS.map(
            (v) =>
              html`<button
                type="button"
                class="rounded px-2 py-0.5 text-xs ${
                  this.amount === v ? "bg-amber-500 text-black" : "bg-white/10"
                }"
                @click=${() => (this.amount = v)}
              >
                ${renderNumber(v)}
              </button>`,
          )}
        </div>
        <input
          type="number"
          min=${min}
          step="1000000"
          class="mb-1 w-full rounded bg-white/10 px-2 py-1 text-sm"
          .value=${String(this.amount)}
          @input=${(e: Event) =>
            (this.amount = Math.floor(
              Number((e.target as HTMLInputElement).value) || 0,
            ))}
        />
        ${
          me !== null && this.amount > gold
            ? html`<p class="mb-1 text-xs text-red-300">
                ${translateText("bounty.not_enough_gold")}
              </p>`
            : nothing
        }
        <div class="flex gap-1">
          <button
            type="button"
            class="flex-1 rounded bg-amber-500 px-2 py-1 text-sm font-bold text-black disabled:opacity-40"
            ?disabled=${target === "" || !amountOk}
            @click=${() => this.send(target, this.amount, false)}
          >
            ${mine !== null ? translateText("bounty.add") : translateText("bounty.place")}
          </button>
          ${
            mine !== null || (host && target !== "")
              ? html`<button
                  type="button"
                  class="rounded bg-red-500/80 px-2 py-1 text-sm font-bold"
                  title=${translateText("bounty.remove_hint")}
                  @click=${() => this.send(mine ?? target, 0, true)}
                >
                  ${translateText("bounty.remove")}
                </button>`
              : nothing
          }
        </div>
        ${
          me !== null
            ? html`<p class="mt-1 text-[11px] text-white/40">
                ${translateText("bounty.rules")}
              </p>`
            : nothing
        }
      </div>
    `;
  }
}
