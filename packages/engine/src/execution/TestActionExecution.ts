import { TestAction } from "@openfront/engine-api/Schemas";
import { zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

const TEST_GOLD = 1_000_000_000n;

/**
 * An OpenPlus Test Room button: start a world event now, or give the player
 * 1B gold. Does nothing outside a Test Room (config.testRoom), so a crafted
 * intent can't cheat in a real game; game servers refuse it anyway
 * (IntentAuthorization). One-shot in init, like PauseExecution.
 */
export class TestActionExecution implements Execution {
  constructor(
    private player: Player,
    private action: TestAction,
  ) {}

  isActive(): boolean {
    return false;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }

  init(game: Game, ticks: number): void {
    if (game.config().gameConfig().testRoom !== true) return;
    if (this.action === "gold") {
      this.player.addGold(TEST_GOLD);
    } else {
      game.requestWorldEvent(this.action);
    }
  }

  tick(ticks: number): void {}

  snapshot(w: SnapshotWriter): ExecRecord {
    return TestActionExecutionSnapshot.write({
      player: w.player(this.player),
      action: this.action,
    });
  }

  restoreSnapshot(s: TestActionState, r: SnapshotReader): void {
    this.player = r.player(s.player);
    this.action = s.action;
  }
}

const TestActionStateSchema = z.object({
  player: zPlayerRef(),
  action: z.enum(["meteors", "gold_rush", "plague", "gold"]),
});
type TestActionState = z.infer<typeof TestActionStateSchema>;

export const TestActionExecutionSnapshot = execSnapshotType({
  name: "TestAction",
  version: 1,
  schema: TestActionStateSchema,
  cls: () => TestActionExecution,
});
