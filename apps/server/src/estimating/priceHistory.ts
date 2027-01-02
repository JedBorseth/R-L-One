import { CurrentUser, SupplierPriceBandValue } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowAs } from "../shared/rows.ts";
import { insertRows } from "./sqlSupport.ts";

const readBands = rowAs(Schema.Struct({ bands: Schema.Array(SupplierPriceBandValue) }));

const sameBands = (
  a: ReadonlyArray<SupplierPriceBandValue>,
  b: ReadonlyArray<SupplierPriceBandValue>,
) =>
  a.length === b.length &&
  a.every(
    (band, i) =>
      band.fromFt2 === b[i]?.fromFt2 &&
      band.toFt2 === b[i]?.toFt2 &&
      band.pricePerMsf === b[i]?.pricePerMsf,
  );

/**
 * Keeps the old and new bands in the price history when they change. Joins the caller's
 * transaction.
 */
export const replaceBands = (
  sql: SqlClient.SqlClient,
  input: {
    readonly supplierMaterialId: number;
    readonly bands: ReadonlyArray<SupplierPriceBandValue>;
    readonly reason: string;
    readonly changeId?: number;
    /** Who made it, when nobody is signed in: a change put in on its day by RL One. */
    readonly changedBy?: string | null;
  },
) =>
  Effect.gen(function* () {
    const { bands: old } = yield* sql`
      SELECT coalesce(json_agg(json_build_object(
               'fromFt2', from_ft2::float8, 'toFt2', to_ft2::float8,
               'pricePerMsf', price_per_msf::float8) ORDER BY band_no), '[]'::json) AS bands
      FROM supplier_material_price_bands WHERE supplier_material_id = ${input.supplierMaterialId}
    `.pipe(readBands);
    yield* sql`
      DELETE FROM supplier_material_price_bands
      WHERE supplier_material_id = ${input.supplierMaterialId}
    `;
    const rows = input.bands.map((band, i) => ({
      supplier_material_id: input.supplierMaterialId,
      band_no: i + 1,
      from_ft2: band.fromFt2,
      to_ft2: band.toFt2,
      price_per_msf: band.pricePerMsf,
    }));
    yield* insertRows(sql, "supplier_material_price_bands", rows);
    if (sameBands(old, input.bands)) return false;
    const user = yield* Effect.serviceOption(CurrentUser);
    yield* sql`
      INSERT INTO supplier_material_price_history
        (supplier_material_id, supplier_code, grade, change_id, old_bands, new_bands, reason,
         changed_by)
      SELECT sm.id, sm.supplier_code, m.grade, ${input.changeId ?? null},
             ${JSON.stringify(old)}::jsonb, ${JSON.stringify(input.bands)}::jsonb,
             ${input.reason.trim()}, ${Option.match(user, { onNone: () => input.changedBy ?? null, onSome: (u) => u.id })}
      FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
      WHERE sm.id = ${input.supplierMaterialId}
    `;
    return true;
  }).pipe(Effect.orDie);
