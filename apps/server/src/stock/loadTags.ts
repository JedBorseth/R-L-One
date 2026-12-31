import { LoadTag } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";

const decodeTags = Schema.decodeUnknownEffect(Schema.Array(LoadTag));

/**
 * What the load tags of `palletIds` say (`LoadTag`), in that order. A pallet's order is its
 * job's (the one it is held for, else the one that booked it, as `StockPallet.jobNo`), else the
 * order line its goods were bought for.
 */
export const loadTags = (sql: SqlClient.SqlClient, palletIds: ReadonlyArray<number>) =>
  sql`
    SELECT pl.id AS "palletId", pl.quantity::float8 AS quantity, pl.created_at AS "createdAt",
           p.part_no AS "partNo",
           coalesce(nullif(sol.description, ''), nullif(v.description, ''), p.description, '')
             AS description,
           job.wo_no AS "woNo", sol.order_no AS "orderNo", sol.line_no AS "lineNo",
           c.name AS "customerName",
           coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo",
           coalesce(v.customer_ref, '') AS "customerRef", coalesce(da.name, '') AS "deliverTo",
           coalesce(v.length_16ths, 0) AS "length16ths", coalesce(v.width_16ths, 0) AS "width16ths",
           coalesce(v.depth_16ths, 0) AS "depth16ths", coalesce(v.bundled, false) AS bundled,
           coalesce(v.bundle_qty, 0) AS "bundleQty",
           -- The same pallets in the same order as on the job's labels (JobSheetRepo).
           (SELECT json_build_object('no', count(*) FILTER (WHERE jp.id <= pl.id), 'of', count(*))
            FROM pallets jp
            JOIN pallets jsrc ON jsrc.id = coalesce(jp.split_from, jp.id)
            JOIN job_receipts jr ON jr.id = jsrc.source_job_receipt_id
            WHERE jr.wo_no = (SELECT own.wo_no FROM pallets osrc
                              JOIN job_receipts own ON own.id = osrc.source_job_receipt_id
                              WHERE osrc.id = coalesce(pl.split_from, pl.id))
            HAVING count(*) > 0) AS "jobPallet"
    FROM pallets pl
    JOIN parts p ON p.id = pl.part_id
    LEFT JOIN works_orders job ON p.kind = 'finished' AND job.wo_no = coalesce(
      pl.works_order_no,
      (SELECT jr.wo_no FROM pallets src
       JOIN job_receipts jr ON jr.id = src.source_job_receipt_id
       WHERE src.id = coalesce(pl.split_from, pl.id)))
    -- The design the pallet's job was made to, else the item's now.
    LEFT JOIN LATERAL job_design(p.spec_version_id, job.kept_design) v ON true
    LEFT JOIN goods_receipt_lines gl ON gl.id = pl.source_grn_line_id
    LEFT JOIN purchase_order_lines pol ON pol.id = gl.po_line_id
    LEFT JOIN sales_order_lines sol ON sol.id = coalesce(
      job_line_id(job.sales_order_line_id, job.split_from_wo_no), pol.sales_order_line_id)
    LEFT JOIN sales_orders so ON so.order_no = sol.order_no
    LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
    LEFT JOIN delivery_addresses da ON da.id = ${sql.literal(LINE_SHIP_TO())}
    WHERE pl.id IN ${sql.in(palletIds)}
  `.pipe(
    Effect.flatMap(decodeTags),
    Effect.orDie,
    Effect.map((tags) => palletIds.flatMap((id) => tags.filter((t) => t.palletId === id))),
    Effect.withSpan("loadTags"),
  );
