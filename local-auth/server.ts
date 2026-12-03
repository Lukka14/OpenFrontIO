// Local Discord login service for self-hosted games.
//
// The real game talks to OpenFront's hosted account API (not part of this
// repo). In dev the game server expects that API at http://localhost:8787, so
// this file stands in for the few endpoints sign-in needs:
//
//   GET  /auth/login/discord     -> sends the player to Discord
//   GET  /auth/callback/discord  -> Discord sends them back here
//   POST /auth/refresh           -> refresh cookie -> short-lived JWT
//   POST /auth/logout, /revoke   -> ends the session
//   GET  /.well-known/jwks.json  -> public key the game server verifies JWTs with
//   GET  /users/@me              -> the signed-in player's profile
//   GET/PUT /admin/game-host      -> admins: run games on the VPS or the PC
//
// Every Discord-signed-in player is reported as usernameStatus "premium" with
// their Discord name as a bare account name. That is exactly what the game
// already treats as "verified", so the blue check appears next to their name
// without any shop purchase.
//
// Browsers reach this through the Vite dev server at /local-api (see
// vite.config.ts), so it works through a tunnel too. The game server calls it
// directly on localhost:8787.

import { gloryCheats } from "@openfront/engine-api/GloryRules";
import { UserMeResponseSchema } from "@openfront/shared/ApiSchemas";
import { uuidToBase64url } from "@openfront/shared/Base64";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import {
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  SignJWT,
  type JWK,
} from "jose";
import path from "path";
import { fileURLToPath } from "url";
import { profanityMatcher } from "../src/server/Censor";
import {
  activeGameHost,
  gameHostFile,
  isGameHost,
  isGameHostUp,
  readGameHostChoice,
  writeGameHostChoice,
} from "../src/server/GameHostSwitch";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(HERE, "data");
const ENV_FILE = path.join(HERE, ".env");

if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const PORT = 8787;
// Must match ServerEnv.jwtIssuer() / jwtAudience() for a localhost game.
const ISSUER = "http://localhost:8787";
const AUDIENCE = "localhost";
// The path the Vite dev server forwards to this service.
const BROWSER_PREFIX = "/local-api";
const COOKIE = "local_refresh";
const JWT_TTL_SECONDS = 60 * 60;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const CLIENT_ID = process.env.DISCORD_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET ?? "";
// Every address players open the game at, e.g.
// "http://localhost:9000,https://game.example.com". Each one needs
// <address>/local-api/auth/callback/discord registered as a redirect in the
// Discord developer portal.
const PUBLIC_URLS = (process.env.PUBLIC_URLS ?? "http://localhost:9000")
  .split(",")
  .map((u) => u.trim().replace(/\/+$/, ""))
  .filter((u) => u.length > 0);

const discordConfigured = CLIENT_ID !== "" && CLIENT_SECRET !== "";

// Discord user IDs (not names: those can change) of the server's admins,
// comma-separated. Admins can move games between the VPS and the PC.
const ADMIN_DISCORD_IDS = new Set(
  (process.env.ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0),
);

// ---------------------------------------------------------------- storage

type StoredUser = {
  id: string; // uuid, the JWT subject
  publicId: string;
  // Fallback label derived from the Discord name (leaderboard, logs) until
  // the player picks their own account name.
  username: string;
  // The account name the player chose (PUT /users/@me/username): shown with
  // the verified check. Null/absent until they pick one.
  chosenName?: string | null;
  // When the chosen name may next be changed (ms since epoch).
  nextUsernameChangeAt?: number | null;
  discord: {
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
    discriminator: string;
  };
};
type StoredSession = { userId: string; expiresAt: number };
type StoredGlory = {
  total: number;
  matches: number;
  wins: number;
  lastMatchAt: number;
};
type Store = {
  users: Record<string, StoredUser>; // keyed by uuid
  sessions: Record<string, StoredSession>; // keyed by sha256(refresh token)
  // All-time Glory per account (keyed like users). Only ever goes up.
  glory?: Record<string, StoredGlory>;
  // Recently counted match IDs: the game server retries archiving, and a
  // retried record must not count twice.
  gloryGames?: string[];
};

