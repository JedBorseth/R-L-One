import type * as SqlClient from "effect/sql/SqlClient";
import { BOARD_NEEDS, coveredFor } from "../production/boardPromises.ts";
import { INK_JOB_WHERE, INK_JOBS_FROM } from "./inkSql.ts";

/**
 * SQL for a part `p`'s stock figures, shared by the stock lists and reports:
 * `s.physical` and `s.allocated` from open pallets (allocated: held for a job, i.e. an
 * order's or a kit's job or board bought for a job; stock made on a stock job is free, as
 * booking it to stock leaves the pallet unallocated), `o.on_order` from open PO lines and
 * `o.on_order_stock` from those not for a job, and `r.required`: the open requirement, which
 * for a finished part is the outstanding quantity of its open order lines and for a board part
 * the sheets open jobs still need (`BOARD_NEEDS`). For an ink it is what open jobs still to
 * print with it usually take (docs/ink.md). `r.uncovered` is what of it no stock is held or on
 * order for: what is still to come off free stock and stock on order for stock.
 */
export const partFigures = (sql: SqlClient.SqlClient) => sql`
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(pl.quantity), 0) AS physical,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0) AS allocated
    FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
  ) s
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order,
           coalesce(sum(greatest(ol.quantity - ol.received_qty, 0))
                      FILTER (WHERE ol.works_order_no IS NULL), 0) AS on_order_stock
    FROM purchase_order_lines ol
    WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
  ) o
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(x.need), 0) AS required,
           coalesce(sum(greatest(x.need - x.covered, 0)), 0) AS uncovered
    FROM (
      SELECT greatest(l.quantity - l.despatched_qty, 0) AS need,
             ${sql.literal(
               coveredFor(
                 "SELECT lw.wo_no FROM works_orders lw WHERE lw.sales_order_line_id = l.id",
               ),
             )} AS covered
      FROM sales_order_lines l
      WHERE p.kind = 'finished' AND l.part_id = p.id AND l.status = 'open'
      UNION ALL
      SELECT b.need, b.covered FROM (${sql.literal(BOARD_NEEDS)}) b WHERE p.kind = 'board'
      UNION ALL
      SELECT i.job_qty * (SELECT count(*) FROM ${sql.literal(INK_JOBS_FROM)}
                          WHERE ${sql.literal(INK_JOB_WHERE)}), 0
      FROM ink_parts i WHERE p.kind = 'other' AND i.part_id = p.id
    ) x
  ) r
`;

export interface PartRangeInput {
  readonly partFrom?: string | undefined;
  readonly partTo?: string | undefined;
  readonly styleNo?: string | undefined;
}

/**
 * Conditions on part `p` for a report's part number range and style, as OrderlineBOX's reports
 * take them: from and to are inclusive and ignore case, and `partTo` also takes every part
 * number that starts with it ("ZZ1" takes "ZZ1-004"). Compared byte by byte, so punctuation
 * sorts the same as on screen. A style keeps finished parts whose spec is in that style.
 */
export const partRangeWhere = (sql: SqlClient.SqlClient, input: PartRangeInput) => {
  const from = input.partFrom?.trim().toUpperCase() ?? "";
  const to = input.partTo?.trim().toUpperCase() ?? "";
  const style = input.styleNo?.trim().toUpperCase() ?? "";
  return [
    ...(from ? [sql`upper(p.part_no) COLLATE "C" >= ${from} COLLATE "C"`] : []),
    ...(to ? [sql`left(upper(p.part_no), ${to.length}) COLLATE "C" <= ${to} COLLATE "C"`] : []),
    ...(style
      ? [
          sql`EXISTS (SELECT 1 FROM spec_versions sv JOIN styles st ON st.id = sv.style_id
                      WHERE sv.id = p.spec_version_id AND upper(st.style_no) = ${style})`,
        ]
      : []),
  ];
};
