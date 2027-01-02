import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";
import type { StockLedger } from "../shared/StockLedger.ts";

const readPallets = rowsOf({
  id: Schema.Int,
  partNo: Schema.String,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  warehouseCode: Schema.NullOr(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
});
const readParts = rowsOf({ id: Schema.Int, partNo: Schema.String });

/**
 * Moves one version's free finished stock to another version's part, in the caller's transaction,
 * and returns the quantity moved. Stock held for a job stays. The version moved to gets its
 * finished part if it has none, so it counts from then on as used (`VERSION_ORDERED`): the caller
 * lets stock go only to an approved one.
 */
export const moveVersionStock = Effect.fn("specs.moveVersionStock")(function* (
  { sql, ledger }: { readonly sql: SqlClient.SqlClient; readonly ledger: StockLedger["Service"] },
  fromVersionId: number,
  toVersionId: number,
) {
  const pallets = yield* sql`
    SELECT pl.id, p.part_no AS "partNo", pl.quantity::float8 AS quantity,
           pl.unit_cost::float8 AS "unitCost", pl.location_code AS "locationCode",
           pl.warehouse_code AS "warehouseCode", pl.pallet_type_code AS "palletTypeCode"
    FROM pallets pl JOIN parts p ON p.id = pl.part_id
    WHERE p.spec_version_id = ${fromVersionId} AND pl.quantity > 0
      AND pl.works_order_no IS NULL
    ORDER BY pl.id
    FOR UPDATE OF pl
  `.pipe(readPallets);
  if (pallets.length === 0) return 0;
  // The part an order of the version would make (`SalesOrderRepo.finishedPart`).
  yield* sql`
    INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
    SELECT item_number(s.item_no, v.version_no), 'finished', v.description, v.id, s.customer_code
    FROM spec_versions v JOIN specs s ON s.id = v.spec_id
    WHERE v.id = ${toVersionId}
    ON CONFLICT (spec_version_id) DO NOTHING
  `.pipe(Effect.orDie);
  const [to] = yield* sql`
    SELECT id, part_no AS "partNo" FROM parts WHERE spec_version_id = ${toVersionId}
  `.pipe(readParts);
  if (!to) return yield* Effect.die(new Error(`item version ${toVersionId} has no part`));
  let moved = 0;
  for (const { id: palletId, partNo, ...pallet } of pallets) {
    // The pallets are locked and hold what was read, so neither can fail.
    yield* ledger
      .take({
        type: "transfer_out",
        palletId,
        quantity: pallet.quantity,
        reference: `TO ${to.partNo}`,
      })
      .pipe(Effect.orDie);
    yield* ledger.receive({
      type: "transfer_in",
      partId: to.id,
      ...pallet,
      reference: `FROM ${partNo}`,
    });
    moved = Math.round((moved + pallet.quantity) * 100) / 100;
  }
  return moved;
});