fs.mkdirSync(DATA_DIR, { recursive: true });
const STORE_FILE = path.join(DATA_DIR, "store.json");
const KEY_FILE = path.join(DATA_DIR, "signing-key.json");

function loadStore(): Store {
  try {
    return JSON.parse(fs.readFileSync(STORE_FILE, "utf8")) as Store;
  } catch {
    return { users: {}, sessions: {} };
  }
}
const store = loadStore();
function saveStore(): void {
  const tmp = STORE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, STORE_FILE);
}

// A stable signing key, so sessions survive restarts.
async function loadKeys(): Promise<{
  privateKey: CryptoKey;
  publicJwk: JWK;
}> {
  if (fs.existsSync(KEY_FILE)) {
    const saved = JSON.parse(fs.readFileSync(KEY_FILE, "utf8")) as {
      privateJwk: JWK;
      publicJwk: JWK;
    };
    const privateKey = (await importJWK(
      saved.privateJwk,
      "EdDSA",
    )) as CryptoKey;
    return { privateKey, publicJwk: saved.publicJwk };
  }
  const { privateKey, publicKey } = await generateKeyPair("EdDSA", {
    extractable: true,
  });
  const privateJwk = await exportJWK(privateKey);
  const publicJwk = {
    ...(await exportJWK(publicKey)),
    alg: "EdDSA",
    use: "sig",
    kid: crypto.randomUUID(),
  };
  fs.writeFileSync(
    KEY_FILE,
    JSON.stringify({ privateJwk, publicJwk }, null, 2),
  );
  return { privateKey, publicJwk };
}
const keys = await loadKeys();

// ---------------------------------------------------------------- helpers

const hashToken = (t: string) =>
  crypto.createHash("sha256").update(t).digest("hex");

function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0)
      out[part.slice(0, i).trim()] = decodeURIComponent(
        part.slice(i + 1).trim(),
      );
  }
  return out;
}

