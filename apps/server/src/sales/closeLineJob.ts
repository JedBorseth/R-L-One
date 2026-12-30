import type { CancelLineBoardPo, CancelLineMadeStock } from "@rl-one/domain";
import { InvalidState } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { JobFactory } from "../production/JobFactory.ts";
import { settleJobBoard } from "../production/jobBoard.ts";
import { noteJobChange } from "../production/jobChanges.ts";
import { completeJob } from "../production/jobCompletion.ts";
import { liveSplits } from "../production/jobSplitSql.ts";
import type { KitJobs } from "../production/KitJobs.ts";
import { settleMadeStock } from "../production/madeStock.ts";
import { requireNoTimer } from "../production/runningTimers.ts";
import type { StockLedger } from "../shared/StockLedger.ts";

/**
 * Closes the job of an order line that needs no more made, with the jobs split off it: cancelled
 * when nothing was done on it, else completed as it stands, keeping what was booked, issued and
 * made. Board held for it is freed and board on order cancelled or kept (`boardPo`); finished
 * stock it made that has not shipped goes to waste or to stock (`madeStock`). Refuses while a
 * timer runs on it, while a supplier is doing it, and until both questions that apply are
 * answered. Production is told. Joins the caller's transaction.
 */
export const closeLineJob = Effect.fn("closeLineJob")(function* (
  services: {
    readonly sql: SqlClient.SqlClient;
    readonly ledger: StockLedger["Service"];
    readonly jobs: JobFactory["Service"];
    readonly kits: KitJobs["Service"];
  },
  input: {
    readonly lineId: number;
    /** Kept on a job completed for it: "Order line cancelled". */
    readonly reason: string;
    readonly boardPo: CancelLineBoardPo | undefined;
    readonly madeStock: CancelLineMadeStock | undefined;
  },
) {
  const { sql, ledger, jobs, kits } = services;
  const { boardPo, madeStock } = input;
  const refuse = (message: string) =>
    new InvalidState({ entity: "SalesOrderLine", key: String(input.lineId), message });
  // Bookings, issues, receipts and timers lock the job row, not the line: this locks it too, and
  // counts what was done after, so whatever its holder committed meanwhile is counted.
  const own = yield* jobs.progressOfLine(input.lineId);
  if (own === undefined) return;
  const closing = [];
  for (const woNo of yield* liveSplits(sql, own.woNo)) {
    const split = yield* jobs.progressOfJob(woNo);
    if (split?.dueCanMove) closing.push(split);
  }
  if (own.dueCanMove) closing.push(own);
  for (const job of closing) {
    yield* requireNoTimer(sql, { woNo: job.woNo });
    if (job.outworkPoNos.length > 0) {
      return yield* refuse(
        `a supplier is doing job ${job.woNo} on PO ${job.outworkPoNos.join(", ")}: cancel its line on the PO first`,
      );
    }
  }
  for (const job of closing) {
    // A started job cannot be cancelled: what was booked, issued and made is kept.
    const started = job.bookings + job.receipts + job.issues > 0;
    yield* settleJobBoard(sql, ledger, {
      woNo: job.woNo,
      boardPo,
      reference: `WO ${job.woNo} ${started ? "completed" : "cancelled"} with its order line`,
    });
    if (started) {
      yield* completeJob(sql, job.woNo).pipe(Effect.orDie);
      yield* sql`
        UPDATE works_orders SET completion_reason = ${input.reason} WHERE wo_no = ${job.woNo}
      `.pipe(Effect.orDie);
    } else {
      yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${job.woNo}`.pipe(
        Effect.orDie,
      );
    }
    yield* noteJobChange(
      sql,
      job.woNo,
      `${input.reason}: the job is ${started ? "completed as it stands" : "cancelled"}. Take its job sheet off the floor.`,
    );
  }
  // What they made is held under the line's own job, one that is already complete included.
  if (own.status !== "cancelled") {
    yield* settleMadeStock(sql, ledger, {
      woNo: own.woNo,
      disposition: madeStock,
      reference: `WO ${own.woNo} closed with its order line`,
    });
  }
  if (own.status !== "complete") yield* kits.release(own.woNo);
});
