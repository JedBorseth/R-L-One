import { businessDate, dateText } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { dueBack } from "./outworkSql.ts";
import { stepDone } from "./stepSql.ts";

export const voidNote = (printedAt: Date, because: string) =>
  `Job sheet printed ${dateText(businessDate(printedAt))} is void: ${because}`;

/**
 * Voids the printed copy of a job's sheet, saying why: screens ask for a new one until it is
 * printed again. Nothing to do when no copy is out, so a note about an earlier one stays. Answers
 * whether one was voided. Joins the caller's transaction.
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
 * Voids it when the quantity changes, or the due date of a job not started: once it runs, that date
 * steers nothing and a void copy would warn at every booking. The note says what the copy says, not
 * the new figures, which may change again. Call it before the job is changed.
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
 * Production staff are told as the call ends (docs/notifications.md, "Jobs the office changes").
 * `what` is a sentence or two.
 */
export const noteJobChange = (sql: SqlClient.SqlClient, woNo: number, what: string) =>
  sql`
    SELECT set_config('rlone.changed_jobs',
                      concat_ws(E'\n', nullif(current_setting('rlone.changed_jobs', true), ''),
                                ${JSON.stringify([woNo, what])}::text), true)
  `.pipe(Effect.orDie, Effect.asVoid);

/**
 * "Its steps are planned after 01/08/27: ZZ Guillotine on 01/14/27", for job `woNo`, those split
 * from it and its kit's components; null when none is. An earlier due date does not move the plan
 * (docs/departures.md), so whoever moves it and Production are told.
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

export const REPRINT = " Reprint its job sheet: the printed copy is out of date.";

const count = (n: number) => n.toLocaleString("en-CA");
export const quantityMove = (from: number, to: number) => `Quantity ${count(from)} → ${count(to)}`;
export const dueMove = (from: string, to: string) => `Due ${dateText(from)} → ${dateText(to)}`;