function sessionCookie(value: string, origin: string, maxAgeSeconds: number) {
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE}=${encodeURIComponent(value)}; Path=${BROWSER_PREFIX}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string | string[]> = {},
) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res: http.ServerResponse, status: number, message: string) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><meta charset="utf-8"><title>Sign-in</title><body style="font-family:sans-serif;background:#111;color:#eee;padding:2rem"><p>${message}</p><p><a style="color:#8cf" href="/">Back to the game</a></p></body>`,
  );
}

// The game address a redirect_uri belongs to, if it is one we serve.
function allowedOrigin(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return PUBLIC_URLS.includes(origin) ? origin : null;
  } catch {
    return null;
  }
}

// Discord names -> the account-name rules the game enforces
// (letters, digits, _ and -, single spaces, 3-20 characters).
function accountNameFor(
  discordUser: StoredUser["discord"],
  selfId: string | null,
): string {
  // Display name when set (and not blank), otherwise the account username.
  const raw = discordUser.global_name?.trim()
    ? discordUser.global_name
    : discordUser.username;
  let name = raw
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_\- ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20)
    .trim();
  if (name.length < 3) name = `Player${discordUser.id.slice(-4)}`;
  // Two friends with the same Discord display name: keep names unique.
  const taken = (n: string) =>
    Object.values(store.users).some(
      (u) => u.id !== selfId && u.username.toLowerCase() === n.toLowerCase(),
    );
  if (!taken(name)) return name;
  for (let i = 2; i < 1000; i++) {
    const suffix = String(i);
    const candidate = name.slice(0, 20 - suffix.length).trimEnd() + suffix;
    if (!taken(candidate)) return candidate;
  }
  return `Player${discordUser.id.slice(-6)}`;
}

async function signJwt(user: StoredUser): Promise<string> {
  return new SignJWT({ provider: "discord" })
    .setProtectedHeader({ alg: "EdDSA", kid: keys.publicJwk.kid })
    .setSubject(uuidToBase64url(user.id))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .setExpirationTime(`${JWT_TTL_SECONDS}s`)
    .sign(keys.privateKey);
}

async function userFromBearer(
  req: http.IncomingMessage,
): Promise<StoredUser | null> {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) return null;
  try {
    const publicKey = await importJWK(keys.publicJwk, "EdDSA");
    const { payload } = await jwtVerify(header.slice(7), publicKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["EdDSA"],
    });
    return (
      Object.values(store.users).find(
        (u) => uuidToBase64url(u.id) === payload.sub,
      ) ?? null
    );
  } catch {
    return null;
  }
}

function userMeFor(user: StoredUser) {
  return UserMeResponseSchema.parse({
    user: { discord: user.discord },
    player: {
      publicId: user.publicId,
      adfree: true,
      canCreatePublicLobbies: true,
      trustTier: "trusted",
      // The verified name: an entitled account whose display name is its
      // bare base. See accountVerifiedName (client) and resolveVerifiedJoin
      // (server). No name yet means the client prompts the player to pick
      // one (BootInterrupts "username-claim", UsernamePanel).
      username: user.chosenName ?? null,
      usernameBase: user.chosenName ?? null,
      usernameDiscriminator: user.chosenName ? "0000" : null,
      usernameStatus: "premium",
      nextUsernameChangeAt:
        user.chosenName && user.nextUsernameChangeAt
          ? new Date(user.nextUsernameChangeAt).toISOString()
          : null,
      flares: [],
      achievements: { singleplayerMap: [] },
      friends: [],
      subscription: null,
    },
  });
}

// ---------------------------------------------------------------- OAuth

const pendingStates = new Map<
  string,
  { returnTo: string; origin: string; expiresAt: number }
>();

function startDiscordLogin(url: URL, res: http.ServerResponse) {
  if (!discordConfigured) {
    return sendHtml(
      res,
      503,
      "Discord sign-in isn't set up yet: add DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET to local-auth/.env and restart the game.",
    );
  }
  const returnTo = url.searchParams.get("redirect_uri") ?? "";
  const origin = allowedOrigin(returnTo);
  if (origin === null) {
    return sendHtml(
      res,
      400,
      "This game address isn't in PUBLIC_URLS in local-auth/.env, so sign-in from it is refused.",
    );
  }
  const state = crypto.randomBytes(24).toString("base64url");
  pendingStates.set(state, {
    returnTo,
    origin,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  const authorize = new URL("https://discord.com/oauth2/authorize");
  authorize.searchParams.set("client_id", CLIENT_ID);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "identify");
  authorize.searchParams.set(
    "redirect_uri",
    `${origin}${BROWSER_PREFIX}/auth/callback/discord`,
  );
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("prompt", "none");
  res.writeHead(302, { Location: authorize.toString() });
  res.end();
}

async function finishDiscordLogin(url: URL, res: http.ServerResponse) {
  const state = url.searchParams.get("state") ?? "";
  const pending = pendingStates.get(state);
  pendingStates.delete(state);
  if (!pending || pending.expiresAt < Date.now()) {
    return sendHtml(
      res,
      400,
      "That sign-in link expired. Please try signing in again.",
    );
  }
  const code = url.searchParams.get("code");
  if (!code) {
    // The player pressed Cancel on Discord's page.
    res.writeHead(302, { Location: pending.returnTo });
    return res.end();
  }

  const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
      redirect_uri: `${pending.origin}${BROWSER_PREFIX}/auth/callback/discord`,
    }),
  });
  if (!tokenResponse.ok) {
    console.error(
      "Discord token exchange failed",
      tokenResponse.status,
      await tokenResponse.text(),
    );
    return sendHtml(
      res,
      502,
      "Discord refused the sign-in. Check the client ID, secret and redirect URL in local-auth/.env and the Discord developer portal.",
    );
  }
  const { access_token } = (await tokenResponse.json()) as {
    access_token: string;
  };
  const meResponse = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!meResponse.ok) {
    return sendHtml(
      res,
      502,
      "Couldn't read your Discord profile. Please try again.",
    );
  }
  const me = (await meResponse.json()) as StoredUser["discord"];
  const discord = {
    id: me.id,
    username: me.username,
    global_name: me.global_name ?? null,
    avatar: me.avatar ?? null,
    discriminator: me.discriminator ?? "0",
  };

  let user = Object.values(store.users).find(
    (u) => u.discord.id === discord.id,
  );
  if (user) {
    user.discord = discord;
    user.username = accountNameFor(discord, user.id);
  } else {
    const id = crypto.randomUUID();
    user = {
      id,
      publicId: crypto.randomBytes(6).toString("hex"),
      username: accountNameFor(discord, id),
      discord,
    };
    store.users[id] = user;
  }

  const refresh = crypto.randomBytes(32).toString("base64url");
  store.sessions[hashToken(refresh)] = {
    userId: user.id,
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  saveStore();
  console.log(`Signed in: ${displayName(user)} (Discord ${discord.username})`);

  res.writeHead(302, {
    Location: pending.returnTo,
    "Set-Cookie": sessionCookie(refresh, pending.origin, SESSION_TTL_MS / 1000),
  });
  res.end();
}

function sessionFromCookie(
  req: http.IncomingMessage,
): { key: string; session: StoredSession } | null {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const key = hashToken(token);
  const session = store.sessions[key];
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    delete store.sessions[key];
    saveStore();
    return null;
  }
  return { key, session };
}

function requestOrigin(req: http.IncomingMessage): string {
  const proto =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0] ??
    "http";
  return `${proto}://${req.headers.host ?? "localhost"}`;
}

