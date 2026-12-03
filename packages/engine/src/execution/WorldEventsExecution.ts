import { MessageType, UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  METEOR_SHOWER_COUNT,
  WORLD_EVENT_DURATION_SECONDS,
  WORLD_EVENT_INTERVAL_SECONDS,
  WORLD_EVENT_KINDS,
  WORLD_EVENT_SOON_KEYS,
  WORLD_EVENT_START_KEYS,
  WORLD_EVENT_WARNING_SECONDS,
} from "@openfront/engine-api/WorldEvents";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { zInt } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, WorldEventKind } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type { ExecRecord, SnapshotReader } from "../snapshot/SnapshotContext";
import { NukeExecution } from "./NukeExecution";

// OpenPlus world events and the underdog boost.
//
// Every EVENT_INTERVAL (first one EVENT_INTERVAL into the match) one random
// event, announced WARNING ahead:
//   meteors    60 meteors over 30 s on random land; each is 1.25x an atom
//              bomb and SAMs can shoot it down (NukeExecution meteor mode)
//   gold_rush  worker gold income x2 for 60 s
//   plague     troop growth x0.5 for 60 s
// The Test Room's buttons start one at once (Game.requestWorldEvent).
//
// Underdog: while at least UNDERDOG_MIN_HUMANS humans are alive, the one
// with the smallest population (troops) grows troops +50% (GameImpl
// troopGrowthMultiplier). Re-picked every UNDERDOG_CHECK.
//
// Deterministic: randomness is seeded from the tick, and all inputs are game
// state, so every client agrees.

const TICKS_PER_SECOND = 10;
export const EVENT_INTERVAL = WORLD_EVENT_INTERVAL_SECONDS * TICKS_PER_SECOND;
const WARNING = WORLD_EVENT_WARNING_SECONDS * TICKS_PER_SECOND;
export const METEOR_COUNT = METEOR_SHOWER_COUNT;
const METEOR_EVERY =
  (WORLD_EVENT_DURATION_SECONDS.meteors * TICKS_PER_SECOND) / METEOR_COUNT; // 5 ticks
const GOLD_RUSH_DURATION =
  WORLD_EVENT_DURATION_SECONDS.gold_rush * TICKS_PER_SECOND;
const PLAGUE_DURATION = WORLD_EVENT_DURATION_SECONDS.plague * TICKS_PER_SECOND;
const UNDERDOG_CHECK = 5 * TICKS_PER_SECOND;
export const UNDERDOG_MIN_HUMANS = 5;

const KINDS = WORLD_EVENT_KINDS;
const SOON_KEYS = WORLD_EVENT_SOON_KEYS;
const START_KEYS = WORLD_EVENT_START_KEYS;

export class WorldEventsExecution implements Execution {
  private mg: Game | null = null;
  // Ticks since the match started (after spawn), for the schedule.
  private nextEventAt = EVENT_INTERVAL;
  private announced: WorldEventKind | null = null;
  // Meteor shower in progress: meteors still to drop (0 = none).
  private meteorsLeft = 0;

  init(mg: Game, ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    const mg = this.mg;
    if (mg === null) throw new Error("Not initialized");
    if (mg.getWinner() !== null) return;
    const t = Math.round(mg.elapsedGameSeconds() * TICKS_PER_SECOND);

    // Test Room button: start right away.
    const requested = mg.takeRequestedWorldEvent();
    if (requested !== null) this.start(mg, requested);

    if (this.announced === null && t === this.nextEventAt - WARNING) {
      this.announced = this.pick(mg);
      mg.displayMessage(
        SOON_KEYS[this.announced],
        MessageType.WORLD_EVENT,
        null,
      );
    }
    if (t >= this.nextEventAt) {
      this.start(mg, this.announced ?? this.pick(mg));
      this.announced = null;
      this.nextEventAt += EVENT_INTERVAL;
    }

    if (this.meteorsLeft > 0 && ticks % METEOR_EVERY === 0) {
      this.dropMeteor(mg, ticks);
      this.meteorsLeft--;
    }

    if (ticks % UNDERDOG_CHECK === 0) this.updateUnderdog(mg);
  }

