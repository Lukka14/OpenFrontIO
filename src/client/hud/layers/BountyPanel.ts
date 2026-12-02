import { Cell } from "@openfront/engine-api/game/GameTypes";
import { renderNumber } from "@openfront/engine-lib/Format";
import { assetUrl } from "@openfront/shared/AssetUrls";
import { EventBus } from "@openfront/shared/EventBus";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { Controller } from "../../Controller";
import type { MapRenderer } from "../../render/gl";
import { TransformHandler } from "../../TransformHandler";
import { SendBountyIntentEvent, SendTestActionEvent } from "../../Transport";
import { translateText } from "../../Utils";
import { GameView } from "../../view";

const TARGET_ICON = assetUrl("images/TargetIcon.svg");

/**
 * The map label is drawn like the game's own name labels: the same bold
 * Overpass font, a solid fill with a thin light outline, no box behind it.
 */
const LABEL_STYLE = `
@font-face {
  font-family: "OpenPlusOverpass";
  src: url("${assetUrl("fonts/overpass-bold.woff")}") format("woff");
  font-weight: 700;
  font-display: swap;
}
.bounty-label {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 0.25em;
  white-space: nowrap;
  font-family: "OpenPlusOverpass", sans-serif;
  font-weight: 700;
  line-height: 1;
  color: #ffd23f;
  paint-order: stroke fill;
  -webkit-text-stroke: 0.16em rgba(40, 28, 0, 0.85);
  transform: translate(-50%, -100%);
}
.bounty-label i {
  width: 1.05em;
  height: 1.05em;
  background: currentColor;
  -webkit-mask: url("${TARGET_ICON}") center / contain no-repeat;
  mask: url("${TARGET_ICON}") center / contain no-repeat;
  filter: drop-shadow(0 0 0.06em rgba(40, 28, 0, 0.9));
}
`;

const HOST_PRESETS = [
  1_000_000, 10_000_000, 25_000_000, 50_000_000, 100_000_000,
];

/**
 * OpenPlus bounties on the map:
 *   - a "⌖ 25M" label above every bounty target's name, following the map
 *     (their territory also glows red: WebGLFrameBuilder.syncSmallPlayerGlow);
 *   - the spectating host's free-bounty menu, opened by right-clicking a
 *     player (MainRadialMenu dispatches "openplus-host-bounty").
 * Players set bounties from the player panel (PlayerPanel renderBounty).
 * Rules: engine game/Bounties.ts.
 */
@customElement("bounty-panel")
export class BountyPanel extends LitElement implements Controller {
  public game: GameView;
  public eventBus: EventBus;
  public transform: TransformHandler;
  /** Where the game draws each name plate, so the label clears its icons. */
  public view?: MapRenderer;

  @state() private hostMenu: { x: number; y: number; target: string } | null =
    null;
  private labels: HTMLDivElement | null = null;
  private frame = 0;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    if (document.getElementById("bounty-label-style") === null) {
      const style = document.createElement("style");
      style.id = "bounty-label-style";
      style.textContent = LABEL_STYLE;
      document.head.appendChild(style);
    }
    document.addEventListener("openplus-host-bounty", this.onHostBounty);
    const loop = () => {
      this.positionLabels();
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener("openplus-host-bounty", this.onHostBounty);
    cancelAnimationFrame(this.frame);
  }

  init() {
    // `game` is set after the first render; draw the Test Room buttons now.
    this.requestUpdate();
  }

  tick() {
    // Keep the host menu's Remove button in step with the board.
    if (this.hostMenu !== null) this.requestUpdate();
  }

  private onHostBounty = (e: Event) => {
    const d = (e as CustomEvent<{ x: number; y: number; target: string }>)
      .detail;
    this.hostMenu = d;
  };

  private nameOf(id: string): string {
    // GameView.hasPlayer() is a stub that always answers false.
    try {
      return this.game.player(id).displayName();
    } catch {
      return "?";
    }
  }

