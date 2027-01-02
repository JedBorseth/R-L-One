import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { rowsOf } from "../shared/rows.ts";

/**
 * Supplier follow-ups that settle themselves: the goods came, went back or were cancelled, so
 * the supplier is not asked for them (again). Used wherever a PO line's receipts, returns or
 * supplier invoices change, in the same transaction.
 */

const readFollowUps = rowsOf({ id: Schema.Int, reason: Schema.String, quantity: Schema.Number });
const readWaiting = rowsOf({ poLineId: Schema.Int, waiting: Schema.Number });
const readQuantity = rowsOf({ quantity: Schema.Number });

const round2 = (value: number) => Math.round(value * 100) / 100;

/** The first requests for credit that sending the goods back replaces. */
const REPLACED_BY_RETURN = ["damaged", "over_received", "wrong_goods"] as const;

/**
 * Settles the "ask for the rest" follow-ups of PO `poNo` that no longer hold: the line was
 * cancelled, opened again or has come in full. Where some more came, it asks for what is left.
 */
const settleShortFollowUps = (sql: SqlClient.SqlClient, poNo: number) =>
  sql`
    UPDATE purchase_follow_ups f
    SET quantity = CASE WHEN x.why IS NULL THEN least(f.quantity, x.missing) ELSE f.quantity END,
        cleared_at = CASE WHEN x.why IS NOT NULL THEN now() END,
        clear_note = coalesce(x.why, '')
    FROM (
      SELECT l.id, l.quantity - l.received_qty AS missing,
             CASE WHEN l.status = 'cancelled' THEN 'The line was cancelled'
                  WHEN l.received_qty >= l.quantity THEN 'The rest has come'
                  WHEN l.status <> 'complete' THEN 'The line is open again' END AS why
      FROM purchase_order_lines l WHERE l.po_no = ${poNo}
    ) x
    WHERE f.po_line_id = x.id AND f.reason = 'short' AND f.cleared_at IS NULL
      AND (x.why IS NOT NULL OR x.missing < f.quantity)
  `.pipe(Effect.asVoid, Effect.orDie);

/** A PO's status from its lines'; also settles its "ask for the rest" follow-ups. */
export const refreshPoStatus = (sql: SqlClient.SqlClient, poNo: number) =>
  sql`
    UPDATE purchase_orders po SET updated_at = now(), status = (
      SELECT CASE
        WHEN bool_and(l.status = 'cancelled') THEN 'cancelled'
        WHEN bool_and(l.status IN ('complete', 'cancelled')) THEN 'complete'
        ELSE 'open' END
      FROM purchase_order_lines l WHERE l.po_no = po.po_no)
    WHERE po.po_no = ${poNo}
  `.pipe(Effect.orDie, Effect.andThen(settleShortFollowUps(sql, poNo)));

/**
 * Keeps the follow-up on goods a supplier billed that have not come (`purchase_billed_ahead`) at
 * what is still waiting on each PO line: raised, lowered as goods come, and gone when all have.
 */
export const syncBilledAhead = Effect.fn("purchasing.syncBilledAhead")(function* (
  sql: SqlClient.SqlClient,
  poLineIds: ReadonlyArray<number>,
) {
  const ids = [...new Set(poLineIds)].sort((a, b) => a - b);
  if (ids.length === 0) return;
  const rows = yield* sql`
    SELECT l.id AS "poLineId", coalesce(b.waiting, 0)::float8 AS waiting
    FROM purchase_order_lines l
    LEFT JOIN purchase_billed_ahead(NULL) b ON b.po_line_id = l.id
    WHERE l.id IN ${sql.in(ids)}
      AND (b.waiting > 0 OR EXISTS (
        SELECT 1 FROM purchase_follow_ups f WHERE f.po_line_id = l.id
          AND f.reason = 'billed_not_received' AND f.cleared_at IS NULL))
    ORDER BY l.id
  `.pipe(readWaiting);
  for (const { poLineId, waiting } of rows) {
    const open = yield* sql`
      SELECT id, reason, quantity::float8 AS quantity FROM purchase_follow_ups
      WHERE po_line_id = ${poLineId} AND reason = 'billed_not_received' AND cleared_at IS NULL
      ORDER BY id FOR UPDATE
    `.pipe(readFollowUps);
    const [first, ...others] = open;
    const gone = waiting > 0 ? others : open;
    if (gone.length > 0) {
      yield* sql`
        DELETE FROM purchase_follow_ups WHERE id IN ${sql.in(gone.map((f) => f.id))}
      `.pipe(Effect.orDie);
    }
    if (!(waiting > 0)) continue;
    if (first === undefined) {
      yield* sql`
        INSERT INTO purchase_follow_ups (po_line_id, reason, quantity, note, raised_by)
        SELECT ${poLineId}, 'billed_not_received', ${waiting},
               'Billed on ' || string_agg(DISTINCT pi.invoice_no, ', '), ${yield* actorId}
        FROM purchase_invoice_lines il JOIN purchase_invoices pi ON pi.id = il.invoice_id
        WHERE il.po_line_id = ${poLineId}
      `.pipe(Effect.orDie);
    } else if (first.quantity !== waiting) {
      yield* sql`
        UPDATE purchase_follow_ups SET quantity = ${waiting} WHERE id = ${first.id}
      `.pipe(Effect.orDie);
    }
  }
});

