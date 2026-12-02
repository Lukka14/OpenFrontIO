import { PlayerID } from "@openfront/engine-api/game/GameTypes";
import { zPlayerRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { toInt } from "@openfront/engine-lib/Util";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

/**
 * Places, raises or removes a bounty (OpenPlus, see game/Bounties.ts).
 * `setter` null is the spectating host (intent "host_bounty", which the
 * server only accepts from the lobby creator). One-shot: everything happens
 * in init, like PauseExecution.
 */
export class BountyExecution implements Execution {
  constructor(
    private setter: Player | null,
    private targetID: PlayerID,
    private gold: number,
    private remove: boolean,
  ) {}

  isActive(): boolean {
    return false;
  }

  // True, like PauseExecution: init then runs at once, so the execution is
  // never left waiting in a snapshot. A bounty sent during the spawn phase
  // (affordable with starting gold) simply takes effect then.
  activeDuringSpawnPhase(): boolean {
    return true;
  }

  init(game: Game, ticks: number): void {
    if (!game.hasPlayer(this.targetID)) return;
    const target = game.player(this.targetID);
    const refused = this.remove
      ? game.removeBounty(this.setter, target)
      : game.placeBounty(this.setter, target, BigInt(toInt(this.gold)));
    if (refused !== null) {
      console.warn(`bounty refused: ${refused}`);
    }
  }

  tick(ticks: number): void {}

  snapshot(w: SnapshotWriter): ExecRecord {
    return BountyExecutionSnapshot.write({
      setter: this.setter === null ? null : w.player(this.setter),
      targetID: this.targetID,
      gold: this.gold,
      remove: this.remove,
    });
  }

  restoreSnapshot(s: BountyState, r: SnapshotReader): void {
    this.setter = s.setter === null ? null : r.player(s.setter);
    this.targetID = s.targetID;
    this.gold = s.gold;
    this.remove = s.remove;
  }
}

const BountyStateSchema = z.object({
  setter: zPlayerRef().nullable(),
  targetID: z.string(),
  gold: z.number(),
  remove: z.boolean(),
});
type BountyState = z.infer<typeof BountyStateSchema>;

export const BountyExecutionSnapshot = execSnapshotType({
  name: "Bounty",
  version: 1,
  schema: BountyStateSchema,
  cls: () => BountyExecution,
});
