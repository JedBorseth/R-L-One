import { arrivesAfterRun, dateText, type IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { EXPECTED_ON } from "../purchasing/expectedOn.ts";
import { OPEN_BOARD_LINES } from "../queues/boardSql.ts";
import { JOB_BOARD_JSON } from "./jobBoardSql.ts";
import { noteJobChange } from "./jobChanges.ts";
import { IN_HOUSE } from "./outworkSql.ts";
import { WORKS_ORDER_JOINS } from "./rows.ts";
import { ON_PLAN } from "./shippedOut.ts";
import { PREVIOUS_OPERATION_JOIN, stepDone } from "./stepSql.ts";

/** A step `o` of ours, planned and still to do. */
const PLANNED_STEP = `(o.wo_no = w.wo_no AND o.planned_on IS NOT NULL AND NOT ${stepDone("o")}
  AND ${IN_HOUSE})`;

/**
 * Jobs `w` planned to run before what they wait for is due in (domain `arrivesAfterRun`), one row
 * a job and kind: `wo_no`, `waits_for` ('board' or 'outwork'), `po_no`, `expected_on`, and the
 * first step it is too late for, `machine_code` on `planned_on`. A job with all the sheets it
 * needs, whatever else is on order, is not waiting. `which`: a condition on `w` to narrow it.
 */
export const lateArrivalsSql = (which = "true") => `(
  WITH candidates AS MATERIALIZED (
    SELECT w.wo_no, b.po_no, b.on_day AS expected_on, n.machine_code, n.planned_on
    FROM works_orders w
    CROSS JOIN LATERAL (
      SELECT o.machine_code, o.planned_on FROM job_operations o
      WHERE ${PLANNED_STEP} ORDER BY o.planned_on, o.seq LIMIT 1
    ) n
    CROSS JOIN LATERAL (
      SELECT bol.po_no, ${EXPECTED_ON("bol")} AS on_day ${OPEN_BOARD_LINES}
      ORDER BY on_day DESC NULLS LAST, bol.po_no LIMIT 1
    ) b
    WHERE w.status IN ('open', 'in_progress') AND (${which}) AND b.on_day > n.planned_on
      AND ${ON_PLAN}
  )
  SELECT short.wo_no, 'board' AS waits_for, short.po_no, short.expected_on, short.machine_code,
         short.planned_on
  FROM (
    SELECT hit.*, ${JOB_BOARD_JSON} AS board
    FROM candidates hit JOIN works_orders w ON w.wo_no = hit.wo_no ${WORKS_ORDER_JOINS}
    OFFSET 0
  ) short
  WHERE NOT coalesce((short.board ->> 'inStock')::boolean, true)
  UNION ALL
  SELECT back.* FROM (
    SELECT DISTINCT ON (w.wo_no) w.wo_no, 'outwork',
           (SELECT dl.po_no FROM purchase_order_lines dl
            JOIN job_operations dj ON dj.id = dl.job_operation_id
            WHERE dj.wo_no = w.wo_no AND dj.seq = prev.seq
              AND dl.status IN ('open', 'part_received')
            ORDER BY ${EXPECTED_ON("dl")} DESC NULLS LAST, dl.po_no LIMIT 1) AS po_no,
           prev.planned_on AS expected_on, o.machine_code, o.planned_on
    FROM works_orders w
    JOIN job_operations o ON ${PLANNED_STEP}
    ${PREVIOUS_OPERATION_JOIN}
    WHERE w.status IN ('open', 'in_progress') AND (${which}) AND ${ON_PLAN}
      AND EXISTS (SELECT 1 FROM job_operations xo
                  WHERE xo.wo_no = w.wo_no AND xo.outside_process_code IS NOT NULL)
      AND prev.machine_code = 'outwork' AND prev.planned_on > o.planned_on
    ORDER BY w.wo_no, o.planned_on, o.seq
  ) back)`;

const Arrival = Schema.Struct({
  woNo: Schema.Int,
  waitsFor: Schema.Literals(["board", "outwork"]),
  poNo: Schema.NullOr(Schema.Int),
  expectedOn: Schema.String,
  machine: Schema.String,
  plannedOn: Schema.String,
});
const decodeArrivals = Schema.decodeUnknownEffect(Schema.Array(Arrival));

/** The late arrivals of the jobs that PO lines `poLineIds` are for. */
const lateFor = (sql: SqlClient.SqlClient, poLineIds: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const jobs = yield* sql<{ woNo: number }>`
      SELECT works_order_no AS "woNo" FROM purchase_order_lines
      WHERE id = ANY (${poLineIds}::int[]) AND works_order_no IS NOT NULL
      UNION
      SELECT w.wo_no FROM purchase_order_lines l
      JOIN works_orders w ON w.sales_order_line_id = l.sales_order_line_id
      WHERE l.id = ANY (${poLineIds}::int[])
    `;
    if (jobs.length === 0) return [];
    return yield* sql`
      SELECT a.wo_no AS "woNo", a.waits_for AS "waitsFor", a.po_no AS "poNo",
             a.expected_on::text AS "expectedOn", a.planned_on::text AS "plannedOn",
             coalesce(nullif(m.description, ''), a.machine_code) AS machine
      FROM ${sql.literal(lateArrivalsSql(`w.wo_no IN (${jobs.map((j) => Number(j.woNo)).join(", ")})`))} a
      LEFT JOIN machines m ON m.code = a.machine_code
      ORDER BY a.wo_no, a.waits_for
    `.pipe(Effect.flatMap(decodeArrivals));
  }).pipe(Effect.orDie);

/**
 * Makes `change`, which may move the day PO lines `poLineIds` are expected, and notes for
 * Production every job it leaves planned to run before its board, or its work back from a
 * supplier, is due in (docs/notifications.md, "Goods due after the job runs"). Only what the
 * change made late, or later, is said. Joins the caller's transaction.
 */
export const tellingLateArrivals =
  (sql: SqlClient.SqlClient, poLineIds: ReadonlyArray<number>) =>
  <A, E, R>(change: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const ids = [...new Set(poLineIds)];
      if (ids.length === 0) return yield* change;
      const before = new Map(
        (yield* lateFor(sql, ids)).map((a) => [`${a.woNo} ${a.waitsFor}`, a.expectedOn]),
      );
      const done = yield* change;
      for (const a of yield* lateFor(sql, ids)) {
        const was = before.get(`${a.woNo} ${a.waitsFor}`);
        if (was !== undefined && was >= a.expectedOn) continue;
        if (!arrivesAfterRun(a.expectedOn, a.plannedOn)) continue;
        const po = a.poNo === null ? "" : ` (PO ${a.poNo})`;
        yield* noteJobChange(
          sql,
          a.woNo,
          a.waitsFor === "board"
            ? `Its board${po} is now due ${dateText(a.expectedOn as IsoDate)}, after it is planned on ${a.machine} on ${dateText(a.plannedOn as IsoDate)}.`
            : `Its outside work${po} is now due back ${dateText(a.expectedOn as IsoDate)}, after its next step is planned on ${a.machine} on ${dateText(a.plannedOn as IsoDate)}.`,
        );
      }
      return done;
    });
