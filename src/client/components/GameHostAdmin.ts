import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { getApiBase } from "../ApiBase";
import { getAuthHeader } from "../Auth";
import { translateText } from "../Utils";

type Host = "vps" | "pc";
interface Status {
  choice: Host;
  active: Host;
  hosts: Record<Host, { up: boolean }>;
}

const POLL_MS = 5000;

/**
 * OpenPlus admin card (Account tab): choose whether multiplayer games run on
 * the VPS or on the owner's PC (local-auth /admin/game-host,
 * src/server/GameHostSwitch.ts). Renders nothing for anyone but an admin:
 * the service answers 403 to everyone else.
 */
@customElement("game-host-admin")
export class GameHostAdmin extends LitElement {
  @state() private status: Status | null = null;
  @state() private busy = false;
  @state() private error = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    void this.load();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.stopPolling();
  }

  private stopPolling() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private async request(host?: Host) {
    const auth = await getAuthHeader();
    if (!auth) return null;
    const url = `${getApiBase()}/admin/game-host`;
    const res =
      host === undefined
        ? await fetch(url, { headers: { Authorization: auth } })
        : await fetch(url, {
            method: "PUT",
            headers: {
              Authorization: auth,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ host }),
          });
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      return "not-admin" as const;
    }
    if (!res.ok) throw new Error(`game-host ${res.status}`);
    return (await res.json()) as Status;
  }

  private async load() {
    try {
      const r = await this.request();
      if (r === null || r === "not-admin") {
        this.status = null;
        this.stopPolling();
        return;
      }
      this.status = r;
      this.error = false;
      this.timer ??= setInterval(() => void this.load(), POLL_MS);
    } catch {
      this.error = this.status !== null;
    }
  }

  private async choose(host: Host) {
    if (this.busy || this.status?.choice === host) return;
    this.busy = true;
    try {
      const r = await this.request(host);
      if (r !== null && r !== "not-admin") this.status = r;
      this.error = false;
    } catch {
      this.error = true;
    } finally {
      this.busy = false;
    }
  }

  private renderOption(host: Host) {
    const s = this.status!;
    const chosen = s.choice === host;
    const up = s.hosts[host].up;
    return html`<button
      type="button"
      ?disabled=${this.busy}
      class="flex flex-1 flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors ${
        chosen
          ? "border-sky-400 bg-sky-500/20"
          : "border-white/10 bg-white/5 hover:bg-white/10"
      }"
      @click=${() => void this.choose(host)}
    >
      <span class="text-sm font-bold text-white">
        ${translateText(`game_host.${host}`)}
      </span>
      <span
        class="flex items-center gap-1.5 text-xs ${up ? "text-green-400" : "text-white/40"}"
      >
        <span
          class="h-2 w-2 rounded-full ${up ? "bg-green-400" : "bg-white/30"}"
        ></span>
        ${translateText(up ? "game_host.online" : "game_host.offline")}
      </span>
    </button>`;
  }

  render() {
    const s = this.status;
    if (s === null) return nothing;
    const fallback = s.choice === "pc" && s.active === "vps";
    return html`<div class="rounded-xl border border-sky-400/30 bg-white/5 p-6">
      <div
        class="mb-1 text-xs font-bold uppercase tracking-widest text-sky-300"
      >
        ${translateText("game_host.title")}
      </div>
      <p class="mb-4 text-sm text-white/60">
        ${translateText("game_host.desc")}
      </p>
      <div class="flex gap-3">
        ${this.renderOption("vps")} ${this.renderOption("pc")}
      </div>
      <p class="mt-3 text-sm text-white">
        ${translateText("game_host.now", {
          host: translateText(`game_host.${s.active}`),
        })}
      </p>
      ${
        fallback
          ? html`<p class="mt-1 text-sm text-amber-300">
              ${translateText("game_host.pc_fallback")}
            </p>`
          : nothing
      }
      <p class="mt-2 text-xs text-white/40">
        ${translateText("game_host.note")}
      </p>
      ${
        this.error
          ? html`<p class="mt-2 text-xs text-red-400">
              ${translateText("game_host.error")}
            </p>`
          : nothing
      }
    </div>`;
  }
}
