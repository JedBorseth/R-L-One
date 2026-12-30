import { businessDate, dateText } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Voids the copy of a job's sheet already printed, saying what changed since: the job page, the
 * plan and the floor tablets ask for a new one until it is printed again, and the new one says
 * which copy it replaces. Nothing to do when no copy is out, so a note about an earlier copy
 * still on the floor stays. Answers whether a copy was voided. Joins the caller's transaction.
 */
export const voidJobSheet = Effect.fn("voidJobSheet")(function* (
  sql: SqlClient.SqlClient,
  woNo: number,
  because: string,
) {
  const [job] = yield* sql<{ printedAt: Date | string | null }>`
    SELECT job_sheet_printed_at AS "printedAt" FROM works_orders WHERE wo_no = ${woNo}
  `;
  if (job?.printedAt == null) return false;
  yield* sql`
    UPDATE works_orders
    SET job_sheet_printed_at = NULL,
        job_sheet_void_note = ${`Job sheet printed ${dateText(businessDate(new Date(job.printedAt)))} is void: ${because}`}
    WHERE wo_no = ${woNo}
  `;
  return true;
}, Effect.orDie);

/**
 * Voids the printed copy when a job's quantity changes, and when its due date does while nobody
 * has started it: once it runs, the date on the paper steers nothing and a void copy would warn
 * at every booking. The note names what the copy says, not the new figures: the job may change
 * again before the sheet is printed. Call it before the job is changed.
 */
export const voidSheetFor = Effect.fn("voidSheetFor")(function* (
  sql: SqlClient.SqlClient,
  job: {
    readonly woNo: number;
    readonly status: string;
    readonly quantity: number;
    readonly dueOn: string;
  },
  to: { readonly quantity?: number | undefined; readonly dueOn?: string | undefined },
) {
  const changed = [
    ...(to.quantity !== undefined && to.quantity !== job.quantity
      ? [`quantity changed from ${job.quantity.toLocaleString("en-CA")}`]
      : []),
    ...(to.dueOn !== undefined && to.dueOn !== job.dueOn && job.status === "open"
      ? [`due date changed from ${dateText(job.dueOn)}`]
      : []),
  ];
  return changed.length > 0 && (yield* voidJobSheet(sql, job.woNo, changed.join(", ")));
});

/**
 * Notes, for `ChangeNotices.send`, that the office changed a job: Production staff are told as
 * the call ends (docs/notifications.md, "Jobs the office changes"). `what` is a sentence or two.
 */
export const noteJobChange = (sql: SqlClient.SqlClient, woNo: number, what: string) =>
  sql`
    SELECT set_config('rlone.changed_jobs',
                      concat_ws(E'\n', nullif(current_setting('rlone.changed_jobs', true), ''),
                                ${JSON.stringify([woNo, what])}::text), true)
  `.pipe(Effect.orDie, Effect.asVoid);

/** What staff do about a copy of the sheet a change voided, after what changed. */
export const REPRINT = " Reprint its job sheet: the printed copy is out of date.";

const count = (n: number) => n.toLocaleString("en-CA");
export const quantityMove = (from: number, to: number) => `Quantity ${count(from)} → ${count(to)}`;
export const dueMove = (from: string, to: string) => `Due ${dateText(from)} → ${dateText(to)}`;
