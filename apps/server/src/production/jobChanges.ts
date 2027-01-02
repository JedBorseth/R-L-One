import { businessDate, dateText } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { dueBack } from "./outworkSql.ts";
import { stepDone } from "./stepSql.ts";

export const voidNote = (printedAt: Date, because: string) =>
  `Job sheet printed ${dateText(businessDate(printedAt))} is void: ${because}`;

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
        job_sheet_void_note = ${voidNote(new Date(job.printedAt), because)}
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

/**
 * The steps still to do that are planned after `dueOn`, on job `woNo`, the jobs split from it
 * and its kit's component jobs: "Its steps are planned after 01/08/27: ZZ Guillotine on
 * 01/14/27, ZZ Gluer on 01/15/27". Null when none is. A due date brought forward does not move the plan:
 * planning does (docs/departures.md), so whoever moves it and Production are told.
 */
export const plannedAfterDue = Effect.fn("plannedAfterDue")(function* (
  sql: SqlClient.SqlClient,
  woNo: number,
  dueOn: string,
) {
  const steps = yield* sql<{ place: string; plannedOn: string }>`
    SELECT st.place, st.planned_on::text AS "plannedOn"
    FROM works_orders w
    JOIN job_operations o ON o.wo_no = w.wo_no
    LEFT JOIN machines m ON m.code = o.machine_code
    CROSS JOIN LATERAL (
      SELECT CASE WHEN o.outside_process_code IS NOT NULL THEN 'outside work'
                  ELSE coalesce(nullif(m.description, ''), o.machine_code) END AS place,
             CASE WHEN o.outside_process_code IS NOT NULL THEN ${sql.literal(dueBack("o"))}
                  ELSE o.planned_on END AS planned_on) st
    WHERE (w.wo_no = ${woNo} OR w.kit_wo_no = ${woNo} OR w.split_from_wo_no = ${woNo})
      AND w.status IN ('open', 'in_progress')
      AND NOT ${sql.literal(stepDone("o"))}
      AND st.planned_on > ${dueOn}::date
    ORDER BY st.planned_on, w.wo_no, o.seq
  `;
  if (steps.length === 0) return null;
  const said = steps.slice(0, 3).map((s) => `${s.place} on ${dateText(s.plannedOn)}`);
  const more = steps.length - said.length;
  return `${steps.length === 1 ? "A step is" : "Its steps are"} planned after ${dateText(dueOn)}: ${said.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}, Effect.orDie);

/** What staff do about a copy of the sheet a change voided, after what changed. */
export const REPRINT = " Reprint its job sheet: the printed copy is out of date.";

const count = (n: number) => n.toLocaleString("en-CA");
export const quantityMove = (from: number, to: number) => `Quantity ${count(from)} → ${count(to)}`;
export const dueMove = (from: string, to: string) => `Due ${dateText(from)} → ${dateText(to)}`;
