import {
  type AmendJobReceiptInput,
  type CurrentUser,
  InvalidState,
  type JobReceipt,
  NotFound,
  type ReverseJobReceiptInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { BY_CANCELLED_BOL, ON_LIVE_BOL } from "../shared/cancelledShipments.ts";
import { returnEmptyPallets, useEmptyPallets } from "../shared/EmptyPalletUse.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { freeOvers } from "./madeStock.ts";
import { decodeReceipts, RECEIPT_COLUMNS, receiptReference } from "./rows.ts";

const ReceiptLock = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  reversalOf: Schema.NullOr(Schema.Int),
  reversed: Schema.Boolean,
  isKit: Schema.Boolean,
  amendsId: Schema.NullOr(Schema.Int),
  /** Amendments made to it. */
  amendments: Schema.Int,
  /** The receipt with its amendments. */
  netQuantity: Schema.Number,
  jobStatus: Schema.String,
  partId: Schema.Int,
  /** The job's stock is held for its order line or kit, not free. */
  /** The job its boxes are held for; null when they are free stock. */
  heldForWoNo: Schema.NullOr(Schema.Int),
});
const decodeReceiptLocks = Schema.decodeUnknownEffect(Schema.Array(ReceiptLock));

const ReceiptPallet = Schema.Struct({
  id: Schema.Int,
  quantity: Schema.Number,
  /** What the receipt put on it. */
  produced: Schema.Number,
  /** Stock movements on the pallet besides the receipt's own. */
  otherMovements: Schema.Int,
  despatched: Schema.Boolean,
});
const decodeReceiptPallets = Schema.decodeUnknownEffect(Schema.Array(ReceiptPallet));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A pallet a receipt made, or one split off it, as an amendment reads it. */
const AmendPallet = Schema.Struct({
  id: Schema.Int,
  splitOff: Schema.Boolean,
  quantity: Schema.Number,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
  despatched: Schema.Boolean,
});
const decodeAmendPallets = Schema.decodeUnknownEffect(Schema.Array(AmendPallet));

/** Float tolerance for quantities stored with 2 decimals. */
const EPSILON = 0.000_001;

/**
 * Finished stock receipts put right after the event. A receipt is reversed by a receipt of the
 * negative quantity pointing at it, which takes the stock back off the pallets it made; only
 * while nothing else has happened to those pallets, so the stock and its history agree.
 */
