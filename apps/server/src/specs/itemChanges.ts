import { listChanges, type SpecChanges } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { noteJobChange, REPRINT, voidJobSheet } from "../production/jobChanges.ts";
import { timerRunsOn } from "../production/runningTimers.ts";
import { OPEN_BOARD_LINES } from "../queues/boardSql.ts";

/**
 * An item changed in place (docs/departures.md, "An item is edited in place"): what was made
 * and what was sent out stay as they were, and open jobs nobody has started follow the item.
 */

/** Work on job `<job>` (works_orders) has begun, or it is finished or cancelled. */
export const JOB_STARTED = (job: string) => `(${job}.status <> 'open'
  OR EXISTS (SELECT 1 FROM production_bookings sb JOIN job_operations so_ ON so_.id = sb.job_operation_id
             WHERE so_.wo_no = ${job}.wo_no)
  OR EXISTS (SELECT 1 FROM job_receipts sr WHERE sr.wo_no = ${job}.wo_no)
  OR EXISTS (SELECT 1 FROM material_issues si WHERE si.wo_no = ${job}.wo_no)
  OR ${timerRunsOn(job)})`;

/** Jobs `w` of item version `v` matching `where`, as an array of job numbers. */
const jobsOfVersion = (where: string) => `ARRAY(
  SELECT w.wo_no FROM works_orders w JOIN parts jp ON jp.id = w.part_id
  WHERE jp.spec_version_id = v.id AND ${where} ORDER BY w.wo_no)`;

/** What a change to item version `v` reaches (`SpecInUse`), `ordered` being SQL. */
export const IN_USE = (ordered: string) => `json_build_object(
  'ordered', ${ordered},
  'jobsToStart', ${jobsOfVersion(`NOT ${JOB_STARTED("w")}`)},
  'jobsStarted', ${jobsOfVersion(`w.status IN ('open', 'in_progress') AND ${JOB_STARTED("w")}`)},
  'boardPoNos', ARRAY(
    SELECT DISTINCT b.po_no FROM works_orders w JOIN parts jp ON jp.id = w.part_id
    CROSS JOIN LATERAL (SELECT bol.po_no ${OPEN_BOARD_LINES}) b
    WHERE jp.spec_version_id = v.id AND NOT ${JOB_STARTED("w")} ORDER BY b.po_no))`;

/**
 * Carries a change to item version `versionId` to its jobs and paperwork, after it is written.
 * `before` is the `spec_versions` row as it was, as JSON text. Joins the caller's transaction,
 * which holds the version's lock.
 */
export const followItemChange = Effect.fn("followItemChange")(function* (
  sql: SqlClient.SqlClient,
  change: {
    readonly versionId: number;
    /** The item's number with its version, for the notes. */
    readonly item: string;
    readonly before: string;
    readonly changes: SpecChanges;
  },
) {
  const { versionId, before, changes } = change;
  if (changes.sheet.length > 0) {
    // Lock the live jobs, then see which have started: a booking takes the same lock.
    yield* sql`
      SELECT w.wo_no FROM works_orders w JOIN parts p ON p.id = w.part_id
      WHERE p.spec_version_id = ${versionId} AND w.status IN ('open', 'in_progress')
      ORDER BY w.wo_no FOR UPDATE OF w
    `;
    yield* sql`
      UPDATE works_orders w SET kept_design = ${before}::jsonb
      FROM parts p
      WHERE p.id = w.part_id AND p.spec_version_id = ${versionId} AND w.kept_design IS NULL
        AND ${sql.literal(JOB_STARTED("w"))}
    `;
    // One whose bookings were all taken back is to start again, so it follows the item. The
    // notes a job copied from its item follow it; notes typed on the job stay.
    const jobs = yield* sql<{ woNo: number; poNos: ReadonlyArray<number> }>`
      UPDATE works_orders w
      SET kept_design = NULL,
          job_notes = CASE WHEN w.job_notes = ${before}::jsonb ->> 'job_notes'
                           THEN v.job_notes ELSE w.job_notes END,
          special_requirements =
            CASE WHEN w.special_requirements = ${before}::jsonb ->> 'special_requirements'
                 THEN v.special_requirements ELSE w.special_requirements END,
          cad_ready_at = CASE WHEN ${changes.cad.length > 0} THEN NULL ELSE w.cad_ready_at END,
          cad_ready_by = CASE WHEN ${changes.cad.length > 0} THEN NULL ELSE w.cad_ready_by END
      FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
      WHERE p.id = w.part_id AND p.spec_version_id = ${versionId}
        AND NOT ${sql.literal(JOB_STARTED("w"))}
      RETURNING w.wo_no AS "woNo",
                ARRAY(SELECT DISTINCT bol.po_no ${sql.literal(OPEN_BOARD_LINES)}
                      ORDER BY bol.po_no) AS "poNos"
    `;
    const what = listChanges(changes.sheet);
    for (const job of [...jobs].sort((a, b) => a.woNo - b.woNo)) {
      const voided = yield* voidJobSheet(sql, job.woNo, `item ${change.item} changed (${what})`);
      if (!voided && changes.made.length === 0) continue;
      const board =
        changes.board.length > 0 && job.poNos.length > 0
          ? ` Check the board on PO ${job.poNos.join(", ")}: it was ordered before the change.`
          : "";
      yield* noteJobChange(
        sql,
        job.woNo,
        `Item ${change.item} changed: ${what}.${voided ? REPRINT : ""}${board}`,
      );
    }
  }

  const printed = changes.all.filter((c) =>
    ["description", "customer ref", "bought in", "pallet"].includes(c),
  );
  if (printed.length === 0) return;
  const kept = sql`(SELECT jsonb_build_object(
      'customerRef', b.was ->> 'customer_ref', 'description', b.was ->> 'description',
      'boughtIn', b.was -> 'bought_in', 'palletQty', b.was -> 'pallet_qty')
    FROM (SELECT ${before}::jsonb AS was) b)`;
  yield* sql`
    UPDATE despatch_lines dl SET kept_item = ${kept}
    FROM parts p WHERE p.id = dl.part_id AND p.spec_version_id = ${versionId}
      AND dl.kept_item IS NULL
  `;
  yield* sql`
    UPDATE invoice_lines il SET kept_item = ${kept}
    FROM parts p, invoices i
    WHERE p.id = il.part_id AND p.spec_version_id = ${versionId} AND i.id = il.invoice_id
      AND i.status <> 'pending' AND il.kept_item IS NULL
  `;
  yield* sql`
    UPDATE sales_order_lines l SET kept_item = ${kept}
    FROM parts p WHERE p.id = l.part_id AND p.spec_version_id = ${versionId}
      AND l.status <> 'open' AND l.kept_item IS NULL
  `;
  // An open order's acknowledgement prints the item as it is now, so one already sent is out
  // of date: the order asks for it to be sent again, as it does after an amendment.
  yield* sql`
    UPDATE sales_orders so SET ack_sent_digest = 'item changed'
    WHERE so.ack_sent_at IS NOT NULL AND so.status = 'open'
      AND EXISTS (SELECT 1 FROM sales_order_lines l JOIN parts p ON p.id = l.part_id
                  WHERE l.order_no = so.order_no AND l.status = 'open'
                    AND p.spec_version_id = ${versionId}
                    AND (${printed.includes("customer ref")}
                         OR (${printed.includes("pallet")} AND l.pallet_price IS NOT NULL)
                         OR (${printed.includes("description")} AND l.description = '')))
  `;
}, Effect.orDie);