// ---------------------------------------------------------------- names

const NAME_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
// Same rule as the client's AccountUsernameSchema (validations/username.ts):
// 3-20 characters, letters, digits, _ and -, single spaces between words.
const ACCOUNT_NAME_RE = /^[a-zA-Z0-9_-]+( [a-zA-Z0-9_-]+)*$/;

/** The name shown for an account: the chosen one, else the Discord-based one. */
function displayName(user: StoredUser): string {
  return user.chosenName ?? user.username;
}

// PUT /users/@me/username {username}. The first pick is immediate; after
// that the name is locked for 30 days. Names are unique, case-insensitively.
// Replies in the shapes the client's updateUsername (Api.ts) understands.
async function setUsername(
  req: http.IncomingMessage,
  res: http.ServerResponse,
) {
  const user = await userFromBearer(req);
  if (!user) return sendJson(res, 401, { error: "unauthorized" });
  let body: { username?: unknown };
  try {
    body = JSON.parse(await readBody(req, 4096)) as { username?: unknown };
  } catch {
    return sendJson(res, 400, { reason: "Invalid request." });
  }
  const name = typeof body.username === "string" ? body.username.trim() : "";
  if (name.length < 3 || name.length > 20 || !ACCOUNT_NAME_RE.test(name)) {
    return sendJson(res, 400, {
      reason:
        "Use 3–20 letters, numbers, _ or -, with single spaces between words.",
    });
  }
  if (/^TEMPORARY\d{4}$/i.test(name) || profanityMatcher.hasMatch(name)) {
    return sendJson(res, 400, { code: "USERNAME_PROFANE" });
  }
  const now = Date.now();
  if (
    user.chosenName &&
    user.nextUsernameChangeAt &&
    user.nextUsernameChangeAt > now
  ) {
    const seconds = Math.ceil((user.nextUsernameChangeAt - now) / 1000);
    res.setHeader("Retry-After", String(seconds));
    return sendJson(res, 429, { code: "COOLDOWN" });
  }
  const lower = name.toLowerCase();
  const taken = Object.values(store.users).some(
    (u) => u.id !== user.id && u.chosenName?.toLowerCase() === lower,
  );
  if (taken) return sendJson(res, 409, { code: "TAKEN" });

  user.chosenName = name;
  user.nextUsernameChangeAt = now + NAME_CHANGE_COOLDOWN_MS;
  saveStore();
  console.log(`Name chosen: ${name} (Discord ${user.discord.username})`);
  return sendJson(res, 200, {
    username: name,
    base: name,
    discriminator: "0000",
    usernameStatus: "premium",
    nextUsernameChangeAt: new Date(user.nextUsernameChangeAt).toISOString(),
  });
}