export class StockReceipts extends Context.Service<
  StockReceipts,
  {
    readonly reverse: (
      input: ReverseJobReceiptInput,
    ) => Effect.Effect<JobReceipt, NotFound | InvalidState, CurrentUser>;
    readonly amend: (
      input: AmendJobReceiptInput,
    ) => Effect.Effect<JobReceipt, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/production/StockReceipts") {
  static readonly layer = Layer.effect(
    StockReceipts,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;

      const read = (id: number) =>
        sql`SELECT ${sql.literal(RECEIPT_COLUMNS)} FROM job_receipts r WHERE r.id = ${id}`.pipe(
          Effect.flatMap(decodeReceipts),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      /** Locks a receipt and its job. */
      const lockReceipt = Effect.fn("StockReceipts.lockReceipt")(function* (receiptId: number) {
        const [receipt] = yield* sql`
          SELECT r.id, r.wo_no AS "woNo", r.quantity::float8 AS quantity,
                 r.unit_cost::float8 AS "unitCost", r.reversal_of AS "reversalOf",
                 EXISTS (SELECT 1 FROM job_receipts rr WHERE rr.reversal_of = r.id) AS reversed,
                 EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = r.wo_no)
                   AS "isKit",
                 r.amends_id AS "amendsId",
                 (SELECT count(*) FROM job_receipts ra WHERE ra.amends_id = r.id)::int
                   AS amendments,
                 (r.quantity + coalesce((SELECT sum(ra.quantity) FROM job_receipts ra
                                         WHERE ra.amends_id = r.id), 0))::float8
                   AS "netQuantity",
                 w.status AS "jobStatus", w.part_id AS "partId",
                 (CASE WHEN job_line_id(w.sales_order_line_id, w.split_from_wo_no) IS NOT NULL
                       THEN coalesce(w.split_from_wo_no, w.wo_no)
                       WHEN EXISTS (SELECT 1 FROM works_orders kw
                                    WHERE kw.wo_no = w.kit_wo_no
                                      AND kw.status IN ('open', 'in_progress')) THEN w.wo_no
                  END) AS "heldForWoNo"
          FROM job_receipts r JOIN works_orders w ON w.wo_no = r.wo_no
          WHERE r.id = ${receiptId}
          FOR UPDATE OF r, w
        `.pipe(Effect.flatMap(decodeReceiptLocks));
        if (!receipt) {
          return yield* new NotFound({ entity: "JobReceipt", key: String(receiptId) });
        }
        return receipt;
      });

      const reverse = Effect.fn("StockReceipts.reverse")(function* (input: ReverseJobReceiptInput) {
        const id = yield* Effect.gen(function* () {
          const receipt = yield* lockReceipt(input.receiptId);
          const refuse = (message: string) =>
            new InvalidState({ entity: "JobReceipt", key: String(receipt.id), message });
          if (receipt.reversalOf !== null) {
            return yield* refuse(`it reverses receipt ${receipt.reversalOf}; it can't be reversed`);
          }
          if (receipt.amendsId !== null) {
            return yield* refuse(`it amends receipt ${receipt.amendsId}; amend that receipt`);
          }
          if (receipt.amendments > 0) {
            return yield* refuse("the receipt has been amended; amend it to 0 to take it all back");
          }
          if (receipt.reversed) return yield* refuse("the receipt is already reversed");
          if (receipt.isKit) {
            // Assembling kits also took their components out of stock.
            return yield* refuse("a kit's receipt also used its components; adjust the stock");
          }

          const pallets = yield* sql`
            SELECT pl.id, pl.quantity::float8 AS quantity,
                   coalesce((SELECT m.quantity_delta FROM stock_movements m
                             WHERE m.pallet_id = pl.id AND m.type = 'production_receipt'
                             ORDER BY m.id LIMIT 1), 0)::float8 AS produced,
                   (SELECT count(*) FROM stock_movements m
                    WHERE m.pallet_id = pl.id AND NOT ${sql.literal(BY_CANCELLED_BOL("m"))})::int - 1
                     AS "otherMovements",
                   ${sql.literal(ON_LIVE_BOL("pl"))} AS despatched
            FROM pallets pl WHERE pl.source_job_receipt_id = ${receipt.id}
            ORDER BY pl.id
            FOR UPDATE OF pl
          `.pipe(Effect.flatMap(decodeReceiptPallets));
          const despatched = pallets.filter((p) => p.despatched).map((p) => p.id);
          if (despatched.length > 0) {
            return yield* refuse(
              `${palletsText(despatched)} been shipped; cancel the shipment first`,
            );
          }
          const touched = pallets
            .filter((p) => p.otherMovements > 0 || Math.abs(p.quantity - p.produced) > EPSILON)
            .map((p) => p.id);
          if (touched.length > 0) {
            return yield* refuse(
              `${palletsText(touched)} been moved, split, allocated, adjusted or counted since the receipt; put the stock right on the stock screens`,
            );
          }

          const [reversal] = yield* sql`
            INSERT INTO job_receipts ${sql.insert({
              wo_no: receipt.woNo,
              quantity: -receipt.quantity,
              unit_cost: receipt.unitCost,
              received_at: new Date(),
              reason: input.reason.trim(),
              reversal_of: receipt.id,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          const bookedAs = receiptReference(receipt.woNo, receipt.id);
          const reference = `${bookedAs} reversed`;
          for (const pallet of pallets) {
            if (pallet.quantity <= 0) continue;
            yield* ledger.take({
              type: "production_receipt",
              palletId: pallet.id,
              quantity: pallet.quantity,
              reference,
              reasonText: input.reason.trim(),
            });
          }
          // The empty pallets the booking used go back into stock (docs/empty-pallets.md).
          yield* returnEmptyPallets(sql, ledger, bookedAs, {
            reference,
            reasonText: input.reason.trim(),
          });
          return reversal!.id;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
          // The pallets are locked and hold what the receipt put on them.
          Effect.catchTag("InsufficientStock", Effect.die),
        );
        return yield* read(id);
      });

      /**
       * Changes what a receipt put into stock, its stock with it (OrderlineBOX's amend of a BTS
       * booking): less is taken back off its pallets from the first on, those split off them
       * last, more goes on the last pallet it made still in stock. Despatched pallets are left
       * alone.
       */
      const amend = Effect.fn("StockReceipts.amend")(function* (input: AmendJobReceiptInput) {
        const id = yield* Effect.gen(function* () {
          const receipt = yield* lockReceipt(input.receiptId);
          const refuse = (message: string) =>
            new InvalidState({ entity: "JobReceipt", key: String(receipt.id), message });
          if (receipt.reversalOf !== null) {
            return yield* refuse(`it reverses receipt ${receipt.reversalOf}; it can't be amended`);
          }
          if (receipt.amendsId !== null) {
            return yield* refuse(`it amends receipt ${receipt.amendsId}; amend that receipt`);
          }
          if (receipt.reversed) return yield* refuse("the receipt is reversed");
          if (receipt.isKit) {
            return yield* refuse("a kit's receipt also used its components; adjust the stock");
          }
          if (receipt.jobStatus === "cancelled") return yield* refuse("the job is cancelled");
          const change = Math.round((input.quantity - receipt.netQuantity) * 100) / 100;
          if (Math.abs(change) <= EPSILON) {
            return yield* new ValidationFailed({
              message: `the receipt already put ${receipt.netQuantity} into stock`,
            });
          }

          const pallets = yield* sql`
            SELECT pl.id, pl.split_from IS NOT NULL AS "splitOff",
                   pl.quantity::float8 AS quantity, pl.location_code AS "locationCode",
                   pl.pallet_type_code AS "palletTypeCode",
                   ${sql.literal(ON_LIVE_BOL("pl"))} AS despatched
            FROM pallets pl JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
            WHERE src.source_job_receipt_id = ${receipt.id}
            ORDER BY pl.id
            FOR UPDATE OF pl
          `.pipe(Effect.flatMap(decodeAmendPallets));
          const inStock = pallets.filter((p) => !p.despatched && p.quantity > EPSILON);
          const [amendment] = yield* sql`
            INSERT INTO job_receipts ${sql.insert({
              wo_no: receipt.woNo,
              quantity: change,
              unit_cost: receipt.unitCost,
              received_at: new Date(),
              reason: input.reason.trim(),
              amends_id: receipt.id,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          const reference = `${receiptReference(receipt.woNo, receipt.id)} amended`;
          const reasonText = input.reason.trim();
          if (change < 0) {
            const available = inStock.reduce((sum, p) => sum + p.quantity, 0);
            if (available + EPSILON < -change) {
              return yield* refuse(
                `its pallets hold ${available} still in stock, less than the ${-change} to take back; put the stock right on the stock screens`,
              );
            }
            let left = -change;
            for (const pallet of inStock) {
              if (left <= EPSILON) break;
              const quantity = Math.min(left, pallet.quantity);
              yield* ledger.take({
                type: "production_receipt",
                palletId: pallet.id,
                quantity,
                reference,
                reasonText,
              });
              left = Math.round((left - quantity) * 100) / 100;
            }
          } else {
            const last = inStock.filter((p) => !p.splitOff).at(-1);
            if (last) {
              yield* ledger.addToPallet({
                type: "production_receipt",
                palletId: last.id,
                quantity: change,
                reference,
                reasonText,
              });
            } else {
              const first = pallets[0];
              const palletId = yield* ledger.receive({
                type: "production_receipt",
                partId: receipt.partId,
                quantity: change,
                unitCost: receipt.unitCost,
                worksOrderNo: receipt.heldForWoNo,
                palletTypeCode: first?.palletTypeCode ?? null,
                locationCode: first?.locationCode,
                sourceJobReceiptId: receipt.id,
                reference,
                reasonText,
              });
              // A new pallet takes an empty one off stock (docs/empty-pallets.md).
              yield* useEmptyPallets(sql, ledger, [palletId], { reference });
              yield* freeOvers(sql, ledger, {
                of: { woNo: receipt.woNo },
                reference: `WO ${receipt.woNo}: made over the order`,
              });
            }
          }
          return amendment!.id;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
          // The pallets are locked and were checked to hold what is taken.
          Effect.catchTag("InsufficientStock", Effect.die),
        );
        return yield* read(id);
      });

      return StockReceipts.of({ reverse, amend });
    }),
  );
}

const palletsText = (ids: ReadonlyArray<number>) =>
  ids.length === 1 ? `pallet ${ids[0]} has` : `pallets ${ids.join(", ")} have`;