  private pick(mg: Game): WorldEventKind {
    const allowed = mg.config().isUnitDisabled(UnitType.AtomBomb)
      ? KINDS.filter((k) => k !== "meteors")
      : [...KINDS];
    return new PseudoRandom(mg.ticks() * 31 + 7).randElement(allowed);
  }

  private start(mg: Game, kind: WorldEventKind): void {
    const now = mg.ticks();
    switch (kind) {
      case "meteors":
        if (mg.config().isUnitDisabled(UnitType.AtomBomb)) return;
        this.meteorsLeft = METEOR_COUNT;
        break;
      case "gold_rush":
        mg.setGoldRushUntil(now + GOLD_RUSH_DURATION);
        break;
      case "plague":
        mg.setPlagueUntil(now + PLAGUE_DURATION);
        break;
    }
    mg.displayMessage(START_KEYS[kind], MessageType.WORLD_EVENT, null);
  }

  private dropMeteor(mg: Game, ticks: number): void {
    const rand = new PseudoRandom(ticks * 7919 + this.meteorsLeft);
    // Random land tile; a few tries, then give this meteor up.
    for (let i = 0; i < 25; i++) {
      const x = rand.nextInt(0, mg.width());
      const y = rand.nextInt(0, mg.height());
      const dst = mg.ref(x, y);
      if (!mg.isLand(dst)) continue;
      // Falls from up and to the left of where it lands.
      const sx = Math.max(0, Math.min(mg.width() - 1, x - 30));
      const sy = Math.max(0, Math.min(mg.height() - 1, y - 60));
      mg.addExecution(
        new NukeExecution(
          UnitType.AtomBomb,
          mg.meteorOwner(),
          dst,
          mg.ref(sx, sy),
          -1,
          0,
          true,
          true,
        ),
      );
      return;
    }
  }

  private updateUnderdog(mg: Game): void {
    const humans = mg.players().filter((p) => p.isAlive() && mg.isHumanLike(p));
    let next: Player | null = null;
    if (humans.length >= UNDERDOG_MIN_HUMANS) {
      for (const p of humans) {
        if (
          next === null ||
          p.troops() < next.troops() ||
          (p.troops() === next.troops() && p.smallID() < next.smallID())
        ) {
          next = p;
        }
      }
    }
    const id = next === null ? null : next.id();
    if (id === mg.underdog()) return;
    mg.setUnderdog(id);
    if (next !== null) {
      mg.displayMessage(
        "events_display.underdog_you",
        MessageType.WORLD_EVENT,
        next.id(),
      );
    }
  }

  isActive(): boolean {
    return true;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(): ExecRecord {
    return WorldEventsExecutionSnapshot.write({
      initialized: this.mg !== null,
      nextEventAt: this.nextEventAt,
      announced: this.announced,
      meteorsLeft: this.meteorsLeft,
    });
  }

  restoreSnapshot(s: WorldEventsState, r: SnapshotReader): void {
    this.mg = s.initialized ? r.game : null;
    this.nextEventAt = s.nextEventAt;
    this.announced = s.announced;
    this.meteorsLeft = s.meteorsLeft;
  }
}

const WorldEventsStateSchema = z.object({
  initialized: z.boolean(),
  nextEventAt: zInt(),
  announced: z.enum(["meteors", "gold_rush", "plague"]).nullable(),
  meteorsLeft: zInt(),
});
type WorldEventsState = z.infer<typeof WorldEventsStateSchema>;

export const WorldEventsExecutionSnapshot = execSnapshotType({
  name: "WorldEvents",
  version: 1,
  schema: WorldEventsStateSchema,
  cls: () => WorldEventsExecution,
});