// ---------------------------------------------------------------- Glory

const GLORY_GAMES_KEPT = 2000;

function readBody(req: http.IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// Only the game server may report results: it calls this service directly on
// localhost with its API key. Browsers reach this service only through the
// dev server's /local-api proxy, which adds X-Forwarded-For, so anything
// carrying that header came from a browser and is refused.
function fromGameServer(req: http.IncomingMessage): boolean {
  if (req.headers["x-forwarded-for"] !== undefined) return false;
  const expected = process.env.API_KEY;
  return expected === undefined || req.headers["x-api-key"] === expected;
}

type ArchivedPlayer = {
  persistentID?: string | null;
  stats?: { glory?: { total?: unknown; win?: unknown } } | null;
};
type ArchivedRecord = {
  info?: {
    gameID?: string;
    config?: { gameType?: string } & Parameters<typeof gloryCheats>[0];
    players?: ArchivedPlayer[];
  };
};

// The game server archives every finished match here (src/server/Archive.ts
// posts to <jwtIssuer>/game/<id>). Adds each Discord account's Glory.
async function archiveGame(
  gameID: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
) {
  if (!fromGameServer(req)) return sendJson(res, 403, { error: "forbidden" });
  const record = JSON.parse(
    await readBody(req, 64 * 1024 * 1024),
  ) as ArchivedRecord;
  const info = record.info;
  store.glory ??= {};
  store.gloryGames ??= [];
  // Solo games run entirely on the player's own computer, and lobbies with
  // cheat settings (infinite gold/troops, instant build, host cheats) make
  // Glory meaningless: neither counts.
  const cheats = gloryCheats(info?.config);
  if (
    info?.config?.gameType === "Singleplayer" ||
    cheats.length > 0 ||
    store.gloryGames.includes(gameID)
  ) {
    if (cheats.length > 0) {
      console.log(`Glory: not counting ${gameID} (${cheats.join(", ")})`);
    }
    return sendJson(res, 200, { ok: true, counted: 0 });
  }
  let counted = 0;
  for (const p of info?.players ?? []) {
    const user = p.persistentID ? store.users[p.persistentID] : undefined;
    const g = p.stats?.glory;
    if (user === undefined || g === undefined) continue;
    const total = Number(g.total);
    if (!Number.isFinite(total) || total < 0) continue;
    const entry = (store.glory[user.id] ??= {
      total: 0,
      matches: 0,
      wins: 0,
      lastMatchAt: 0,
    });
    entry.total += Math.round(total);
    entry.matches += 1;
    if (Number(g.win) > 0) entry.wins += 1;
    entry.lastMatchAt = Date.now();
    counted++;
  }
  store.gloryGames.push(gameID);
  if (store.gloryGames.length > GLORY_GAMES_KEPT) {
    store.gloryGames.splice(0, store.gloryGames.length - GLORY_GAMES_KEPT);
  }
  saveStore();
  if (counted > 0)
    console.log(`Glory: counted ${counted} player(s) from ${gameID}`);
  return sendJson(res, 200, { ok: true, counted });
}

function gloryLeaderboard() {
  const rows = Object.entries(store.glory ?? {})
    .map(([id, g]) => ({ user: store.users[id], g }))
    .filter((r) => r.user !== undefined && r.g.total > 0)
    .sort(
      (a, b) =>
        b.g.total - a.g.total ||
        b.g.wins - a.g.wins ||
        displayName(a.user!).localeCompare(displayName(b.user!)),
    )
    .slice(0, 100);
  return {
    players: rows.map((r, i) => ({
      rank: i + 1,
      publicId: r.user!.publicId,
      name: displayName(r.user!),
      discordId: r.user!.discord.id,
      avatar: r.user!.discord.avatar,
      glory: r.g.total,
      matches: r.g.matches,
      wins: r.g.wins,
    })),
  };
}

// ---------------------------------------------------------------- admin

function isAdmin(user: StoredUser): boolean {
  return ADMIN_DISCORD_IDS.has(user.discord.id);
}

const GAME_HOST_FILE = gameHostFile(DATA_DIR);

async function gameHostStatus() {
  const choice = readGameHostChoice(GAME_HOST_FILE);
  const [vpsUp, pcUp] = await Promise.all([
    isGameHostUp("vps"),
    isGameHostUp("pc"),
  ]);
  return {
    choice,
    active: activeGameHost(choice, pcUp),
    hosts: { vps: { up: vpsUp }, pc: { up: pcUp } },
  };
}

async function gameHostRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
) {
  const user = await userFromBearer(req);
  if (!user) return sendJson(res, 401, { error: "unauthorized" });
  if (!isAdmin(user)) return sendJson(res, 403, { error: "forbidden" });
  if (req.method === "PUT") {
    let host: unknown;
    try {
      host = (JSON.parse(await readBody(req, 1024)) as { host?: unknown }).host;
    } catch {
      return sendJson(res, 400, { error: "bad request" });
    }
    if (!isGameHost(host)) return sendJson(res, 400, { error: "bad host" });
    writeGameHostChoice(GAME_HOST_FILE, host);
    console.log(`[game-host] ${displayName(user)} chose the ${host}`);
  }
  return sendJson(res, 200, await gameHostStatus());
}