  /** One label per bounty target, under its name, moved every frame. */
  private positionLabels() {
    if (!this.game || !this.transform) return;
    this.labels ??= this.querySelector<HTMLDivElement>(".bounty-labels");
    const root = this.labels;
    if (root === null) return;
    const board = this.game.bounties?.() ?? [];
    const seen = new Set<string>();
    for (const b of board) {
      let target;
      try {
        target = this.game.player(b.target);
      } catch {
        continue;
      }
      const name = target.nameLocation();
      if (!target.isAlive() || name === undefined) continue;
      seen.add(b.target);
      let el = root.querySelector<HTMLDivElement>(`[data-t="${b.target}"]`);
      if (el === null) {
        el = document.createElement("div");
        el.dataset.t = b.target;
        el.className = "bounty-label";
        el.append(document.createElement("i"), document.createElement("span"));
        root.appendChild(el);
      }
      el.lastElementChild!.textContent = renderNumber(b.total);
      // On top of the name plate, above the crown and status icons when
      // they show (the label is anchored at its bottom edge). Scales with
      // the name.
      const top = this.view?.namePlateTop(b.target) ?? {
        x: name.x,
        y: name.y - name.size * 0.55,
      };
      const p = this.transform.worldToScreenCoordinates(new Cell(top.x, top.y));
      const px = Math.min(
        40,
        Math.max(11, name.size * this.transform.scale * 0.42),
      );
      el.style.fontSize = `${px}px`;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    }
    for (const el of [...root.children] as HTMLDivElement[]) {
      if (!seen.has(el.dataset.t ?? "")) el.remove();
    }
  }

  private hostSend(gold: number, remove: boolean) {
    if (this.hostMenu === null) return;
    this.eventBus.emit(
      new SendBountyIntentEvent(this.hostMenu.target, gold, remove, true),
    );
    this.hostMenu = null;
  }

  render() {
    return html`
      <div
        class="bounty-labels pointer-events-none fixed inset-0 z-[900] overflow-hidden"
      ></div>
      ${this.hostMenu === null ? nothing : this.renderHostMenu()}
      ${this.renderTestButtons()}
    `;
  }

  /** OpenPlus Test Room: trigger features instantly (solo sandbox only). */
  private renderTestButtons() {
    if (this.game?.config().gameConfig().testRoom !== true) return nothing;
    const button = (
      label: string,
      action: "meteors" | "gold_rush" | "plague" | "gold",
    ) =>
      html`<button
        type="button"
        class="rounded bg-white/10 px-2 py-1 text-left text-xs font-bold hover:bg-white/20"
        @click=${() => this.eventBus.emit(new SendTestActionEvent(action))}
      >
        ${label}
      </button>`;
    return html`<div
      class="pointer-events-auto fixed left-2 top-28 z-[1100] flex w-44 flex-col gap-1 rounded-lg border border-sky-400/40 bg-black/75 p-2 text-white backdrop-blur"
    >
      <div class="text-xs font-bold uppercase tracking-wide text-sky-300">
        🧪 ${translateText("test_room.title")}
      </div>
      ${button(translateText("test_room.meteors"), "meteors")}
      ${button(translateText("test_room.gold_rush"), "gold_rush")}
      ${button(translateText("test_room.plague"), "plague")}
      ${button(translateText("test_room.gold"), "gold")}
      <p class="text-[10px] text-white/50">
        ${translateText("test_room.hint")}
      </p>
    </div>`;
  }

  private renderHostMenu() {
    const m = this.hostMenu!;
    const hasHostBounty = this.game
      .bounties()
      .some(
        (b) =>
          b.target === m.target &&
          b.contributions.some((c) => c.setter === null),
      );
    return html`
      <div
        class="fixed inset-0 z-[1199]"
        @click=${() => (this.hostMenu = null)}
        @contextmenu=${(e: Event) => {
          e.preventDefault();
          this.hostMenu = null;
        }}
      ></div>
      <div
        class="fixed z-[1200] w-52 rounded-lg border border-amber-400/50 bg-black/85 p-2 text-white shadow-xl backdrop-blur"
        style="left:${m.x}px;top:${m.y}px"
      >
        <div class="mb-1 text-sm font-bold">
          🎯
          ${translateText("bounty.host_menu_title", { name: this.nameOf(m.target) })}
        </div>
        <p class="mb-1.5 text-[11px] text-amber-200">
          ${translateText("bounty.host_hint")}
        </p>
        <div class="flex flex-wrap gap-1">
          ${HOST_PRESETS.map(
            (v) =>
              html`<button
                type="button"
                class="rounded bg-amber-500 px-2 py-0.5 text-xs font-bold text-black hover:bg-amber-400"
                @click=${() => this.hostSend(v, false)}
              >
                +${renderNumber(v)}
              </button>`,
          )}
          ${
            hasHostBounty
              ? html`<button
                  type="button"
                  class="rounded bg-red-600 px-2 py-0.5 text-xs font-bold hover:bg-red-500"
                  @click=${() => this.hostSend(0, true)}
                >
                  ${translateText("bounty.remove")}
                </button>`
              : nothing
          }
        </div>
      </div>
    `;
  }
}
