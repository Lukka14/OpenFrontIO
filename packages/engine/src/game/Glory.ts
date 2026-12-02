import { PlayerType, Team } from "@openfront/engine-api/game/GameTypes";
import {
  GOLD_INDEX_STEAL,
  GOLD_INDEX_TRADE,
  GOLD_INDEX_TRAIN_OTHER,
  GOLD_INDEX_TRAIN_SELF,
  GOLD_INDEX_WAR,
  GOLD_INDEX_WORK,
  Glory,
  PLAYER_INDEX_HUMAN,
  PlayerStats,
  TILE_INDEX_PEAK,
} from "@openfront/engine-api/StatsSchemas";
import { Player } from "./Game";

// Glory: the self-hosted points stat, awarded once per match when it ends.
//
// Deterministic on purpose: every client computes it inside the simulation
// and the server's winner vote compares the resulting stats, so it may only
// use integer inputs, + - * / and Math.sqrt (which IEEE 754 requires to be
// correctly rounded, unlike Math.log / Math.pow), rounded to integers.
//
// Parts (humans who spawned only; bots and nations get none):
//   place       finishing place among humans, best = full points, scaled up
//               with the number of humans (a 20-player match is worth more)
//   territory   share of the map held x minutes held, plus the peak share
//   gold        gold earned (not donations received), diminishing
//   population  troops held over time, diminishing
//   survival    minutes alive
//   conquests   human players eliminated (nations and bots give nothing)
//   betrayals   subtracted for every alliance broken
// Winning (as the player, or on the winning team) doubles the total: `win`
// is the amount the doubling added.
//
// Long and rich matches are meant to pay more. Parts still have soft caps:
// past the cap a part keeps growing, but only by the square root of the
// excess, so no single part runs away with the total.

const TICKS_PER_MINUTE = 600; // 10 ticks a second (GameImpl.elapsedGameSeconds)

export const GLORY = {
  WIN_MULTIPLIER: 2,
  PLACE_MAX: 50,
  TERRITORY_PER_SHARE_MINUTE: 25, // 10% of the map for 20 minutes = 2 -> 50
  TERRITORY_PEAK: 100, // x peak share of the map: 30% at your best -> 30
  TERRITORY_SOFT_CAP: 300,
  GOLD_SCALE: 2.5, // 1M gold -> 25, 5M -> 56, 100M -> 250
  GOLD_SOFT_CAP: 300,
  POPULATION_SCALE: 0.6, // 500k troops for 20 minutes -> 60
  POPULATION_SOFT_CAP: 300,
  SURVIVAL_PER_MINUTE: 2,
  SURVIVAL_SOFT_CAP: 120,
  CONQUEST_PLAYER: 20,
  CONQUESTS_SOFT_CAP: 100,
  BETRAYAL: 10,
} as const;

const n = (v: bigint | undefined): number => (v === undefined ? 0 : Number(v));

/** Up to `cap` as is; past it, only the square root of the excess is added. */
export function softCap(value: number, cap: number): number {
  return Math.round(value <= cap ? value : cap + Math.sqrt(value - cap));
}

function goldEarned(s: NonNullable<PlayerStats>): number {
  const g = s.gold ?? [];
  let total = 0;
  for (const i of [
    GOLD_INDEX_WORK,
    GOLD_INDEX_WAR,
    GOLD_INDEX_TRADE,
    GOLD_INDEX_STEAL,
    GOLD_INDEX_TRAIN_SELF,
    GOLD_INDEX_TRAIN_OTHER,
  ]) {
    total += n(g[i]);
  }
  return total;
}

export type GloryInputs = {
  humans: Player[]; // every human who spawned, in a deterministic order
  winner: Player | Team;
  landTiles: number;
  stats: (p: Player) => PlayerStats | null;
};

/** Glory for every human who spawned, keyed by the Player. */
export function computeGlory(input: GloryInputs): Map<Player, Glory> {
  const { humans, winner, stats } = input;
  const out = new Map<Player, Glory>();
  const count = humans.length;
  if (count === 0) return out;

  const isWinner = (p: Player) =>
    typeof winner === "string" ? p.team() === winner : p === winner;

  // Finishing order: winners, then survivors by land held, then the
  // eliminated by how late they fell. Ties break on smallID so every
  // client sorts identically.
  const ranked = [...humans].sort((a, b) => {
    const wa = isWinner(a) ? 1 : 0;
    const wb = isWinner(b) ? 1 : 0;
    if (wa !== wb) return wb - wa;
    const aa = a.isAlive() ? 1 : 0;
    const ab = b.isAlive() ? 1 : 0;
    if (aa !== ab) return ab - aa;
    if (aa === 1) {
      const t = b.numTilesOwned() - a.numTilesOwned();
      if (t !== 0) return t;
    } else {
      const k = n(stats(b)?.killedAt) - n(stats(a)?.killedAt);
      if (k !== 0) return k;
    }
    return a.smallID() - b.smallID();
  });
  const placeOf = new Map<Player, number>();
  ranked.forEach((p, i) => placeOf.set(p, isWinner(p) ? 0 : i));

  // 3 players -> x1.3, 10 -> x2, 20 or more -> x3.
  const scale = 1 + Math.min(count, 20) / 10;
  const land = Math.max(1, input.landTiles);

  for (const p of humans) {
    const s = stats(p) ?? {};

    const place =
      count < 2
        ? 0
        : Math.round(
            (GLORY.PLACE_MAX * scale * (count - 1 - placeOf.get(p)!)) /
              (count - 1),
          );

    const shareMinutes = n(s.tileTicks) / land / TICKS_PER_MINUTE;
    const peakShare = Math.min(1, n(s.tiles?.[TILE_INDEX_PEAK]) / land);
    const territory = softCap(
      GLORY.TERRITORY_PER_SHARE_MINUTE * shareMinutes +
        GLORY.TERRITORY_PEAK * peakShare,
      GLORY.TERRITORY_SOFT_CAP,
    );

    const gold = softCap(
      GLORY.GOLD_SCALE * Math.sqrt(goldEarned(s) / 10_000),
      GLORY.GOLD_SOFT_CAP,
    );

    // Troop-minutes, in thousands.
    const troopMinutesK = n(s.troopTicks) / TICKS_PER_MINUTE / 1000;
    const population = softCap(
      GLORY.POPULATION_SCALE * Math.sqrt(troopMinutesK),
      GLORY.POPULATION_SOFT_CAP,
    );

    const conquests = softCap(
      n(s.conquests?.[PLAYER_INDEX_HUMAN]) * GLORY.CONQUEST_PLAYER,
      GLORY.CONQUESTS_SOFT_CAP,
    );

    const survival = softCap(
      (GLORY.SURVIVAL_PER_MINUTE * n(s.aliveTicks)) / TICKS_PER_MINUTE,
      GLORY.SURVIVAL_SOFT_CAP,
    );

    const betrayals = n(s.betrayals) * GLORY.BETRAYAL;

    const earned = Math.max(
      0,
      place + territory + gold + population + survival + conquests - betrayals,
    );
    // The bonus a win adds: the doubling of everything else.
    const win = isWinner(p) ? earned * (GLORY.WIN_MULTIPLIER - 1) : 0;
    out.set(p, {
      total: earned + win,
      win,
      place,
      territory,
      gold,
      population,
      conquests,
      betrayals,
      survival,
    });
  }
  return out;
}

export function isGloryHuman(p: Player): boolean {
  return p.type() === PlayerType.Human && p.hasSpawned();
}
