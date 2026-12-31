import { GoodsReceiptTag, GoodsReceiptTags, IsoDate, NotFound } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeReceipts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      grnNo: Schema.Int,
      poNo: Schema.Int,
      supplierName: Schema.String,
      receivedOn: IsoDate,
    }),
  ),
);
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(GoodsReceiptTag));

/**
 * What the load tags of received pallets, and of received stacks of board, say. A finished pallet's tag comes from its job; goods
 * bought in may have no job, so this reads what the PO line knows of whose they are: its order
 * line, else its job's, else the customer of the item itself.
 */
export class ReceiptTags extends Context.Service<
  ReceiptTags,
  {
    readonly tags: (grnNo: number) => Effect.Effect<GoodsReceiptTags, NotFound>;
  }
>()("rl-one/purchasing/ReceiptTags") {
  static readonly layer = Layer.effect(
    ReceiptTags,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tags = Effect.fn("ReceiptTags.tags")(function* (grnNo: number) {
        const [receipt] = yield* sql`
          SELECT g.grn_no AS "grnNo", g.po_no AS "poNo", su.name AS "supplierName",
                 g.received_on::text AS "receivedOn"
          FROM goods_receipts g
          JOIN purchase_orders po ON po.po_no = g.po_no
          JOIN suppliers su ON su.code = po.supplier_code
          WHERE g.grn_no = ${grnNo}
        `.pipe(Effect.flatMap(decodeReceipts), Effect.orDie);
        if (!receipt) return yield* new NotFound({ entity: "GoodsReceipt", key: String(grnNo) });
        const lines = yield* sql`
          SELECT gl.id AS "grnLineId", l.line_no AS "lineNo", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description,
                 c.name AS "customerName", coalesce(v.customer_ref, '') AS "customerRef",
                 coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo",
                 so.order_no AS "orderNo", sol.line_no AS "orderLineNo",
                 l.works_order_no AS "woNo",
                 coalesce(v.length_16ths, 0) AS "length16ths",
                 coalesce(v.width_16ths, 0) AS "width16ths",
                 coalesce(v.depth_16ths, 0) AS "depth16ths",
                 coalesce(v.bundled, false) AS bundled,
                 coalesce(v.bundle_qty, 0)::float8 AS "bundleQty",
                 coalesce(x.pallets, '[]'::json) AS pallets,
                 CASE WHEN p.kind = 'board' THEN gl.quantity::float8 END AS sheets,
                 CASE WHEN p.kind = 'board' THEN made.part_no END AS "forPartNo"
          FROM goods_receipt_lines gl
          JOIN goods_receipts g ON g.grn_no = gl.grn_no
          JOIN purchase_order_lines l ON l.id = gl.po_line_id
          JOIN purchase_orders po ON po.po_no = l.po_no
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN works_orders w ON w.wo_no = l.works_order_no
          LEFT JOIN sales_order_lines sol ON sol.id = coalesce(
            l.sales_order_line_id, job_line_id(w.sales_order_line_id, w.split_from_wo_no))
          LEFT JOIN parts made ON made.id = coalesce(w.part_id, sol.part_id)
          LEFT JOIN sales_orders so ON so.order_no = coalesce(sol.order_no, po.sales_order_no)
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          CROSS JOIN LATERAL (
            SELECT json_agg(json_build_object('palletId', pa.id, 'quantity', pa.quantity::float8)
                            ORDER BY pa.id) AS pallets
            FROM pallets pa
            WHERE pa.source_grn_line_id = gl.id AND pa.quantity > 0 AND p.kind <> 'board') x
          WHERE gl.grn_no = ${grnNo} AND p.kind <> 'roll'
            AND (x.pallets IS NOT NULL
                 -- Board is kept by the sheet: its tags are for the stacks that came in.
                 OR (p.kind = 'board' AND gl.quantity > 0 AND g.cancelled_at IS NULL
                     AND NOT g.direct_to_customer))
          ORDER BY l.line_no, gl.id
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
        return new GoodsReceiptTags({ ...receipt, lines });
      });
      return ReceiptTags.of({ tags });
    }),
  );
}
