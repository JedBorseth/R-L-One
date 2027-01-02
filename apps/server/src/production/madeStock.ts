import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { AT_CUSTOMER_LOCATION } from "../shared/customerLocations.ts";
import { invalid } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import type { StockLedger } from "../shared/StockLedger.ts";
import { readIds } from "./rows.ts";

/**
 * Pallet `alias` holds finished stock its job, or a job split from it, made. Filter on
 * `<alias>.works_order_no` for one job.
 */
export const MADE_STOCK_WHERE = (alias: string) => `${alias}.quantity > 0
  AND EXISTS (SELECT 1 FROM pallets src JOIN job_receipts r ON r.id = src.source_job_receipt_id
              JOIN works_orders rw ON rw.wo_no = r.wo_no
              WHERE src.id = coalesce(${alias}.split_from, ${alias}.id)
                AND ${alias}.works_order_no IN (rw.wo_no, rw.split_from_wo_no))`;

export const StockPallet = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
});
export const readStockPallets = rowsAs(StockPallet);
/** Select list of `StockPallet`, for pallet `pl`. */
export const STOCK_PALLET = `
  pl.id, pl.part_id AS "partId", pl.quantity::float8 AS quantity,
  pl.unit_cost::float8 AS "unitCost", pl.location_code AS "locationCode",
  pl.pallet_type_code AS "palletTypeCode"`;

/**
 * Moves `quantity` of a pallet to `worksOrderNo` (null: free stock), split off it when that is
 * only part. Answers with the pallet it is on.
 */
export const reassign = Effect.fn("reassign")(function* (
  ledger: StockLedger["Service"],
  pallet: typeof StockPallet.Type,
  quantity: number,
  worksOrderNo: number | null,
  reference: string,
) {
  if (pallet.quantity <= quantity) {
    yield* ledger.allocate(pallet.id, worksOrderNo, reference);
    return pallet.id;
  }
  yield* ledger.take({ type: "transfer_out", palletId: pallet.id, quantity, reference });
  const { partId, unitCost, locationCode, palletTypeCode } = pallet;
  return yield* ledger.receive({
    type: "transfer_in",
    partId,
    quantity,
    unitCost,
    locationCode,
    palletTypeCode,
    worksOrderNo,
    reference,
  });
}, Effect.orDie);

const HeldPallet = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  made: Schema.Boolean,
});
const readHeld = rowsAs(HeldPallet);
const readOvers = rowsOf({ ...HeldPallet.fields, woNo: Schema.Int });
/** Select list for pallet `pl`, held for a job. */
const HELD_COLUMNS = `
  pl.id, pl.part_id AS "partId", pl.quantity::float8 AS quantity,
  pl.unit_cost::float8 AS "unitCost", (${MADE_STOCK_WHERE("pl")}) AS made`;

