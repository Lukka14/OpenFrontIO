import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  activeGameHost,
  GameHostRouter,
  gameHostFile,
  gameHostPort,
  readGameHostChoice,
  writeGameHostChoice,
} from "../../src/server/GameHostSwitch";

const dirs: string[] = [];
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "game-host-"));
  dirs.push(dir);
  return gameHostFile(dir);
}
afterEach(() => {
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true });
});

describe("OpenPlus game host switch", () => {
  it("defaults to the VPS and remembers a choice", () => {
    const file = tmpFile();
    expect(readGameHostChoice(file)).toBe("vps");
    writeGameHostChoice(file, "pc");
    expect(readGameHostChoice(file)).toBe("pc");
    fs.writeFileSync(file, '{"host":"mars"}');
    expect(readGameHostChoice(file)).toBe("vps");
  });

  it("maps game-server ports to the PC's tunnel ports", () => {
    expect(gameHostPort(3000, "vps")).toBe(3000);
    expect(gameHostPort(3002, "pc")).toBe(13002);
  });

  it("falls back to the VPS while the PC is down", () => {
    expect(activeGameHost("pc", true)).toBe("pc");
    expect(activeGameHost("pc", false)).toBe("vps");
    expect(activeGameHost("vps", true)).toBe("vps");
  });

  it("switches to the PC only once it answers its health check", async () => {
    const file = tmpFile();
    writeGameHostChoice(file, "pc");
    const changes: string[] = [];
    const router = new GameHostRouter(file, (h) => changes.push(h));
    await router.refresh();
    // Nothing listens on 13000 in tests (unless a tunnel is open).
    const pcListening = router.active() === "pc";
    if (!pcListening) {
      expect(router.port(3001)).toBe(3001);
      const server = http.createServer((_req, res) => res.end("ok"));
      const bound = await new Promise<boolean>((resolve) => {
        server.once("error", () => resolve(false));
        server.listen(13000, "127.0.0.1", () => resolve(true));
      });
      if (bound) {
        await router.refresh();
        expect(router.active()).toBe("pc");
        expect(router.port(3001)).toBe(13001);
        expect(changes).toEqual(["pc"]);
        writeGameHostChoice(file, "vps");
        await router.refresh();
        expect(router.active()).toBe("vps");
        expect(changes).toEqual(["pc", "vps"]);
        await new Promise((r) => server.close(r));
      }
    }
  });
});
