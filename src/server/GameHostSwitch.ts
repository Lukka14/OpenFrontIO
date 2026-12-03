// OpenPlus: which machine runs the multiplayer games.
//
// The website (Vite dev server, deploy/Dockerfile) always runs on the VPS,
// together with the Discord login service. The game server (master on 3000,
// workers on 3001+) runs either
//   - "vps": on the VPS itself, on 127.0.0.1:3000+, or
//   - "pc":  on the owner's PC, which opens an SSH tunnel to the VPS
//            (deploy/pc-host.ps1) so its ports appear on the VPS at
//            127.0.0.1:13000+.
// An admin picks one on the website (local-auth GET/PUT /admin/game-host);
// the choice is saved in local-auth/data/game-host.json, and the Vite proxy
// (vite.config.ts) sends new connections to that machine. If the PC is
// chosen but not answering, players are sent to the VPS instead.

import fs from "fs";
import http from "http";
import path from "path";

export type GameHost = "vps" | "pc";
export const GAME_HOSTS: readonly GameHost[] = ["vps", "pc"];

/** The PC's tunnelled ports sit this far above the VPS's own. */
export const PC_PORT_OFFSET = 10000;
/** The game server's master port; workers follow it. */
export const MASTER_PORT = 3000;

export function gameHostFile(dataDir: string): string {
  return path.join(dataDir, "game-host.json");
}

export function isGameHost(v: unknown): v is GameHost {
  return v === "vps" || v === "pc";
}

/** The saved choice; the VPS when nothing (valid) is saved. */
export function readGameHostChoice(file: string): GameHost {
  try {
    const host = (
      JSON.parse(fs.readFileSync(file, "utf8")) as { host?: unknown }
    ).host;
    return isGameHost(host) ? host : "vps";
  } catch {
    return "vps";
  }
}

export function writeGameHostChoice(file: string, host: GameHost): void {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ host, changedAt: Date.now() }));
  fs.renameSync(tmp, file);
}

/** Where a game-server port (3000, 3001, ...) of `host` is reached from the VPS. */
export function gameHostPort(basePort: number, host: GameHost): number {
  return host === "pc" ? basePort + PC_PORT_OFFSET : basePort;
}

/** Whether `host`'s game server answers its health check. */
export function isGameHostUp(
  host: GameHost,
  timeoutMs = 2000,
): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: "127.0.0.1",
        port: gameHostPort(MASTER_PORT, host),
        path: "/api/health",
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

/** The machine players are sent to: the choice, unless the PC is down. */
export function activeGameHost(choice: GameHost, pcUp: boolean): GameHost {
  return choice === "pc" && pcUp ? "pc" : "vps";
}

/**
 * Keeps track of the active host for the Vite proxy: re-reads the saved
 * choice and checks the PC every few seconds, and calls `onChange` when
 * players should start going to the other machine.
 */
export class GameHostRouter {
  private choice: GameHost;
  private pcUp = false;
  private current: GameHost;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly file: string,
    private readonly onChange: (host: GameHost) => void = () => {},
    private readonly intervalMs = 3000,
  ) {
    this.choice = readGameHostChoice(file);
    this.current = activeGameHost(this.choice, this.pcUp);
  }

  start(): void {
    if (this.timer !== null) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  active(): GameHost {
    return this.current;
  }

  port(basePort: number): number {
    return gameHostPort(basePort, this.current);
  }

  async refresh(): Promise<void> {
    this.choice = readGameHostChoice(this.file);
    // Only probe the PC while it's wanted: it's normally switched off.
    this.pcUp = this.choice === "pc" ? await isGameHostUp("pc") : false;
    const next = activeGameHost(this.choice, this.pcUp);
    if (next !== this.current) {
      this.current = next;
      console.log(`[game-host] players now go to the ${next.toUpperCase()}`);
      this.onChange(next);
    }
  }
}
