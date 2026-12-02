import { PlayerStats } from "@openfront/engine-api/StatsSchemas";
import { describe, expect, test } from "vitest";
import { Player } from "../packages/engine/src/game/Game";
import { computeGlory, GLORY } from "../packages/engine/src/game/Glory";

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
  test("a lone winner with no history gets the win and place points only", () => {
    const { list, stats } = players([{ id: 1 }, { id: 2, alive: false }]);
    const g = computeGlory({
      humans: list,
      winner: list[0],
      landTiles: 1000,
      stats,
    });
    const scale = 1 + 2 / 10;
    expect(g.get(list[0])).toMatchObject({
      win: Math.round(GLORY.WIN * scale),
      place: Math.round(GLORY.PLACE_MAX * scale),
      territory: 0,
      gold: 0,
      population: 0,
    });
    expect(g.get(list[1])).toMatchObject({ win: 0, place: 0, total: 0 });
  });

  test("territory is share of the map times minutes held, capped", () => {
    // 10% of a 1000-tile map for 20 minutes = 2 share-minutes.
    const { list, stats } = players([
      { id: 1, stats: { tileTicks: 100n * 20n * MINUTE } },
      { id: 2, stats: { tileTicks: 1000n * 600n * MINUTE } },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[1],
      landTiles: 1000,
      stats,
    });
    expect(g.get(list[0])!.territory).toBe(
      2 * GLORY.TERRITORY_PER_SHARE_MINUTE,
    );
    expect(g.get(list[1])!.territory).toBe(GLORY.TERRITORY_MAX);
  });

  test("gold excludes donations received and has diminishing returns", () => {
    const oneMillion = 1_000_000n;
    const { list, stats } = players([
      // work, war, trade, steal, trainSelf, trainOther, donationReceived
      {
        id: 1,
        stats: { gold: [oneMillion, 0n, 0n, 0n, 0n, 0n, 50n * oneMillion] },
      },
      { id: 2 },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[1],
      landTiles: 1000,
      stats,
    });
    expect(g.get(list[0])!.gold).toBe(Math.round(GLORY.GOLD_SCALE * 10)); // sqrt(100)
  });

  test("conquests and betrayals; the total never goes below zero", () => {
    const { list, stats } = players([
      { id: 1, stats: { conquests: [2n, 1n, 3n] } },
      { id: 2, alive: false, stats: { betrayals: 50n } },
    ]);
    const g = computeGlory({
      humans: list,
      winner: list[0],
      landTiles: 1000,
      stats,
    });
    expect(g.get(list[0])!.conquests).toBe(
      2 * GLORY.CONQUEST_HUMAN + GLORY.CONQUEST_NATION + 3 * GLORY.CONQUEST_BOT,
    );
    expect(g.get(list[1])!.betrayals).toBe(50 * GLORY.BETRAYAL);
    expect(g.get(list[1])!.total).toBe(0);
  });

  test("every member of the winning team gets the win; places follow land, then survival", () => {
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
    const scale = 1 + 5 / 10;
    expect(g.get(list[0])!.win).toBe(Math.round(GLORY.WIN * scale));
    expect(g.get(list[1])!.win).toBe(Math.round(GLORY.WIN * scale));
    expect(g.get(list[2])!.win).toBe(0);
    const place = (i: number) => g.get(list[i])!.place;
    expect(place(0)).toBe(place(1)); // winners share first place
    expect(place(2)).toBeGreaterThan(place(3)); // alive beats eliminated
    expect(place(3)).toBeGreaterThan(place(4)); // fell later beats fell earlier
    expect(place(4)).toBe(0);
  });
});
