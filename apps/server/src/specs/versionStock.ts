import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import type { StockLedger } from "../shared/StockLedger.ts";

const FreePallet = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  warehouseCode: Schema.NullOr(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
});
const decodePallets = decodeRows(FreePallet);
const decodeParts = decodeRows(Schema.Struct({ id: Schema.Int, partNo: Schema.String }));

/**
 * Moves the free finished stock of one version of an item to another version's part, inside
 * the caller's transaction, and returns the quantity moved (0 when none is free). Each pallet
 * becomes a pallet of the other part at the same place, pallet type and cost, and the stock
 * history of both parts says where it went and came from, as a transfer between parts does
 * (`StockRepo.transferStock`). Stock held for a job stays where it is.
 *
 * The version moved to gets its finished part here if it has none, so it counts from then on
 * as a version that has been used (`VERSION_ORDERED`): the caller lets stock go only to a
 * version that is approved.
 */
export const moveVersionStock = Effect.fn("specs.moveVersionStock")(function* (
  { sql, ledger }: { readonly sql: SqlClient.SqlClient; readonly ledger: StockLedger["Service"] },
  fromVersionId: number,
  toVersionId: number,
) {
  const pallets = yield* decodePallets(sql`
    SELECT pl.id, p.part_no AS "partNo", pl.quantity::float8 AS quantity,
           pl.unit_cost::float8 AS "unitCost", pl.location_code AS "locationCode",
           pl.warehouse_code AS "warehouseCode", pl.pallet_type_code AS "palletTypeCode"
    FROM pallets pl JOIN parts p ON p.id = pl.part_id
    WHERE p.spec_version_id = ${fromVersionId} AND pl.quantity > 0
      AND pl.works_order_no IS NULL
    ORDER BY pl.id
    FOR UPDATE OF pl
  `);
  if (pallets.length === 0) return 0;
  // The part an order of the version would make (`SalesOrderRepo.finishedPart`).
  yield* sql`
    INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
    SELECT item_number(s.item_no, v.version_no), 'finished', v.description, v.id, s.customer_code
    FROM spec_versions v JOIN specs s ON s.id = v.spec_id
    WHERE v.id = ${toVersionId}
    ON CONFLICT (spec_version_id) DO NOTHING
  `.pipe(Effect.orDie);
  const [to] = yield* decodeParts(sql`
    SELECT id, part_no AS "partNo" FROM parts WHERE spec_version_id = ${toVersionId}
  `);
  if (!to) return yield* Effect.die(new Error(`item version ${toVersionId} has no part`));
  let moved = 0;
  for (const pallet of pallets) {
    // The pallets are locked and hold what was read, so neither can fail.
    yield* ledger
      .take({
        type: "transfer_out",
        palletId: pallet.id,
        quantity: pallet.quantity,
        reference: `TO ${to.partNo}`,
      })
      .pipe(Effect.orDie);
    yield* ledger.receive({
      type: "transfer_in",
      partId: to.id,
      quantity: pallet.quantity,
      unitCost: pallet.unitCost,
      locationCode: pallet.locationCode,
      warehouseCode: pallet.warehouseCode,
      palletTypeCode: pallet.palletTypeCode,
      reference: `FROM ${pallet.partNo}`,
    });
    moved = Math.round((moved + pallet.quantity) * 100) / 100;
  }
  return moved;
});
