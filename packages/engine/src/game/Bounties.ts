import { PlayerID, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { BountyEntry } from "@openfront/engine-api/game/GameUpdates";
import { Player } from "./Game";

// OpenPlus bounties.
//
// A player puts gold on another player's head; the human who conquers that
// player (GameImpl.conquerPlayer) collects the total. Rules:
//   - a player has at most one bounty at a time, at least MIN_PLAYER_BOUNTY,
//     paid from their gold up front. They may add to it, or remove it (the
//     gold is lost), and then put one on someone else;
//   - bounties stack: the reward is everyone's contributions summed;
//   - never on yourself or a teammate; anyone else who conquers the target
//     collects, including someone who paid into it;
//   - the spectating host puts free bounties of any amount on any number of
//     players (the server only lets the lobby creator send those);
//   - if a nation or bot conquers the target, or the target dies some other
//     way, or the match ends first, the gold is lost.
//
// All state is plain maps keyed by PlayerID, so every client derives the same
// result from the same intents (the simulation is deterministic).

export const MIN_PLAYER_BOUNTY = 10_000_000n;

// Key for the spectating host's contributions (never a PlayerID).
export const HOST_SETTER = "#host";

export class Bounties {
  // target PlayerID -> setter key (PlayerID or HOST_SETTER) -> gold
  private byTarget = new Map<PlayerID, Map<string, bigint>>();

  place(setter: Player | null, target: Player, gold: bigint): string | null {
    if (!target.isAlive()) return "target is not alive";
    if (target.type() === PlayerType.Bot) return "bots can't have bounties";
    if (gold <= 0n) return "amount must be positive";

    if (setter !== null) {
      if (!setter.isAlive()) return "setter is not alive";
      if (setter === target) return "can't put a bounty on yourself";
      if (setter.isOnSameTeam(target))
        return "can't put a bounty on a teammate";
      const current = this.targetOf(setter.id());
      if (current !== null && current !== target.id()) {
        return "already has a bounty on another player";
      }
      const existing = this.byTarget.get(target.id())?.get(setter.id()) ?? 0n;
      if (existing + gold < MIN_PLAYER_BOUNTY) return "below the minimum";
      if (setter.gold() < gold) return "not enough gold";
      setter.removeGold(gold);
    }

    const key = setter === null ? HOST_SETTER : setter.id();
    let entry = this.byTarget.get(target.id());
    if (entry === undefined) {
      entry = new Map();
      this.byTarget.set(target.id(), entry);
    }
    entry.set(key, (entry.get(key) ?? 0n) + gold);
    return null;
  }

  /** Removes the setter's contribution on `target`. The gold is lost. */
  remove(setter: Player | null, target: Player): string | null {
    const key = setter === null ? HOST_SETTER : setter.id();
    const entry = this.byTarget.get(target.id());
    if (entry === undefined || !entry.has(key)) return "no bounty to remove";
    entry.delete(key);
    if (entry.size === 0) this.byTarget.delete(target.id());
    return null;
  }

  totalOn(target: PlayerID): bigint {
    let total = 0n;
    for (const gold of this.byTarget.get(target)?.values() ?? []) {
      total += gold;
    }
    return total;
  }

  /** The target the given player currently has a bounty on. */
  targetOf(setter: PlayerID): PlayerID | null {
    for (const [target, entry] of this.byTarget) {
      if (entry.has(setter)) return target;
    }
    return null;
  }

  /** Removes every bounty on `target` and returns their total. */
  takeAll(target: PlayerID): bigint {
    const total = this.totalOn(target);
    this.byTarget.delete(target);
    return total;
  }

  isEmpty(): boolean {
    return this.byTarget.size === 0;
  }

  /** The board as the client draws it. */
  entries(): BountyEntry[] {
    const out: BountyEntry[] = [];
    for (const [target, entry] of this.byTarget) {
      out.push({
        target,
        total: Number(this.totalOn(target)),
        contributions: [...entry].map(([setter, gold]) => ({
          setter: setter === HOST_SETTER ? null : setter,
          gold: Number(gold),
        })),
      });
    }
    return out.sort(
      (a, b) => b.total - a.total || (a.target < b.target ? -1 : 1),
    );
  }

  // Snapshot rows: [target, setter key, gold as a decimal string].
  snapshot(): [string, string, string][] {
    const rows: [string, string, string][] = [];
    for (const [target, entry] of this.byTarget) {
      for (const [setter, gold] of entry) {
        rows.push([target, setter, gold.toString()]);
      }
    }
    return rows;
  }

  restore(rows: [string, string, string][] | undefined): void {
    this.byTarget = new Map();
    for (const [target, setter, gold] of rows ?? []) {
      let entry = this.byTarget.get(target);
      if (entry === undefined) {
        entry = new Map();
        this.byTarget.set(target, entry);
      }
      entry.set(setter, BigInt(gold));
    }
  }
}
