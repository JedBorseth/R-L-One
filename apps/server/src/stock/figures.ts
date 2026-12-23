import type * as SqlClient from "effect/sql/SqlClient";
import {
  HAS_SECOND_COMPONENT,
  PIECES_PER_BOX,
  SECOND_COMPONENT_SHEETS,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
} from "../production/pieces.ts";
import { INK_JOB_WHERE, INK_JOBS_FROM } from "./inkSql.ts";

/**
 * SQL for a part `p`'s stock figures, shared by the stock lists and reports:
 * `s.physical` and `s.allocated` from open pallets (allocated: held for a job, i.e. an
 * order's or a kit's job or board bought for a job; stock made on a stock job is free, as
 * booking it to stock leaves the pallet unallocated), `o.on_order` from open PO lines, and
 * `r.required`: the open requirement, which for a finished part is the outstanding quantity of
 * its open order lines and for a board part the sheets open jobs still need (sheets for the
 * job quantity, times the blanks a box takes (two for a two-piece box), at the spec's number
 * out, less sheets of the part already issued to the job). A job on a stock sheet counts
 * against that sheet; its spec's second component, if any, counts against the board part of
 * the stock sheet's grade at the second component's sheet size (blank times number out). For
 * an ink it is what open jobs still to print with it usually take (docs/ink.md).
 */
export const partFigures = (sql: SqlClient.SqlClient) => sql`
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(pl.quantity), 0) AS physical,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0) AS allocated
    FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
  ) s
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order
    FROM purchase_order_lines ol
    WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
  ) o
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN p.kind = 'finished' THEN coalesce((
        SELECT sum(greatest(l.quantity - l.despatched_qty, 0))
        FROM sales_order_lines l WHERE l.part_id = p.id AND l.status = 'open'
      ), 0)
      WHEN p.kind = 'board' THEN coalesce((
        SELECT sum(greatest(
                 (CASE WHEN v.stock_board_part_id = p.id
                       THEN ceil(w.quantity * ${sql.literal(PIECES_PER_BOX)}
                                 / (v.number_out_deckle * v.number_out_chop))
                       ELSE 0 END)
                 + (CASE WHEN c2.on_part THEN ${sql.literal(SECOND_COMPONENT_SHEETS)} ELSE 0 END)
                 - coalesce((SELECT sum(i.quantity) FROM material_issues i
                             WHERE i.wo_no = w.wo_no AND i.part_id = p.id), 0),
                 0))
        FROM works_orders w
        JOIN parts fp ON fp.id = w.part_id
        JOIN spec_versions v ON v.id = fp.spec_version_id
        JOIN parts sbp ON sbp.id = v.stock_board_part_id
        CROSS JOIN LATERAL (
          SELECT ${sql.literal(HAS_SECOND_COMPONENT)}
                 AND sbp.material_id = p.material_id
                 AND p.deckle_16ths = ${sql.literal(SECOND_SHEET_DECKLE)}
                 AND p.chop_16ths = ${sql.literal(SECOND_SHEET_CHOP)} AS on_part
        ) c2
        WHERE (v.stock_board_part_id = p.id OR c2.on_part)
          AND w.status IN ('open', 'in_progress')
      ), 0)
      WHEN p.kind = 'other' THEN coalesce((
        SELECT i.job_qty * (SELECT count(*) FROM ${sql.literal(INK_JOBS_FROM)}
                            WHERE ${sql.literal(INK_JOB_WHERE)})
        FROM ink_parts i WHERE i.part_id = p.id
      ), 0)
      ELSE 0
    END AS required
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
