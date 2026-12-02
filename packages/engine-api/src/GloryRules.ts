// Which lobby settings keep a match's Glory off the all-time leaderboard.
// The end-of-match board still shows it; the login service just doesn't save
// it (local-auth/server.ts). Shared so both say the same thing.

type CheatConfig = {
  infiniteGold?: boolean;
  infiniteTroops?: boolean;
  instantBuild?: boolean;
  hostCheats?: {
    infiniteGold?: boolean;
    infiniteTroops?: boolean;
    goldMultiplier?: number | null;
    startingGold?: number | null;
  } | null;
};

export type GloryCheat =
  | "infiniteGold"
  | "infiniteTroops"
  | "instantBuild"
  | "hostCheats";

/** The cheat settings this match was played with; empty means Glory counts. */
export function gloryCheats(config: CheatConfig | undefined): GloryCheat[] {
  if (config === undefined) return [];
  const out: GloryCheat[] = [];
  if (config.infiniteGold) out.push("infiniteGold");
  if (config.infiniteTroops) out.push("infiniteTroops");
  if (config.instantBuild) out.push("instantBuild");
  const hc = config.hostCheats;
  if (
    hc &&
    (hc.infiniteGold ||
      hc.infiniteTroops ||
      (hc.goldMultiplier ?? null) !== null ||
      (hc.startingGold ?? null) !== null)
  ) {
    out.push("hostCheats");
  }
  return out;
}
