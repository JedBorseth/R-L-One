import {
  type CurrentUser,
  InvalidState,
  type IsoDate,
  NotFound,
  SupplierReturn,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { StockLedger } from "../shared/StockLedger.ts";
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
  ordered: Schema.Number,
  receivedQty: Schema.Number,
  status: Schema.String,
  outwork: Schema.Boolean,
  returnedOut: Schema.Number,
  returnedAll: Schema.Number,
  invoiced: Schema.Number,
});
const PalletRow = Schema.Struct({ id: Schema.Int, quantity: Schema.Number });
const IdRow = Schema.Struct({ id: Schema.Int });
const decodeReceiptLines = Schema.decodeUnknownEffect(Schema.Array(ReceiptLineRow));
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(PalletRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(IdRow));
const decodeReturns = Schema.decodeUnknownEffect(Schema.Array(SupplierReturn));

/** A quantity to 2 decimals, as stored. */
const qty = (value: number) => Math.round(value * 100) / 100;

/**
 * Goods sent back to a supplier from a receipt line (OrderlineBOX `PCKt001err`). In one
 * transaction the return is recorded, the goods come off the receipt's pallets and the PO
 * line's received quantity (unless they are kept, "Retain Stock"), the line reopens when the
 * supplier is to send them again, and otherwise a follow-up asks the supplier for credit.
 */
export class SupplierReturns extends Context.Service<
  SupplierReturns,
  {
    readonly returnToSupplier: (
      input: ReturnToSupplierInput,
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
               r.created_at AS "createdAt",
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
        ];
        return yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY r.returned_on DESC, r.id DESC
          LIMIT ${Math.min(input.limit ?? 500, 2000)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeReturns), Effect.orDie);
      });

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
          // matched while this waited would be missed and invoiced goods could go back.
          yield* sql`
            SELECT gl.id FROM goods_receipt_lines gl
            JOIN purchase_order_lines l ON l.id = gl.po_line_id
            WHERE gl.id = ${input.grnLineId}
            FOR UPDATE OF gl, l
          `.pipe(Effect.orDie);
          const [line] = yield* sql`
            SELECT gl.grn_no AS "grnNo", l.po_no AS "poNo", gl.quantity::float8 AS quantity,
                   g.cancelled_at IS NOT NULL AS cancelled, l.id AS "poLineId",
                   l.line_no AS "lineNo", l.part_id AS "partId", l.quantity::float8 AS ordered,
                   l.received_qty::float8 AS "receivedQty", l.status,
                   (l.job_operation_id IS NOT NULL
                    OR (po.type = 'back_to_back' AND l.works_order_no IS NOT NULL)) AS outwork,
                   (SELECT coalesce(sum(r.quantity), 0) FROM supplier_returns r
                    WHERE r.grn_line_id = gl.id AND NOT r.retain_stock)::float8 AS "returnedOut",
                   (SELECT coalesce(sum(r.quantity), 0) FROM supplier_returns r
                    WHERE r.grn_line_id = gl.id)::float8 AS "returnedAll",
                   (SELECT coalesce(sum(il.quantity), 0) FROM purchase_invoice_lines il
                    WHERE il.grn_line_id = gl.id)::float8 AS invoiced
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
          if (!retain) {
            const free = qty(line.quantity - line.returnedOut - line.invoiced);
            if (quantity > free) {
              return yield* refuse(
                `${qty(line.invoiced)} of ${grn} line ${line.lineNo} is on a supplier invoice: ` +
                  `at most ${Math.max(free, 0)} can go back; take it off the invoice first, or keep the goods and claim a credit`,
              );
            }
          }

          const [made] = yield* sql`
            INSERT INTO supplier_returns (grn_line_id, quantity, retain_stock, expect_replacement,
                                          reason, returned_on, created_by)
            VALUES (${input.grnLineId}, ${quantity}, ${retain}, ${replace}, ${reason},
                    coalesce(${input.returnedOn ?? null}::date, current_date), ${yield* actorId})
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const returnId = made!.id;
          const reference = `Return ${returnId} / ${grn} / PO ${line.poNo}`;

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
                  `Only ${onHand} of ${grn}'s stock is still on its pallets: the rest has been used, moved or despatched`,
                );
              }
              let toTake = quantity;
              for (const pallet of pallets) {
                if (toTake <= 0) break;
                const take = qty(Math.min(pallet.quantity, toTake));
                yield* ledger
                  .take({ type: "supplier_return", palletId: pallet.id, quantity: take, reference })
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
            yield* sql`
              UPDATE purchase_orders po SET updated_at = now(), status = (
                SELECT CASE
                  WHEN bool_and(l.status = 'cancelled') THEN 'cancelled'
                  WHEN bool_and(l.status IN ('complete', 'cancelled')) THEN 'complete'
                  ELSE 'open' END
                FROM purchase_order_lines l WHERE l.po_no = po.po_no)
              WHERE po.po_no = ${line.poNo}
            `.pipe(Effect.orDie);
          }
          if (!replace) {
            yield* sql`
              INSERT INTO purchase_follow_ups (po_line_id, grn_line_id, reason, quantity, note,
                                               raised_by)
              VALUES (${line.poLineId}, ${input.grnLineId}, 'returned', ${quantity},
                      ${`Return ${returnId}: ${reason}`}, ${yield* actorId})
            `.pipe(Effect.orDie);
          }
          const [result] = yield* sql`${select} WHERE r.id = ${returnId}`.pipe(
            Effect.flatMap(decodeReturns),
            Effect.orDie,
          );
          return result!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return SupplierReturns.of({ returnToSupplier, list });
    }),
  );
}
