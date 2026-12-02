import { gloryCheats } from "@openfront/engine-api/GloryRules";
import { PlayerStats } from "@openfront/engine-api/StatsSchemas";
import { describe, expect, test } from "vitest";
import { Player } from "../packages/engine/src/game/Game";
import {
  computeGlory,
  GLORY,
  softCap,
} from "../packages/engine/src/game/Glory";

type Fake = {
  id: number;
  team?: string;
  alive?: boolean;
  tiles?: number;
  stats?: PlayerStats;
};

function players(fakes: Fake[]) {
  const map = new Map<Player, PlayerStats>();
  const list = fakes.map((f) => {
    const p = {
      smallID: () => f.id,
      team: () => f.team ?? null,
      isAlive: () => f.alive ?? true,
      numTilesOwned: () => f.tiles ?? 0,
    } as unknown as Player;
    map.set(p, f.stats ?? {});
    return p;
  });
  return { list, stats: (p: Player) => map.get(p) ?? null };
}

const MINUTE = 600n; // ticks

describe("computeGlory", () => {
  test("winning doubles the Glory earned; win is the amount the doubling added", () => {
    const { list, stats } = players([
      { id: 1, stats: { aliveTicks: 10n * MINUTE } },
      { id: 2, alive: false },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[0],
      landTiles: 1000,
      stats,
    });
    const place = Math.round(GLORY.PLACE_MAX * (1 + 2 / 10)); // 60
    const survival = 10 * GLORY.SURVIVAL_PER_MINUTE; // 20
    expect(g.get(list[0])).toMatchObject({
      place,
      survival,
      win: place + survival,
      total: 2 * (place + survival),
    });
    expect(g.get(list[1])).toMatchObject({ win: 0, place: 0, total: 0 });
  });

  test("territory: share of the map times minutes held, plus the peak share", () => {
    // 10% of a 1000-tile map for 20 minutes = 2 share-minutes; peak 30%.
    const { list, stats } = players([
      {
        id: 1,
        stats: { tileTicks: 100n * 20n * MINUTE, tiles: [300n, 0n, 0n] },
      },
      { id: 2 },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[1],
      landTiles: 1000,
      stats,
    });
    expect(g.get(list[0])!.territory).toBe(
      2 * GLORY.TERRITORY_PER_SHARE_MINUTE + 0.3 * GLORY.TERRITORY_PEAK,
    );
  });

  test("soft caps: past the cap only the square root of the excess is added", () => {
    expect(softCap(50, 100)).toBe(50);
    expect(softCap(100, 100)).toBe(100);
    expect(softCap(200, 100)).toBe(110); // 100 + sqrt(100)
    expect(softCap(10_100, 100)).toBe(200); // 100 + sqrt(10000)
  });

  test("the 60-minute, 2B gold, 8M troops example", () => {
    // 30% of the map on average for 60 minutes, 40% peak, 2B gold earned,
    // 8M troops on average, alive the whole time.
    const ticks = 60n * MINUTE;
    const { list, stats } = players([
      {
        id: 1,
        stats: {
          tileTicks: 300n * ticks,
          tiles: [400n, 0n, 0n],
          gold: [2_000_000_000n],
          troopTicks: 8_000_000n * ticks,
          aliveTicks: ticks,
        },
      },
      { id: 2 },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[1],
      landTiles: 1000,
      stats,
    })!.get(list[0])!;
    expect(g.territory).toBe(314); // 490 -> 300 + sqrt(190)
    expect(g.gold).toBe(329); // 1118 -> 300 + sqrt(818)
    expect(g.population).toBe(311); // 416 -> 300 + sqrt(116)
    expect(g.survival).toBe(120); // 2 x 60, at the cap
  });

  test("survival: 2 a minute alive, soft-capped", () => {
    const { list, stats } = players([
      { id: 1, stats: { aliveTicks: 120n * MINUTE } },
      { id: 2 },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[1],
      landTiles: 1000,
      stats,
    });
    // 240 -> 120 + sqrt(120)
    expect(g.get(list[0])!.survival).toBe(Math.round(120 + Math.sqrt(120)));
  });

  test("gold excludes donations received and has diminishing returns", () => {
    const oneMillion = 1_000_000n;
    const { list, stats } = players([
      // work, war, trade, steal, trainSelf, trainOther, donationReceived
      {
        id: 1,
        stats: { gold: [oneMillion, 0n, 0n, 0n, 0n, 0n, 50n * oneMillion] },
      },
      { id: 2, stats: { gold: [4n * oneMillion] } },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[1],
      landTiles: 1000,
      stats,
    });
    expect(g.get(list[0])!.gold).toBe(Math.round(GLORY.GOLD_SCALE * 10)); // 1M
    expect(g.get(list[1])!.gold).toBe(Math.round(GLORY.GOLD_SCALE * 20)); // 4M
  });

  test("only human players eliminated count as conquests; betrayals subtract; never below zero", () => {
    const { list, stats } = players([
      // [humans, nations, bots]
      { id: 1, stats: { conquests: [2n, 7n, 300n] } },
      { id: 2, alive: false, stats: { betrayals: 50n } },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[0],
      landTiles: 1000,
      stats,
    });
    expect(g.get(list[0])!.conquests).toBe(2 * GLORY.CONQUEST_PLAYER);
    expect(g.get(list[1])!.betrayals).toBe(50 * GLORY.BETRAYAL);
    expect(g.get(list[1])!.total).toBe(0);
  });

  test("every member of the winning team gets the doubling; places follow land, then survival", () => {
    const { list, stats } = players([
      { id: 1, team: "red", tiles: 5 },
      { id: 2, team: "red", tiles: 50 },
      { id: 3, team: "blue", tiles: 40 },
      { id: 4, team: "blue", alive: false, stats: { killedAt: 900n } },
      { id: 5, team: "blue", alive: false, stats: { killedAt: 100n } },
    ]);
    const g = computeGlory({
      humans: list,
      winner: "red",
      landTiles: 1000,
      stats,
    });
    const row = (i: number) => g.get(list[i])!;
    expect(row(0).win).toBe(row(0).total / 2);
    expect(row(1).win).toBe(row(1).total / 2);
    expect(row(0).win).toBeGreaterThan(0);
    expect(row(2).win).toBe(0);
    expect(row(0).place).toBe(row(1).place); // winners share first place
    expect(row(2).place).toBeGreaterThan(row(3).place); // alive beats eliminated
    expect(row(3).place).toBeGreaterThan(row(4).place); // fell later beats earlier
    expect(row(4).place).toBe(0);
  });
});

describe("gloryCheats", () => {
  test("a normal lobby counts", () => {
    expect(
      gloryCheats({
        infiniteGold: false,
        infiniteTroops: false,
        instantBuild: false,
      }),
    ).toEqual([]);
    expect(gloryCheats(undefined)).toEqual([]);
    expect(gloryCheats({ hostCheats: {} })).toEqual([]);
  });

  test("cheat settings keep Glory off the leaderboard", () => {
    expect(gloryCheats({ infiniteGold: true, instantBuild: true })).toEqual([
      "infiniteGold",
      "instantBuild",
    ]);
    expect(gloryCheats({ infiniteTroops: true })).toEqual(["infiniteTroops"]);
    expect(gloryCheats({ hostCheats: { goldMultiplier: 5 } })).toEqual([
      "hostCheats",
    ]);
  });
});
