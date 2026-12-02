import type { GloryCheat } from "@openfront/engine-api/GloryRules";
import type { AllPlayersStats } from "@openfront/engine-api/Schemas";
import type { Glory } from "@openfront/engine-api/StatsSchemas";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { translateText } from "../../Utils";

export type GloryRow = { clientID: string; name: string; glory: Glory };

/**
 * The match's Glory standings, from the stats the Win update carried. Players
 * without Glory (bots, nations, never spawned) are left out.
 */
export function gloryRows(
  stats: AllPlayersStats,
  nameOf: (clientID: string) => string | null,
): GloryRow[] {
  const rows: GloryRow[] = [];
  for (const [clientID, s] of Object.entries(stats)) {
    const glory = s?.glory;
    if (glory === undefined) continue;
    rows.push({ clientID, name: nameOf(clientID) ?? "?", glory });
  }
  return rows.sort(
    (a, b) => b.glory.total - a.glory.total || a.name.localeCompare(b.name),
  );
}

const PARTS = [
  "place",
  "territory",
  "gold",
  "population",
  "survival",
  "conquests",
] as const;

@customElement("glory-board")
export class GloryBoard extends LitElement {
  @property({ attribute: false }) rows: GloryRow[] = [];
  @property({ attribute: false }) myClientID: string | null = null;
  // Cheat settings the match was played with: its Glory isn't saved.
  @property({ attribute: false }) cheats: GloryCheat[] = [];
  @state() private expanded: string | null = null;

  createRenderRoot() {
    return this;
  }

  render() {
    if (this.rows.length === 0) return nothing;
    return html`
      <section
        class="mb-3 rounded-lg border border-amber-400/30 bg-amber-400/5 p-3"
      >
        <h3
          class="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-amber-300"
        >
          <span aria-hidden="true">🏆</span
          >${translateText("glory.match_title")}
        </h3>
        <ol class="flex flex-col gap-1">
          ${this.rows.map((r, i) => this.renderRow(r, i))}
        </ol>
        ${
          this.cheats.length > 0
            ? html`<p
                class="mt-2 rounded bg-red-500/10 px-2 py-1 text-xs text-red-300"
              >
                ${translateText("glory.not_saved_cheats", {
                  settings: this.cheats
                    .map((c) => translateText(`glory.cheat_${c}`))
                    .join(", "),
                })}
              </p>`
            : nothing
        }
        <p class="mt-2 text-xs text-white/50">${translateText("glory.hint")}</p>
      </section>
    `;
  }

  private renderRow(r: GloryRow, i: number) {
    const mine = r.clientID === this.myClientID;
    const open = this.expanded === r.clientID;
    return html`
      <li>
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${
            mine
              ? "bg-amber-400/15 ring-1 ring-amber-400/40"
              : "hover:bg-white/5"
          }"
          aria-expanded=${open}
          @click=${() => (this.expanded = open ? null : r.clientID)}
        >
          <span class="w-6 shrink-0 text-right font-bold text-white/60"
            >${i + 1}</span
          >
          <span class="min-w-0 flex-1 truncate">${r.name}</span>
          <span class="shrink-0 font-bold tabular-nums text-amber-300">
            +${r.glory.total.toLocaleString()}
          </span>
        </button>
        ${open ? this.renderBreakdown(r.glory) : nothing}
      </li>
    `;
  }

  private renderBreakdown(g: Glory) {
    return html`
      <dl
        class="mx-2 mb-1 grid grid-cols-2 gap-x-4 gap-y-0.5 rounded bg-black/20 px-3 py-2 text-xs sm:grid-cols-3"
      >
        ${PARTS.map(
          (k) => html`
            <div class="flex justify-between gap-2">
              <dt class="text-white/60">${translateText(`glory.part_${k}`)}</dt>
              <dd class="tabular-nums">${g[k] ?? 0}</dd>
            </div>
          `,
        )}
        ${
          g.win > 0
            ? html`<div class="flex justify-between gap-2 text-amber-300">
                <dt>${translateText("glory.part_win")}</dt>
                <dd class="tabular-nums">+${g.win}</dd>
              </div>`
            : nothing
        }
        ${
          g.betrayals > 0
            ? html`<div class="flex justify-between gap-2 text-red-300">
                <dt>${translateText("glory.part_betrayals")}</dt>
                <dd class="tabular-nums">−${g.betrayals}</dd>
              </div>`
            : nothing
        }
      </dl>
    `;
  }
}
