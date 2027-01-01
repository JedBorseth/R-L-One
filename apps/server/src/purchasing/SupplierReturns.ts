import {
  businessDate,
  type CurrentUser,
  InvalidState,
  IsoDate,
  NotFound,
  StockPartKind,
  SupplierReturn,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { closedMessage, openPeriodStart, requireOpenDay } from "../finance/periods.ts";
import { actorId } from "../shared/Actor.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { requireWhole } from "../shared/wholePieces.ts";
import {
  reopenSettledByReturn,
  settleShortFollowUps,
  settleWithReturn,
  syncBilledAhead,
} from "./followUpSync.ts";
import { purchaseValueSql } from "./purchaseValues.ts";

export interface ReturnToSupplierInput {
  readonly grnLineId: number;
  readonly quantity: number;
  readonly retainStock?: boolean;
  readonly expectReplacement?: boolean;
  readonly reason: string;
  readonly returnedOn?: IsoDate;
}

export interface ListSupplierReturnsInput {
  readonly id?: number;
  readonly supplierCode?: string;
  readonly grnNo?: number;
  readonly poNo?: number;
  readonly returnedFrom?: IsoDate;
  readonly returnedTo?: IsoDate;
  readonly cancelled?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

const ReceiptLineRow = Schema.Struct({
  grnNo: Schema.Int,
  poNo: Schema.Int,
  quantity: Schema.Number,
  cancelled: Schema.Boolean,
  poLineId: Schema.Int,
  lineNo: Schema.Int,
  partId: Schema.NullOr(Schema.Int),
  partKind: Schema.NullOr(StockPartKind),
  ordered: Schema.Number,
  receivedQty: Schema.Number,
  status: Schema.String,
  outwork: Schema.Boolean,
  returnedOut: Schema.Number,
  returnedAll: Schema.Number,
  invoiced: Schema.Number,
  /** Of what went back or was kept for a credit, what was on supplier invoices. */
  billedOut: Schema.Number,
  billedAll: Schema.Number,
});
const CancelRow = Schema.Struct({
  id: Schema.Int,
  returnedOn: IsoDate,
  grnNo: Schema.Int,
  poNo: Schema.Int,
  poLineId: Schema.Int,
  lineNo: Schema.Int,
  partId: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  retainStock: Schema.Boolean,
  expectReplacement: Schema.Boolean,
  cancelled: Schema.Boolean,
  ordered: Schema.Number,
  receivedQty: Schema.Number,
  status: Schema.String,
  /** A live receipt closed the PO line whatever its quantity. */
  closedShort: Schema.Boolean,
  /** The last live receipt of the PO line booked after the return. */
  receivedAgainOn: Schema.NullOr(Schema.Int),
  /** Its follow-up asking for credit has been cleared, and the note left then. */
  creditSettled: Schema.Boolean,
  creditNote: Schema.String,
});
const decodeCancelRows = Schema.decodeUnknownEffect(Schema.Array(CancelRow));
const PalletRow = Schema.Struct({ id: Schema.Int, quantity: Schema.Number });
const IdRow = Schema.Struct({ id: Schema.Int });
const decodeReceiptLines = Schema.decodeUnknownEffect(Schema.Array(ReceiptLineRow));
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(PalletRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(IdRow));
const decodeReturns = Schema.decodeUnknownEffect(Schema.Array(SupplierReturn));

/** What the stock ledger calls a return's movements: cancelling it finds them by this. */
const movementReference = (
  returnId: number,
  line: { readonly grnNo: number; readonly poNo: number },
) => `Return ${returnId} / GRN ${line.grnNo} / PO ${line.poNo}`;

/** A quantity to 2 decimals, as stored. */
const qty = (value: number) => Math.round(value * 100) / 100;

/**
 * Goods sent back to a supplier from a receipt line (OrderlineBOX `PCKt001err`). In one
 * transaction the return is recorded, the goods come off the receipt's pallets and the PO
 * line's received quantity (unless they are kept, "Retain Stock"), the line reopens when the
 * supplier is to send them again, and otherwise a follow-up asks the supplier for credit.
 * Goods the supplier has billed always need one: what of them went back is kept on the return,
 * and the follow-up is raised even when they are to be sent again, since the replacement is
 * billed on its own (docs/departures.md, "Returning goods a supplier has billed"). A credit asked
 * for when the goods came in (damaged, wrong or too many) is settled by the return, and one the
 * supplier has given already is not asked for again.
 * One recorded by mistake is cancelled, which reverses all of that.
 */
export class SupplierReturns extends Context.Service<
  SupplierReturns,
  {
    readonly returnToSupplier: (
      input: ReturnToSupplierInput,
    ) => Effect.Effect<SupplierReturn, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly cancel: (
      id: number,
      reason: string,
    ) => Effect.Effect<SupplierReturn, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly list: (
      input: ListSupplierReturnsInput,
    ) => Effect.Effect<ReadonlyArray<SupplierReturn>>;
  }
>()("rl-one/purchasing/SupplierReturns") {
  static readonly layer = Layer.effect(
    SupplierReturns,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;
      const { worthOf } = purchaseValueSql(sql);

      const select = sql`
        SELECT r.id, gl.grn_no AS "grnNo", r.grn_line_id AS "grnLineId", l.po_no AS "poNo",
               l.id AS "poLineId", l.line_no AS "lineNo", po.supplier_code AS "supplierCode",
               s.name AS "supplierName", l.part_id AS "partId", pt.part_no AS "partNo",
               l.description, l.unit_code AS "unitCode", r.quantity::float8 AS quantity,
               r.retain_stock AS "retainStock", r.expect_replacement AS "expectReplacement",
               r.reason, r.returned_on::text AS "returnedOn",
               g.supplier_advice_no AS "supplierAdviceNo", g.received_on::text AS "receivedOn",
               ${worthOf(sql`r.quantity`)}::float8 AS value, po.currency_code AS "currencyCode",
               po.exchange_rate::float8 AS "exchangeRate",
               r.billed_quantity::float8 AS "billedQuantity",
               r.credited_quantity::float8 AS "creditedQuantity",
               coalesce((SELECT json_agg(json_build_object(
                                  'invoiceId', b.invoice_id, 'invoiceNo', b.invoice_no,
                                  'quantity', b.quantity::float8, 'value', b.value::float8,
                                  'nominal', b.nominal) ORDER BY b.invoice_id DESC)
                         FROM supplier_return_billing b WHERE b.return_id = r.id), '[]'::json)
                 AS "billedOn",
               (SELECT f.id FROM purchase_follow_ups f
                WHERE f.supplier_return_id = r.id AND f.cleared_at IS NULL
                ORDER BY f.id LIMIT 1) AS "creditFollowUpId",
               r.cancelled_at AS "cancelledAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.cancelled_by) AS "cancelledByName",
               r.cancel_reason AS "cancelReason", r.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName"
        FROM supplier_returns r
        JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
        JOIN goods_receipts g ON g.grn_no = gl.grn_no
        JOIN purchase_order_lines l ON l.id = gl.po_line_id
        JOIN purchase_orders po ON po.po_no = l.po_no
        JOIN suppliers s ON s.code = po.supplier_code
        LEFT JOIN parts pt ON pt.id = l.part_id
      `;

      const list = Effect.fn("SupplierReturns.list")(function* (input: ListSupplierReturnsInput) {
        const where = [
          ...(input.id !== undefined ? [sql`r.id = ${input.id}`] : []),
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.grnNo ? [sql`gl.grn_no = ${input.grnNo}`] : []),
          ...(input.poNo ? [sql`l.po_no = ${input.poNo}`] : []),
          ...(input.returnedFrom ? [sql`r.returned_on >= ${input.returnedFrom}::date`] : []),
          ...(input.returnedTo ? [sql`r.returned_on <= ${input.returnedTo}::date`] : []),
          ...(input.cancelled === undefined
            ? []
            : [sql`(r.cancelled_at IS NOT NULL) = ${input.cancelled}`]),
        ];
        return yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY r.returned_on DESC, r.id DESC
          LIMIT ${Math.min(input.limit ?? 500, 2000)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeReturns), Effect.orDie);
      });

      const refreshPoStatus = (poNo: number) =>
        sql`
          UPDATE purchase_orders po SET updated_at = now(), status = (
            SELECT CASE
              WHEN bool_and(l.status = 'cancelled') THEN 'cancelled'
              WHEN bool_and(l.status IN ('complete', 'cancelled')) THEN 'complete'
              ELSE 'open' END
            FROM purchase_order_lines l WHERE l.po_no = po.po_no)
          WHERE po.po_no = ${poNo}
        `.pipe(Effect.orDie, Effect.andThen(settleShortFollowUps(sql, poNo)));

      const returnToSupplier = Effect.fn("SupplierReturns.returnToSupplier")(
        function* (input: ReturnToSupplierInput) {
          const key = String(input.grnLineId);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "GoodsReceiptLine", key, message }));
          const retain = input.retainStock === true;
          const replace = input.expectReplacement === true;
          const reason = input.reason.trim();
          if (reason === "") {
            return yield* new ValidationFailed({ message: "Say why the goods are going back" });
          }
          if (retain && replace) {
            return yield* new ValidationFailed({
              message: "Goods kept in stock cannot be sent again: choose one or the other",
            });
          }
          // The PO first, as goods-in locks it, then the receipt line and its PO line.
          const [owner] = yield* sql`
            SELECT l.po_no AS id FROM goods_receipt_lines gl
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            WHERE gl.id = ${input.grnLineId}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (!owner) return yield* new NotFound({ entity: "GoodsReceiptLine", key });
          yield* sql`SELECT po_no FROM purchase_orders WHERE po_no = ${owner.id} FOR UPDATE`.pipe(
            Effect.orDie,
          );
          // Locked, then read in a later statement: summed in the locking statement, an invoice
          // matched while this waited would be missed and no credit asked for its goods.
          yield* sql`
            SELECT gl.id FROM goods_receipt_lines gl
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            WHERE gl.id = ${input.grnLineId}
            FOR UPDATE OF gl, l
          `.pipe(Effect.orDie);
          const [line] = yield* sql`
            SELECT gl.grn_no AS "grnNo", l.po_no AS "poNo", gl.quantity::float8 AS quantity,
                   g.cancelled_at IS NOT NULL AS cancelled, l.id AS "poLineId",
                   l.line_no AS "lineNo", l.part_id AS "partId",
                   (SELECT lp.kind FROM parts lp WHERE lp.id = l.part_id) AS "partKind",
                   l.quantity::float8 AS ordered,
                   l.received_qty::float8 AS "receivedQty", l.status,
                   (l.job_operation_id IS NOT NULL
                    OR (po.type = 'back_to_back' AND l.works_order_no IS NOT NULL)) AS outwork,
                   (SELECT coalesce(sum(r.quantity), 0) FROM supplier_returns r
                    WHERE r.grn_line_id = gl.id AND NOT r.retain_stock
                      AND r.cancelled_at IS NULL)::float8 AS "returnedOut",
                   (SELECT coalesce(sum(r.quantity), 0) FROM supplier_returns r
                    WHERE r.grn_line_id = gl.id AND r.cancelled_at IS NULL)::float8 AS "returnedAll",
                   -- Billed on it, or ahead of its coming.
                   ((SELECT coalesce(sum(il.quantity), 0) FROM purchase_invoice_lines il
                     WHERE il.grn_line_id = gl.id)
                    + coalesce((SELECT b.covered FROM purchase_receipt_billing(NULL) b
                                WHERE b.grn_line_id = gl.id AND b.po_line_id = l.id), 0))::float8
                     AS invoiced,
                   (SELECT coalesce(sum(r.billed_quantity), 0) FROM supplier_returns r
                    WHERE r.grn_line_id = gl.id AND NOT r.retain_stock
                      AND r.cancelled_at IS NULL)::float8 AS "billedOut",
                   (SELECT coalesce(sum(r.billed_quantity), 0) FROM supplier_returns r
                    WHERE r.grn_line_id = gl.id AND r.cancelled_at IS NULL)::float8 AS "billedAll"
            FROM goods_receipt_lines gl
            JOIN goods_receipts g ON g.grn_no = gl.grn_no
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            JOIN purchase_orders po ON po.po_no = l.po_no
            WHERE gl.id = ${input.grnLineId}
          `.pipe(Effect.flatMap(decodeReceiptLines), Effect.orDie);
          if (!line) return yield* new NotFound({ entity: "GoodsReceiptLine", key });
          const grn = `GRN ${line.grnNo}`;
          if (line.cancelled)
            return yield* refuse(`${grn} is cancelled: there is nothing to return`);
          if (line.outwork) {
            return yield* refuse(
              `PO ${line.poNo} line ${line.lineNo} pays for work on a job: cancel the receipt instead`,
            );
          }
          const quantity = qty(input.quantity);
          const left = qty(line.quantity - line.returnedAll);
          if (quantity > left) {
            return yield* refuse(
              left > 0
                ? `Only ${left} of ${grn} line ${line.lineNo} is left to return`
                : `Everything ${grn} booked on line ${line.lineNo} has been returned`,
            );
          }
          if (line.partKind !== null) {
            yield* requireWhole(
              { kind: line.partKind, partNo: `${grn} line ${line.lineNo}` },
              quantity,
              left,
            );
          }
          // Goods not billed yet go back first; the rest are on a supplier invoice, whose value
          // the supplier owes back. Goods kept for a credit are claimed off what was billed.
          const unbilled = retain
            ? 0
            : Math.max(qty(line.quantity - line.invoiced - (line.returnedOut - line.billedOut)), 0);
          const billed = Math.min(
            Math.max(qty(quantity - unbilled), 0),
            Math.max(qty(line.invoiced - line.billedAll), 0),
          );

          yield* requireOpenDay(sql, input.returnedOn, "The return", {
            entity: "GoodsReceiptLine",
            key,
          });
          const returnedOn = input.returnedOn ?? businessDate();
          const [made] = yield* sql`
            INSERT INTO supplier_returns (grn_line_id, quantity, retain_stock, expect_replacement,
                                          reason, returned_on, created_by, billed_quantity)
            VALUES (${input.grnLineId}, ${quantity}, ${retain}, ${replace}, ${reason},
                    ${returnedOn}::date, ${yield* actorId}, ${billed})
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const returnId = made!.id;
          const reference = movementReference(returnId, line);

          if (!retain) {
            // The goods leave from the receipt's own pallets: free ones first, oldest first.
            if (line.partId !== null) {
              const pallets = yield* sql`
                SELECT id, quantity::float8 AS quantity FROM pallets
                WHERE source_grn_line_id = ${input.grnLineId} AND quantity > 0
                ORDER BY (works_order_no IS NOT NULL), id
                FOR UPDATE
              `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
              const onHand = qty(pallets.reduce((total, p) => total + p.quantity, 0));
              if (onHand < quantity) {
                return yield* refuse(
                  `Only ${onHand} of ${grn}'s stock is still on its pallets: the rest has been used, moved or shipped`,
                );
              }
              let toTake = quantity;
              for (const pallet of pallets) {
                if (toTake <= 0) break;
                const take = qty(Math.min(pallet.quantity, toTake));
                yield* ledger
                  .take({
                    type: "supplier_return",
                    palletId: pallet.id,
                    quantity: take,
                    reference,
                    movedOn: returnedOn,
                  })
                  .pipe(Effect.orDie);
                toTake = qty(toTake - take);
              }
            }
            const received = Math.max(qty(line.receivedQty - quantity), 0);
            // Sent again: the line is expected until it is in full. Otherwise it keeps its
            // state, an open line showing what it holds now.
            const status = replace
              ? received >= line.ordered
                ? "complete"
                : received > 0
                  ? "part_received"
                  : "open"
              : line.status === "complete" || line.status === "cancelled"
                ? line.status
                : received > 0
                  ? "part_received"
                  : "open";
            yield* sql`
              UPDATE purchase_order_lines
              SET received_qty = ${received}, status = ${status},
                  completed_at = ${status === "complete" || status === "cancelled" ? sql`coalesce(completed_at, now())` : null}
              WHERE id = ${line.poLineId}
            `.pipe(Effect.orDie);
            yield* refreshPoStatus(line.poNo);
          }
          const credited = yield* settleWithReturn(sql, {
            returnId,
            grnLineId: input.grnLineId,
            quantity,
          });
          // A replacement is billed again when it comes, so what was billed is credited all the
          // same. What the supplier has credited already is not asked for twice.
          const owed = replace ? billed : quantity;
          const already = Math.min(credited, owed);
          if (already > 0) {
            yield* sql`
              UPDATE supplier_returns SET credited_quantity = ${already} WHERE id = ${returnId}
            `.pipe(Effect.orDie);
          }
          const toCredit = qty(owed - already);
          if (toCredit > 0) {
            const note = `Return ${returnId}: ${reason}${already > 0 ? ` (${already} more credited already)` : ""}`;
            yield* sql`
              INSERT INTO purchase_follow_ups (po_line_id, grn_line_id, reason, quantity, note,
                                               raised_by, supplier_return_id)
              VALUES (${line.poLineId}, ${input.grnLineId}, 'returned', ${toCredit},
                      ${note}, ${yield* actorId}, ${returnId})
            `.pipe(Effect.orDie);
          }
          yield* syncBilledAhead(sql, [line.poLineId]);
          const [result] = yield* sql`${select} WHERE r.id = ${returnId}`.pipe(
            Effect.flatMap(decodeReturns),
            Effect.orDie,
          );
          return result!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancel = Effect.fn("SupplierReturns.cancel")(
        function* (id: number, reason: string) {
          const key = String(id);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "SupplierReturn", key, message }));
          const why = reason.trim();
          if (why === "") {
            return yield* new ValidationFailed({ message: "Say why the return is cancelled" });
          }
          // Locked in the order goods-in and a return lock them, then read in a later statement.
          const [owner] = yield* sql`
            SELECT l.po_no AS id FROM supplier_returns r
            JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            WHERE r.id = ${id}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (!owner) return yield* new NotFound({ entity: "SupplierReturn", key });
          yield* sql`SELECT po_no FROM purchase_orders WHERE po_no = ${owner.id} FOR UPDATE`.pipe(
            Effect.orDie,
          );
          yield* sql`
            SELECT r.id FROM supplier_returns r
            JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            WHERE r.id = ${id}
            FOR UPDATE OF r, gl, l
          `.pipe(Effect.orDie);
          const [ret] = yield* sql`
            SELECT r.id, gl.grn_no AS "grnNo", l.po_no AS "poNo", l.id AS "poLineId",
                   l.line_no AS "lineNo", l.part_id AS "partId", r.quantity::float8 AS quantity,
                   r.retain_stock AS "retainStock", r.expect_replacement AS "expectReplacement",
                   r.returned_on::text AS "returnedOn",
                   r.cancelled_at IS NOT NULL AS cancelled, l.quantity::float8 AS ordered,
                   l.received_qty::float8 AS "receivedQty", l.status,
                   EXISTS (SELECT 1 FROM goods_receipt_lines cl
                           JOIN goods_receipts cg ON cg.grn_no = cl.grn_no
                           WHERE cl.po_line_id = l.id AND cl.mark_complete
                             AND cg.cancelled_at IS NULL) AS "closedShort",
                   (SELECT max(ag.grn_no) FROM goods_receipt_lines al
                    JOIN goods_receipts ag ON ag.grn_no = al.grn_no
                    WHERE al.po_line_id = l.id AND ag.cancelled_at IS NULL
                      AND ag.created_at > r.created_at) AS "receivedAgainOn",
                   f.cleared_at IS NOT NULL AS "creditSettled",
                   coalesce(f.clear_note, '') AS "creditNote"
            FROM supplier_returns r
            JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            LEFT JOIN purchase_follow_ups f ON f.supplier_return_id = r.id
            WHERE r.id = ${id}
          `.pipe(Effect.flatMap(decodeCancelRows), Effect.orDie);
          if (!ret) return yield* new NotFound({ entity: "SupplierReturn", key });
          if (ret.cancelled) return yield* refuse(`Return ${id} is already cancelled`);
          const start = yield* openPeriodStart(sql);
          if (start !== null && ret.returnedOn < start) {
            return yield* refuse(
              closedMessage(
                `Return ${id}`,
                ret.returnedOn,
                "it stays. If the goods are back, add them to stock on the day they came",
              ),
            );
          }
          // A cleared follow-up is how RL One knows the supplier has credited the return.
          if (ret.creditSettled) {
            return yield* refuse(
              `The supplier's credit for return ${id} has been dealt with${ret.creditNote ? ` ("${ret.creditNote}")` : ""}, so the return can no longer be cancelled`,
            );
          }
          const received = qty(ret.receivedQty + ret.quantity);
          if (ret.expectReplacement && ret.receivedAgainOn !== null && received > ret.ordered) {
            return yield* refuse(
              `PO ${ret.poNo} line ${ret.lineNo} has been received again on GRN ${ret.receivedAgainOn} since this return reopened it: cancel that receipt first`,
            );
          }

          if (!ret.retainStock) {
            // Back onto the very pallets the goods came off.
            const taken = yield* sql`
              SELECT pallet_id AS id, -sum(quantity_delta)::float8 AS quantity
              FROM stock_movements
              WHERE type = 'supplier_return' AND reference = ${movementReference(id, ret)}
              GROUP BY pallet_id ORDER BY pallet_id
            `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
            for (const pallet of taken) {
              yield* ledger
                .addToPallet({
                  type: "supplier_return",
                  palletId: pallet.id,
                  quantity: pallet.quantity,
                  reference: `Return ${id} cancelled / GRN ${ret.grnNo} / PO ${ret.poNo}`,
                  reasonText: why,
                  // The return never happened: received not invoiced leaves it out of every day.
                  movedOn: ret.returnedOn,
                })
                .pipe(Effect.orDie);
            }
            const status =
              ret.status === "cancelled"
                ? ret.status
                : received >= ret.ordered || ret.closedShort || ret.status === "complete"
                  ? "complete"
                  : "part_received";
            yield* sql`
              UPDATE purchase_order_lines
              SET received_qty = ${received}, status = ${status},
                  completed_at = ${status === "part_received" ? null : sql`coalesce(completed_at, now())`}
              WHERE id = ${ret.poLineId}
            `.pipe(Effect.orDie);
            yield* refreshPoStatus(ret.poNo);
          }
          yield* sql`
            UPDATE purchase_follow_ups
            SET cleared_at = now(), cleared_by = ${yield* actorId},
                clear_note = ${`Return ${id} cancelled: ${why}`}
            WHERE supplier_return_id = ${id} AND cleared_at IS NULL
          `.pipe(Effect.orDie);
          yield* sql`
            UPDATE supplier_returns
            SET cancelled_at = now(), cancelled_by = ${yield* actorId}, cancel_reason = ${why}
            WHERE id = ${id}
          `.pipe(Effect.orDie);
          yield* reopenSettledByReturn(sql, id);
          yield* syncBilledAhead(sql, [ret.poLineId]);
          const [result] = yield* sql`${select} WHERE r.id = ${id}`.pipe(
            Effect.flatMap(decodeReturns),
            Effect.orDie,
          );
          return result!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return SupplierReturns.of({ returnToSupplier, cancel, list });
    }),
  );
}