/**
 * What sending `quantity` of a receipt line back settles: its open requests for credit (damaged,
 * wrong or over-delivered goods), each for up to what went back, since the return asks for it
 * now. Gives how much of it the supplier had credited already on one of those.
 */
export const settleWithReturn = Effect.fn("purchasing.settleWithReturn")(function* (
  sql: SqlClient.SqlClient,
  input: { readonly returnId: number; readonly grnLineId: number; readonly quantity: number },
) {
  const by = yield* actorId;
  const note = `Return ${input.returnId}`;
  const open = yield* sql`
    SELECT id, reason, quantity::float8 AS quantity FROM purchase_follow_ups
    WHERE grn_line_id = ${input.grnLineId} AND cleared_at IS NULL
      AND reason IN ${sql.in(REPLACED_BY_RETURN)}
    ORDER BY id FOR UPDATE
  `.pipe(readFollowUps);
  for (const reason of REPLACED_BY_RETURN) {
    let left = input.quantity;
    for (const followUp of open.filter((f) => f.reason === reason)) {
      if (left <= 0) break;
      if (followUp.quantity <= left) {
        yield* sql`
          UPDATE purchase_follow_ups
          SET cleared_at = now(), cleared_by = ${by}, clear_note = ${note},
              settled_by_return_id = ${input.returnId}
          WHERE id = ${followUp.id}
        `.pipe(Effect.orDie);
      } else {
        yield* sql`
          INSERT INTO purchase_follow_ups (po_line_id, grn_line_id, reason, quantity, note,
                                           raised_at, raised_by, cleared_at, cleared_by,
                                           clear_note, settled_by_return_id)
          SELECT po_line_id, grn_line_id, reason, ${left}, note, raised_at, raised_by, now(),
                 ${by}, ${note}, ${input.returnId}
          FROM purchase_follow_ups WHERE id = ${followUp.id}
        `.pipe(Effect.orDie);
        yield* sql`
          UPDATE purchase_follow_ups SET quantity = ${round2(followUp.quantity - left)}
          WHERE id = ${followUp.id}
        `.pipe(Effect.orDie);
      }
      left = round2(left - followUp.quantity);
    }
  }
  const [credited] = yield* sql`
    SELECT greatest(
             coalesce((SELECT sum(f.quantity) FROM purchase_follow_ups f
                       WHERE f.grn_line_id = ${input.grnLineId}
                         AND f.reason IN ${sql.in(REPLACED_BY_RETURN)}
                         AND EXISTS (SELECT 1 FROM purchase_invoice_lines il
                                     WHERE il.follow_up_id = f.id)), 0)
             - coalesce((SELECT sum(r.credited_quantity) FROM supplier_returns r
                         WHERE r.grn_line_id = ${input.grnLineId} AND r.cancelled_at IS NULL), 0),
             0)::float8 AS quantity
  `.pipe(readQuantity);
  return Math.min(credited?.quantity ?? 0, input.quantity);
});

/** Opens again what cancelled return `returnId` settled: the goods are still here to credit. */
export const reopenSettledByReturn = (sql: SqlClient.SqlClient, returnId: number) =>
  sql`
    UPDATE purchase_follow_ups
    SET cleared_at = NULL, cleared_by = NULL, clear_note = '', settled_by_return_id = NULL
    WHERE settled_by_return_id = ${returnId}
  `.pipe(Effect.asVoid, Effect.orDie);
