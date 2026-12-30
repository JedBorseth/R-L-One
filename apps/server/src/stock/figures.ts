import type * as SqlClient from "effect/sql/SqlClient";
import { HELD_QTY, ON_ORDER_QTY, TO_MAKE_QTY, USED_QTY } from "../production/kitRows.ts";
import {
  HAS_SECOND_COMPONENT,
  PIECES_PER_BOX,
  SECOND_COMPONENT_SHEETS,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
} from "../production/pieces.ts";
import {
  BOARD_KINDS,
  DECIDED_STOCK_SHEETS,
  JOB_BOARD_PART,
  RACK_TRIM,
} from "../production/rows.ts";
import { INK_JOB_WHERE, INK_JOBS_FROM } from "./inkSql.ts";
import type { RollNeed } from "./rollDemand.ts";

/** Board part `alias` is the sheet of spec version `v`'s second component. */
const isSecondSheet = (alias: string) => `(${HAS_SECOND_COMPONENT}
    AND ${alias}.deckle_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_DECKLE}
    AND ${alias}.chop_16ths IS NOT DISTINCT FROM ${SECOND_SHEET_CHOP})`;

/** Stock of part `p` held for the jobs `jobs` selects, and on order for them. */
const coveredFor = (jobs: string) => `(
    coalesce((SELECT sum(hp.quantity) FROM pallets hp
              WHERE hp.part_id = p.id AND hp.quantity > 0 AND hp.works_order_no IN (${jobs})), 0)
    + coalesce((SELECT sum(greatest(hl.quantity - hl.received_qty, 0)) FROM purchase_order_lines hl
                WHERE hl.part_id = p.id AND hl.status IN ('open', 'part_received')
                  AND hl.works_order_no IN (${jobs})), 0))`;

/**
 * What each open job still needs of board part `p`, as `need`, and the sheets held or on order
 * for that job, as `covered`. A job on a stock sheet (its spec's, or the one a board decision
 * put it on) needs that sheet for its first component; its spec's second component, if any,
 * needs the board part of the stock sheet's grade at the second component's sheet size (blank
 * times number out). All the board a job was issued counts, a substitute for its first
 * component before its second; a job on rack trim, or whose material issue is marked complete,
 * needs no more.
 */
const BOARD_NEEDS = `
  SELECT CASE
           WHEN c.first AND c.second
             THEN greatest(n.first + n.second - i.first - i.second - i.other, 0)
           WHEN c.first THEN greatest(n.first - i.first - i.other, 0)
           ELSE greatest(n.second - i.second
                         - greatest(i.other - greatest(n.first - i.first, 0), 0), 0)
         END AS need,
         ${coveredFor("w.wo_no")} AS covered
  FROM works_orders w
  JOIN parts fp ON fp.id = w.part_id
  JOIN spec_versions v ON v.id = fp.spec_version_id
  LEFT JOIN parts sbp ON sbp.id = v.stock_board_part_id
  CROSS JOIN LATERAL (
    -- The decision is only looked up for jobs one ever put on this sheet: this runs per part.
    SELECT CASE WHEN v.stock_board_part_id IS NOT NULL THEN v.stock_board_part_id = p.id
                WHEN w.wo_no = ANY (ARRAY(SELECT bd.wo_no FROM board_decisions bd
                                          WHERE bd.stock_part_id = p.id))
                  THEN coalesce(${JOB_BOARD_PART} = p.id, false)
                ELSE false END AS first,
           coalesce(sbp.material_id = p.material_id AND ${isSecondSheet("p")}, false) AS second
  ) c
  CROSS JOIN LATERAL (
    SELECT coalesce(${DECIDED_STOCK_SHEETS},
                    ceil(w.quantity * ${PIECES_PER_BOX}
                         / (v.number_out_deckle * v.number_out_chop))) AS first,
           ${SECOND_COMPONENT_SHEETS} AS second
  ) n
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(mi.quantity) FILTER (WHERE mi.part_id = ${JOB_BOARD_PART}), 0) AS first,
           coalesce(sum(mi.quantity) FILTER (WHERE mi.part_id <> ${JOB_BOARD_PART}
                                               AND ${isSecondSheet("ip")}), 0) AS second,
           coalesce(sum(mi.quantity) FILTER (WHERE mi.part_id <> ${JOB_BOARD_PART}
                                               AND NOT ${isSecondSheet("ip")}), 0) AS other
    FROM material_issues mi JOIN parts ip ON ip.id = mi.part_id
    WHERE mi.wo_no = w.wo_no AND ip.kind IN ${BOARD_KINDS}
  ) i
  WHERE (c.first OR c.second) AND w.status IN ('open', 'in_progress')
    AND w.board_issue_completed_at IS NULL AND NOT ${RACK_TRIM}`;

/**
 * What each open kit job still needs of component `p` (made or bought in): its kits' worth, less
 * what has gone into kits already. Covered by what is held, bought or being made for that kit.
 */
const KIT_NEEDS = `
  SELECT greatest(k.qty_per_kit * w.quantity - ${USED_QTY}::numeric, 0) AS need,
         (${HELD_QTY} + ${ON_ORDER_QTY} + ${TO_MAKE_QTY})::numeric AS covered
  FROM kit_job_components k JOIN works_orders w ON w.wo_no = k.kit_wo_no
  WHERE k.part_id = p.id AND w.status IN ('open', 'in_progress')`;

/**
 * SQL for a part `p`'s stock figures, shared by the stock lists and reports:
 * `s.physical` and `s.allocated` from open pallets (allocated: held for a job, i.e. an
 * order's or a kit's job or board bought for a job; stock made on a stock job is free, as
 * booking it to stock leaves the pallet unallocated), `o.on_order` from open PO lines and
 * `o.on_order_stock` from those not for a job, and `r.required`: the open requirement, which
 * for a finished part is the outstanding quantity of its open order lines and for a board part
 * the sheets open jobs still need (`BOARD_NEEDS`). For an ink it is what open jobs still to
 * print with it usually take (docs/ink.md); for a roll the pounds in `rolls` (`rollNeeds`, read
 * first: which width a job runs off is worked out in the domain). A kit's component, made or
 * bought in, adds what open kit jobs still need of it. `r.uncovered` is what of it no stock is held or on
 * order for: what is still to come off free stock and stock on order for stock.
 */
export const partFigures = (sql: SqlClient.SqlClient, rolls: ReadonlyArray<RollNeed>) => sql`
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
      UNION ALL
      SELECT kn.need, kn.covered FROM (${sql.literal(KIT_NEEDS)}) kn
      WHERE p.kind IN ('finished', 'other')
      UNION ALL
      SELECT rn.lbs, ${sql.literal(coveredFor("rn.wo_no"))}
      FROM jsonb_to_recordset(${JSON.stringify(
        rolls.map((n) => ({ part_id: n.partId, wo_no: n.woNo, lbs: n.lbs })),
      )}::text::jsonb) AS rn(part_id int, wo_no int, lbs numeric)
      WHERE p.kind = 'roll' AND rn.part_id = p.id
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
