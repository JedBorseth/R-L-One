import { ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import type { StockLedger } from "../shared/StockLedger.ts";

/**
 * Pallet `alias` holds finished stock its job made: booked to stock from one of the job's own
 * receipts or those of a job split from it, or split off such a pallet, and not yet despatched or moved on. Filter on
 * `<alias>.works_order_no` for one job.
 */
export const MADE_STOCK_WHERE = (alias: string) => `${alias}.quantity > 0
  AND EXISTS (SELECT 1 FROM pallets src JOIN job_receipts r ON r.id = src.source_job_receipt_id
              JOIN works_orders rw ON rw.wo_no = r.wo_no
              WHERE src.id = coalesce(${alias}.split_from, ${alias}.id)
                AND ${alias}.works_order_no IN (rw.wo_no, rw.split_from_wo_no))`;

const HeldPallet = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  made: Schema.Boolean,
});
const decodeHeld = Schema.decodeUnknownEffect(Schema.Array(HeldPallet));

/**
 * Clears the finished stock held for a job whose order line is being cancelled: stock it made
 * is written off (`waste`) or freed (`stock`) and recorded as the job's leftovers; stock of the
 * item allocated to it from free stock goes back to free stock. Refuses, naming the quantity,
 * when the job made some and nobody said where it goes. Joins the caller's transaction.
 */
export const settleMadeStock = Effect.fn("settleMadeStock")(function* (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  input: {
    readonly woNo: number;
    readonly disposition: "waste" | "stock" | undefined;
    readonly reference: string;
  },
) {
  const { woNo, disposition, reference } = input;
  const held = yield* sql`
    SELECT pl.id, pl.part_id AS "partId", pl.quantity::float8 AS quantity,
           pl.unit_cost::float8 AS "unitCost", (${sql.literal(MADE_STOCK_WHERE("pl"))}) AS made
    FROM pallets pl JOIN works_orders w ON w.wo_no = pl.works_order_no
    WHERE pl.works_order_no = ${woNo} AND pl.part_id = w.part_id AND pl.quantity > 0
    ORDER BY pl.id
    FOR UPDATE OF pl
  `.pipe(Effect.flatMap(decodeHeld), Effect.orDie);
  const made = held.filter((p) => p.made);
  if (made.length > 0 && disposition === undefined) {
    const total = made.reduce((sum, p) => sum + p.quantity, 0);
    return yield* new ValidationFailed({
      message: `job ${woNo} has made ${total.toLocaleString("en-CA")} that are still in stock: say whether they go to waste or stay in stock`,
    });
  }
  const createdBy = made.length > 0 ? yield* actorId : null;
  for (const pallet of held) {
    if (pallet.made && disposition === "waste") {
      yield* ledger
        .take({
          type: "adjustment",
          palletId: pallet.id,
          quantity: pallet.quantity,
          reference,
          reasonText: "Made for a cancelled order line, written off to waste",
        })
        .pipe(Effect.orDie);
    } else {
      yield* ledger.allocate(pallet.id, null, reference).pipe(Effect.orDie);
    }
    if (pallet.made) {
      yield* sql`
        INSERT INTO job_leftovers ${sql.insert({
          wo_no: woNo,
          pallet_id: pallet.id,
          part_id: pallet.partId,
          quantity: pallet.quantity,
          unit_cost: pallet.unitCost,
          disposition: disposition ?? "stock",
          created_by: createdBy,
        })}
      `.pipe(Effect.orDie);
    }
  }
});
