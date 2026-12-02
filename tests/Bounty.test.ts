import {
  GameMode,
  PlayerInfo,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import { MIN_PLAYER_BOUNTY } from "@openfront/engine/game/Bounties";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "./util/Setup";

const M = 1_000_000n;

function add(game: Game, id: string, type: PlayerType, x: number, gold = 0n) {
  game.addPlayer(new PlayerInfo(id, type, null, id));
  const p = game.player(id);
  p.conquer(game.ref(x, 5)); // alive: owns a tile
  if (gold > 0n) p.addGold(gold);
  return p;
}

describe("Bounties", () => {
  let game: Game;
  let alice: Player;
  let bob: Player;
  let carol: Player;

  beforeEach(async () => {
    game = await setup("plains");
    alice = add(game, "alice", PlayerType.Human, 1, 100n * M);
    bob = add(game, "bob", PlayerType.Human, 10, 100n * M);
    carol = add(game, "carol", PlayerType.Human, 20, 100n * M);
  });

  test("placing takes the gold up front and puts it on the target", () => {
    expect(game.placeBounty(alice, bob, 10n * M)).toBeNull();
    expect(alice.gold()).toBe(90n * M);
    expect(game.bountyOn(bob)).toBe(10n * M);
    expect(game.bountyTargetOf(alice)).toBe(bob);
  });

  test("the minimum is 10M for players, and you need the gold", () => {
    expect(game.placeBounty(alice, bob, MIN_PLAYER_BOUNTY - 1n)).not.toBeNull();
    expect(game.placeBounty(alice, bob, 500n * M)).not.toBeNull();
    expect(alice.gold()).toBe(100n * M);
    expect(game.bountyOn(bob)).toBe(0n);
  });

  test("no bounties on yourself; one target at a time, but you can add to it", () => {
    expect(game.placeBounty(alice, alice, 10n * M)).not.toBeNull();
    expect(game.placeBounty(alice, bob, 10n * M)).toBeNull();
    expect(game.placeBounty(alice, carol, 10n * M)).not.toBeNull();
    expect(game.placeBounty(alice, bob, 5n * M)).toBeNull(); // adding: no minimum
    expect(game.bountyOn(bob)).toBe(15n * M);
  });

  test("bounties stack, and removing one forfeits it and frees the setter", () => {
    game.placeBounty(alice, bob, 10n * M);
    game.placeBounty(carol, bob, 15n * M);
    expect(game.bountyOn(bob)).toBe(25n * M);

    expect(game.removeBounty(alice, bob)).toBeNull();
    expect(game.bountyOn(bob)).toBe(15n * M);
    expect(alice.gold()).toBe(90n * M); // not refunded
    expect(game.bountyTargetOf(alice)).toBeNull();
    expect(game.placeBounty(alice, carol, 10n * M)).toBeNull();
  });

  test("the human who conquers the target collects everything", () => {
    game.placeBounty(alice, bob, 10n * M);
    game.placeBounty(carol, bob, 15n * M);
    const before = carol.gold();
    game.conquerPlayer(carol, bob);
    // carol gets the bounty (plus whatever conquest gold bob had).
    expect(carol.gold() - before).toBeGreaterThanOrEqual(25n * M);
    expect(game.bountyOn(bob)).toBe(0n);
    expect(game.bountyTargetOf(alice)).toBeNull();
  });

  test("conquered by a nation, the bounty is lost", () => {
    const nation = add(game, "nation", PlayerType.Nation, 30);
    game.placeBounty(alice, bob, 10n * M);
    game.conquerPlayer(nation, bob);
    expect(game.bountyOn(bob)).toBe(0n);
    expect(nation.gold()).toBeLessThan(10n * M);
  });

  test("the spectating host's bounties are free, any amount, any number of targets", () => {
    expect(game.placeBounty(null, bob, 1n)).toBeNull();
    expect(game.placeBounty(null, carol, 3n * M)).toBeNull();
    expect(game.bountyOn(bob)).toBe(1n);
    expect(game.bountyOn(carol)).toBe(3n * M);
    expect(game.removeBounty(null, bob)).toBeNull();
    expect(game.bountyOn(bob)).toBe(0n);
  });
});

describe("Bounties in team games", () => {
  test("no bounties on teammates", async () => {
    const game = await setup(
      "plains",
      { gameMode: GameMode.Team, playerTeams: 2 },
      [
        new PlayerInfo("p1", PlayerType.Human, "c1", "p1", false, null, [], 0),
        new PlayerInfo("p2", PlayerType.Human, "c2", "p2", false, null, [], 0),
      ],
    );
    const p1 = game.player("p1");
    const p2 = game.player("p2");
    p1.conquer(game.ref(1, 5));
    p2.conquer(game.ref(10, 5));
    p1.addGold(100n * M);
    expect(p1.isOnSameTeam(p2)).toBe(true);
    expect(game.placeBounty(p1, p2, 10n * M)).not.toBeNull();
  });
});