/** Records a pallet a job made and no longer holds. */
export const recordLeftover = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  woNo: number,
  pallet: Pick<typeof HeldPallet.Type, "id" | "partId" | "quantity" | "unitCost">,
  disposition: "waste" | "stock",
) {
  yield* sql`
    INSERT INTO job_leftovers ${sql.insert({
      wo_no: woNo,
      pallet_id: pallet.id,
      part_id: pallet.partId,
      quantity: pallet.quantity,
      unit_cost: pallet.unitCost,
      disposition,
      created_by: yield* actorId,
    })}
  `;
}, Effect.orDie);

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
    SELECT ${sql.literal(HELD_COLUMNS)}
    FROM pallets pl JOIN works_orders w ON w.wo_no = pl.works_order_no
    WHERE pl.works_order_no = ${woNo} AND pl.part_id = w.part_id AND pl.quantity > 0
    ORDER BY pl.id
    FOR UPDATE OF pl
  `.pipe(readHeld);
  const made = held.filter((p) => p.made);
  if (made.length > 0 && disposition === undefined) {
    const total = made.reduce((sum, p) => sum + p.quantity, 0);
    return yield* invalid(
      `job ${woNo} has made ${total.toLocaleString("en-CA")} that are still in stock: say whether they go to waste or stay in stock`,
    );
  }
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
    if (pallet.made) yield* recordLeftover(sql, woNo, pallet, disposition ?? "stock");
  }
});

/**
 * Frees what a finished job still holds once its order line is done with: boxes made over the
 * order, for anyone to use. Does nothing while the line is open, or while its job or one split off
 * it is: completing that job asks where its leftovers go. `of` is the order lines just closed, or
 * the job just finished. Joins the caller's transaction.
 */
export const freeOvers = Effect.fn("freeOvers")(function* (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  input: {
    readonly of: { readonly lineIds: ReadonlyArray<number> } | { readonly woNo: number };
    readonly reference: string;
  },
) {
  const { of, reference } = input;
  if ("lineIds" in of && of.lineIds.length === 0) return;
  const held = yield* sql`
    SELECT ${sql.literal(HELD_COLUMNS)}, w.wo_no AS "woNo"
    FROM works_orders w
    JOIN sales_order_lines l ON l.id = w.sales_order_line_id AND l.status = 'complete'
    JOIN pallets pl ON pl.works_order_no = w.wo_no AND pl.part_id = w.part_id AND pl.quantity > 0
    WHERE w.status = 'complete'
      AND ${
        "lineIds" in of
          ? sql`w.sales_order_line_id IN ${sql.in(of.lineIds)}`
          : sql`w.wo_no = (SELECT coalesce(j.split_from_wo_no, j.wo_no) FROM works_orders j
                           WHERE j.wo_no = ${of.woNo})`
      }
      AND NOT EXISTS (SELECT 1 FROM works_orders sj
                      WHERE sj.split_from_wo_no = w.wo_no AND sj.status IN ('open', 'in_progress'))
      AND NOT ${sql.literal(AT_CUSTOMER_LOCATION("pl"))}
    ORDER BY pl.id
    FOR UPDATE OF pl
  `.pipe(readOvers);
  for (const pallet of held) {
    yield* ledger.allocate(pallet.id, null, reference).pipe(Effect.orDie);
    if (pallet.made) yield* recordLeftover(sql, pallet.woNo, pallet, "stock");
  }
});

/** `freeOvers`, for a job just finished or booked in. */
export const freeJobOvers = (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  woNo: number,
) => freeOvers(sql, ledger, { of: { woNo }, reference: `WO ${woNo}: made over the order` });

/**
 * Holds again, for the jobs of order lines that reopened, the pallets `freeOvers` freed under
 * `reference` that nobody has used or held since. Joins the caller's transaction.
 */
export const holdOversAgain = Effect.fn("holdOversAgain")(function* (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  input: {
    readonly lineIds: ReadonlyArray<number>;
    readonly freedBy: string;
    readonly reference: string;
  },
) {
  if (input.lineIds.length === 0) return;
  const jobs = yield* sql<{ woNo: number; partId: number }>`
    SELECT w.wo_no AS "woNo", w.part_id AS "partId" FROM works_orders w
    JOIN sales_order_lines l ON l.id = w.sales_order_line_id AND l.status = 'open'
    WHERE l.id IN ${sql.in(input.lineIds)} AND w.status <> 'cancelled'
    ORDER BY w.wo_no
  `.pipe(Effect.orDie);
  for (const job of jobs) {
    const freed = yield* sql`
      SELECT pl.id FROM pallets pl
      WHERE pl.part_id = ${job.partId} AND pl.works_order_no IS NULL AND pl.quantity > 0
        AND EXISTS (SELECT 1 FROM job_leftovers jl
                    WHERE jl.pallet_id = pl.id AND jl.wo_no = ${job.woNo}
                      AND jl.disposition = 'stock')
        AND EXISTS (SELECT 1 FROM stock_movements m
                    WHERE m.pallet_id = pl.id AND m.part_id = pl.part_id
                      AND m.type = 'allocation' AND m.reference = ${input.freedBy})
      ORDER BY pl.id
      FOR UPDATE OF pl
    `.pipe(readIds);
    for (const { id } of freed) {
      yield* ledger.allocate(id, job.woNo, input.reference).pipe(Effect.orDie);
      yield* sql`
        DELETE FROM job_leftovers
        WHERE pallet_id = ${id} AND wo_no = ${job.woNo} AND disposition = 'stock'
      `.pipe(Effect.orDie);
    }
  }
});
