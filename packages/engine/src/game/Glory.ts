import { PlayerType, Team } from "@openfront/engine-api/game/GameTypes";
import {
  GOLD_INDEX_STEAL,
  GOLD_INDEX_TRADE,
  GOLD_INDEX_TRAIN_OTHER,
  GOLD_INDEX_TRAIN_SELF,
  GOLD_INDEX_WAR,
  GOLD_INDEX_WORK,
  Glory,
  PLAYER_INDEX_BOT,
  PLAYER_INDEX_HUMAN,
  PLAYER_INDEX_NATION,
  PlayerStats,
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
//   win         winning player, or every member of the winning team
//   place       finishing place among humans, best = full points
//   territory   share of the map held, times minutes held
//   gold        all gold earned (not donations received), diminishing
//   population  troops held over time, diminishing
//   conquests   players, nations and bots eliminated
//   betrayals   subtracted for every alliance broken
// win and place are scaled up with the number of human opponents, so winning
// a 20-player match is worth more than winning a 3-player one.

const TICKS_PER_MINUTE = 600; // 10 ticks a second (GameImpl.elapsedGameSeconds)

export const GLORY = {
  WIN: 100,
  PLACE_MAX: 50,
  TERRITORY_PER_SHARE_MINUTE: 25, // 10% of the map for 20 minutes = 2 -> 50
  TERRITORY_MAX: 150,
  GOLD_SCALE: 2.5, // 1M gold -> 25, 5M -> 56
  GOLD_MAX: 80,
  POPULATION_SCALE: 0.6, // 500k troops for 20 minutes -> 60
  POPULATION_MAX: 75,
  CONQUEST_HUMAN: 15,
  CONQUEST_NATION: 5,
  CONQUEST_BOT: 1,
  CONQUESTS_MAX: 100,
  BETRAYAL: 10,
} as const;

const n = (v: bigint | undefined): number => (v === undefined ? 0 : Number(v));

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

    const win = isWinner(p) ? Math.round(GLORY.WIN * scale) : 0;

    const place =
      count < 2
        ? 0
        : Math.round(
            (GLORY.PLACE_MAX * scale * (count - 1 - placeOf.get(p)!)) /
              (count - 1),
          );

    const shareMinutes = n(s.tileTicks) / land / TICKS_PER_MINUTE;
    const territory = Math.min(
      GLORY.TERRITORY_MAX,
      Math.round(GLORY.TERRITORY_PER_SHARE_MINUTE * shareMinutes),
    );

    const gold = Math.min(
      GLORY.GOLD_MAX,
      Math.round(GLORY.GOLD_SCALE * Math.sqrt(goldEarned(s) / 10_000)),
    );

    // Troop-minutes, in thousands.
    const troopMinutesK = n(s.troopTicks) / TICKS_PER_MINUTE / 1000;
    const population = Math.min(
      GLORY.POPULATION_MAX,
      Math.round(GLORY.POPULATION_SCALE * Math.sqrt(troopMinutesK)),
    );

    const c = s.conquests ?? [];
    const conquests = Math.min(
      GLORY.CONQUESTS_MAX,
      n(c[PLAYER_INDEX_HUMAN]) * GLORY.CONQUEST_HUMAN +
        n(c[PLAYER_INDEX_NATION]) * GLORY.CONQUEST_NATION +
        n(c[PLAYER_INDEX_BOT]) * GLORY.CONQUEST_BOT,
    );

    const betrayals = n(s.betrayals) * GLORY.BETRAYAL;

    const total = Math.max(
      0,
      win + place + territory + gold + population + conquests - betrayals,
    );
    out.set(p, {
      total,
      win,
      place,
      territory,
      gold,
      population,
      conquests,
      betrayals,
    });
  }
  return out;
}

export function isGloryHuman(p: Player): boolean {
  return p.type() === PlayerType.Human && p.hasSpawned();
}