// ---------------------------------------------------------------- server

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const route = `${req.method} ${url.pathname.replace(/\/+$/, "") || "/"}`;
    const gameMatch = /^POST \/game\/([A-Za-z0-9_-]{1,64})$/.exec(route);
    if (gameMatch) return await archiveGame(gameMatch[1], req, res);
    switch (route) {
      case "GET /glory/leaderboard":
        return sendJson(res, 200, gloryLeaderboard());
      case "GET /auth/login/discord":
        return startDiscordLogin(url, res);
      case "GET /auth/callback/discord":
        return await finishDiscordLogin(url, res);
      case "POST /auth/refresh": {
        const found = sessionFromCookie(req);
        const user = found ? store.users[found.session.userId] : undefined;
        if (!found || !user)
          return sendJson(res, 401, { error: "not signed in" });
        return sendJson(res, 200, {
          jwt: await signJwt(user),
          expiresIn: JWT_TTL_SECONDS,
        });
      }
      case "POST /auth/logout":
      case "POST /auth/revoke": {
        const found = sessionFromCookie(req);
        if (found) {
          if (route.endsWith("revoke")) {
            for (const [k, s] of Object.entries(store.sessions)) {
              if (s.userId === found.session.userId) delete store.sessions[k];
            }
          } else {
            delete store.sessions[found.key];
          }
          saveStore();
        }
        return sendJson(
          res,
          200,
          { ok: true },
          { "Set-Cookie": sessionCookie("", requestOrigin(req), 0) },
        );
      }
      case "GET /admin/game-host":
      case "PUT /admin/game-host":
        return await gameHostRoute(req, res);
      case "GET /.well-known/jwks.json":
        return sendJson(res, 200, { keys: [keys.publicJwk] });
      case "PUT /users/@me/username":
        return await setUsername(req, res);
      case "GET /users/@me": {
        const user = await userFromBearer(req);
        if (!user) return sendJson(res, 401, { error: "unauthorized" });
        return sendJson(res, 200, userMeFor(user));
      }
      default:
        // Shop, stats, clans etc. live only on the hosted API.
        return sendJson(res, 404, { error: "not available on a local server" });
    }
  } catch (e) {
    console.error("local-auth error", e);
    if (!res.headersSent) sendJson(res, 500, { error: "internal error" });
  }
});

server.listen(PORT, () => {
  console.log(`Local auth service on http://localhost:${PORT}`);
  console.log(`Admins (ADMIN_DISCORD_IDS): ${ADMIN_DISCORD_IDS.size}`);
  console.log(
    discordConfigured
      ? `Discord sign-in enabled for: ${PUBLIC_URLS.join(", ")}`
      : "Discord sign-in disabled: set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in local-auth/.env",
  );
});
