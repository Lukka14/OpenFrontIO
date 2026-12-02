import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { meteorMagnitude } from "@openfront/engine/execution/NukeExecution";
import {
  METEOR_COUNT,
  WorldEventsExecution,
} from "@openfront/engine/execution/WorldEventsExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";
import { executeTicks } from "./util/utils";

function humans(n: number) {
  return Array.from(
    { length: n },
    (_, i) => new PlayerInfo(`h${i}`, PlayerType.Human, `c${i}`, `h${i}`),
  );
}

async function gameWith(n: number, extra: Record<string, unknown> = {}) {
  const game = await setup(
    "plains",
    { instantBuild: true, ...extra },
    humans(n),
  );
  const players: Player[] = [];
  for (let i = 0; i < n; i++) {
    const p = game.player(`h${i}`);
    p.conquer(game.ref(2 + i * 6, 5));
    players.push(p);
  }
  return { game, players };
}

describe("World events", () => {
  test("gold rush doubles worker gold, plague halves troop growth", async () => {
    const { game, players } = await gameWith(2);
    expect(game.goldIncomeMultiplier()).toBe(1);
    expect(game.troopGrowthMultiplier(players[0])).toBe(1);

    game.setGoldRushUntil(game.ticks() + 100);
    game.setPlagueUntil(game.ticks() + 100);
    expect(game.goldIncomeMultiplier()).toBe(2);
    expect(game.troopGrowthMultiplier(players[0])).toBe(0.5);

    executeTicks(game, 101);
    expect(game.goldIncomeMultiplier()).toBe(1);
    expect(game.troopGrowthMultiplier(players[0])).toBe(1);
  });

  test("a requested event starts on the next tick", async () => {
    const { game } = await gameWith(2);
    game.addExecution(new WorldEventsExecution());
    executeTicks(game, 1);
    game.requestWorldEvent("gold_rush");
    executeTicks(game, 1);
    expect(game.goldIncomeMultiplier()).toBe(2);
  });

  test("a meteor shower drops 60 meteors that blow up land", async () => {
    const { game, players } = await gameWith(2);
    const land = () => players.reduce((n, p) => n + p.numTilesOwned(), 0);
    // Give the players lots of land to hit.
    for (let x = 0; x < game.width(); x++) {
      for (let y = 0; y < game.height(); y++) {
        const t = game.ref(x, y);
        if (game.isLand(t) && !game.hasOwner(t)) players[x % 2].conquer(t);
      }
    }
    const before = land();
    game.addExecution(new WorldEventsExecution());
    executeTicks(game, 1);
    game.requestWorldEvent("meteors");
    let launched = 0;
    for (let i = 0; i < 400; i++) {
      game.executeNextTick();
      launched = Math.max(
        launched,
        game
          .units(UnitType.AtomBomb)
          .filter((u) => u.owner() === game.meteorOwner()).length,
      );
    }
    expect(launched).toBeGreaterThan(0);
    expect(land()).toBeLessThan(before);
    // The meteors are over and no player was charged or blamed.
    expect(game.units(UnitType.AtomBomb)).toHaveLength(0);
    expect(METEOR_COUNT).toBe(60);
  });

  test("a meteor is 1.25x an atom bomb", () => {
    // The real atom bomb (Config.nukeMagnitudes); the test config shrinks it.
    expect(meteorMagnitude({ inner: 12, outer: 30 })).toEqual({
      inner: 15,
      outer: 38,
    });
  });
});

describe("Underdog boost", () => {
  async function tick(game: Game) {
    game.addExecution(new WorldEventsExecution());
    executeTicks(game, 60);
  }

  test("with 5 humans alive, the smallest population gets +50% troop growth", async () => {
    const { game, players } = await gameWith(5);
    players.forEach((p, i) => p.addTroops(1000 * (i + 1)));
    players[3].removeTroops(players[3].troops() - 10); // the underdog
    await tick(game);
    expect(game.underdog()).toBe(players[3].id());
    expect(game.troopGrowthMultiplier(players[3])).toBe(1.5);
    expect(game.troopGrowthMultiplier(players[0])).toBe(1);
  });

  test("no underdog with fewer than 5 humans", async () => {
    const { game } = await gameWith(4);
    await tick(game);
    expect(game.underdog()).toBeNull();
  });

  test("in a Test Room, nations count as humans", async () => {
    const { game } = await gameWith(1, { testRoom: true });
    const nation = new PlayerInfo("n", PlayerType.Nation, null, "n");
    game.addPlayer(nation);
    expect(game.isHumanLike(game.player("n"))).toBe(true);
  });
});
