import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { getApiBase } from "../../ApiBase";
import { translateText } from "../../Utils";

type GloryEntry = {
  rank: number;
  publicId: string;
  name: string;
  discordId: string;
  avatar: string | null;
  glory: number;
  matches: number;
  wins: number;
};

/**
 * All-time Glory, served by the self-hosted login service
 * (local-auth/server.ts, GET /glory/leaderboard). Only Discord accounts and
 * multiplayer matches count.
 */
@customElement("leaderboard-glory-table")
export class LeaderboardGloryTable extends LitElement {
  @state() private entries: GloryEntry[] | null = null;
  @state() private failed = false;
  private loading: Promise<void> | null = null;

  createRenderRoot() {
    return this;
  }

  /** Loads once per open of the leaderboard; the modal calls it on tab entry. */
  ensureLoaded(): Promise<void> {
    this.loading ??= this.load().finally(() => {
      // Let the next open of the modal fetch fresh numbers.
      setTimeout(() => (this.loading = null), 30_000);
    });
    return this.loading;
  }

  private async load(): Promise<void> {
    try {
      const res = await fetch(`${getApiBase()}/glory/leaderboard`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { players?: GloryEntry[] };
      this.entries = body.players ?? [];
      this.failed = false;
    } catch (e) {
      console.warn("Glory leaderboard failed to load", e);
      this.failed = true;
    }
  }

  private avatarUrl(e: GloryEntry): string | null {
    if (!e.avatar) return null;
    return `https://cdn.discordapp.com/avatars/${e.discordId}/${e.avatar}.png?size=64`;
  }

  render() {
    if (this.failed) {
      return html`<p class="p-6 text-center text-white/60">
        ${translateText("glory.load_failed")}
      </p>`;
    }
    if (this.entries === null) {
      return html`<p class="p-6 text-center text-white/40">…</p>`;
    }
    if (this.entries.length === 0) {
      return html`<p class="p-6 text-center text-white/60">
        ${translateText("glory.empty")}
      </p>`;
    }
    return html`
      <div class="h-full overflow-y-auto px-2 pb-4 sm:px-4">
        <table class="w-full text-sm text-white">
          <thead
            class="sticky top-0 bg-black/60 text-xs uppercase text-white/50 backdrop-blur"
          >
            <tr>
              <th class="px-2 py-2 text-right">#</th>
              <th class="px-2 py-2 text-left">
                ${translateText("glory.col_player")}
              </th>
              <th class="px-2 py-2 text-right text-amber-300">
                ${translateText("glory.col_glory")}
              </th>
              <th class="hidden px-2 py-2 text-right sm:table-cell">
                ${translateText("glory.col_wins")}
              </th>
              <th class="hidden px-2 py-2 text-right sm:table-cell">
                ${translateText("glory.col_matches")}
              </th>
            </tr>
          </thead>
          <tbody>
            ${this.entries.map((e) => {
              const avatar = this.avatarUrl(e);
              return html`
                <tr
                  class="border-t border-white/5 ${e.rank <= 3 ? "bg-amber-400/5" : ""}"
                >
                  <td class="px-2 py-2 text-right font-bold text-white/60">
                    ${e.rank <= 3 ? ["🥇", "🥈", "🥉"][e.rank - 1] : e.rank}
                  </td>
                  <td class="px-2 py-2">
                    <span class="flex items-center gap-2">
                      ${
                        avatar
                          ? html`<img
                              src=${avatar}
                              alt=""
                              class="h-6 w-6 rounded-full"
                              loading="lazy"
                            />`
                          : nothing
                      }
                      <span class="truncate">${e.name}</span>
                    </span>
                  </td>
                  <td
                    class="px-2 py-2 text-right font-bold tabular-nums text-amber-300"
                  >
                    ${e.glory.toLocaleString()}
                  </td>
                  <td
                    class="hidden px-2 py-2 text-right tabular-nums sm:table-cell"
                  >
                    ${e.wins}
                  </td>
                  <td
                    class="hidden px-2 py-2 text-right tabular-nums sm:table-cell"
                  >
                    ${e.matches}
                  </td>
                </tr>
              `;
            })}
          </tbody>
        </table>
      </div>
    `;
  }
}
