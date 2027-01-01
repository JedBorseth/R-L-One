import { type BoardSupplierOption, IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodePaid = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      materialId: Schema.Int,
      supplierCode: Schema.String,
      pricePerMsf: Schema.Number,
      poNo: Schema.Int,
      on: IsoDate,
    }),
  ),
);

/**
 * What each supplier was last paid per MSF for these grades, in its own currency: the price of
 * board from one with none on file. Board to order, a job's board ordered with its order and the
 * stock sheets' re-order all go by it. The lookup gives `BoardSupplierOption`'s `lastPaid` for a
 * supplier whose `price` is null.
 */
export const lastPaidPrices = Effect.fn("lastPaidPrices")(function* (
  sql: SqlClient.SqlClient,
  materialIds: ReadonlyArray<number>,
) {
  const paid = yield* sql`
    SELECT DISTINCT ON (bp.material_id, po.supplier_code)
           bp.material_id AS "materialId", po.supplier_code AS "supplierCode",
           ol.price::float8 AS "pricePerMsf", po.po_no AS "poNo",
           po.order_date::text AS "on"
    FROM purchase_order_lines ol
    JOIN purchase_orders po ON po.po_no = ol.po_no
    JOIN suppliers su ON su.code = po.supplier_code
    JOIN parts bp ON bp.id = ol.part_id
    WHERE bp.material_id IN ${sql.in(materialIds)} AND ol.price_basis = 'per_msf'
      AND ol.status <> 'cancelled' AND ol.price > 0
      AND po.currency_code = su.currency_code
    ORDER BY bp.material_id, po.supplier_code, po.order_date DESC, po.po_no DESC, ol.id DESC
  `.pipe(Effect.flatMap(decodePaid), Effect.orDie);
  return (
    supplierCode: string,
    materialId: number,
    price: number | null,
  ): Pick<BoardSupplierOption, "lastPaid"> => {
    const last = paid.find((x) => x.supplierCode === supplierCode && x.materialId === materialId);
    return price === null && last
      ? { lastPaid: { pricePerMsf: last.pricePerMsf, poNo: last.poNo, on: last.on } }
      : {};
  };
});
