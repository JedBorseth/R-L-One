import type { StockPartKind } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { BOARD_NEEDS, coveredFor, JOB_STOCK_PARTS } from "../production/boardPromises.ts";
import { HELD_QTY, ON_ORDER_QTY, TO_MAKE_QTY, USED_QTY } from "../production/kitRows.ts";
import { type MillBoardNeed, millBoardNeeds } from "../production/millBoardNeeds.ts";
import { atOnce } from "../shared/atOnce.ts";
import { given } from "../shared/sqlParts.ts";
import { INK_JOB_WHERE, INK_JOBS_FROM } from "./inkSql.ts";
import { type RollNeed, rollNeeds } from "./rollDemand.ts";

/** Part `p`'s description, or its item version `v`'s when it has none of its own. */
export const PART_DESCRIPTION = `coalesce(nullif(p.description, ''), v.description, '')`;

/** Columns naming part `p`, its customer and its unit; `v` is its item's version. */
export const PART_COLUMNS = `p.id AS "partId", p.part_no AS "partNo", p.kind,
  ${PART_DESCRIPTION} AS description, p.customer_code AS "customerCode",
  (SELECT cn.name FROM customers cn WHERE cn.code = p.customer_code) AS "customerName",
  p.unit_code AS "unitCode"`;

/** Columns adding up a group of pallets `pl`: held, held for jobs, and free. */
export const PALLET_TOTALS = `count(*)::int AS pallets, sum(pl.quantity)::float8 AS physical,
  coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0)::float8 AS allocated,
  coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL), 0)::float8 AS free`;

/** What is on open PO lines for part `p`, as `o`: `on_order`, and `on_order_stock` for no job. */
export const ON_ORDER = `
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order,
           coalesce(sum(greatest(ol.quantity - ol.received_qty, 0))
                      FILTER (WHERE ol.works_order_no IS NULL), 0) AS on_order_stock
    FROM purchase_order_lines ol
    WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
  ) o`;

/** What each open kit job still needs of component `p`: its kits' worth, less what has gone in. */
const KIT_NEEDS = `
  SELECT greatest(k.qty_per_kit * w.quantity - ${USED_QTY}::numeric, 0) AS need,
         (${HELD_QTY} + ${ON_ORDER_QTY} + ${TO_MAKE_QTY})::numeric AS covered
  FROM kit_job_components k JOIN works_orders w ON w.wo_no = k.kit_wo_no
  WHERE k.part_id = p.id AND w.status IN ('open', 'in_progress')`;

/**
 * Part `p`'s stock figures, shared by the stock lists and reports.
 *
 * - `s`, open pallets: `physical`, `allocated` (held for a job), `free`, and `set_aside`, which
 *   came in other than ordered and is neither until somebody accepts it.
 * - `o`, open PO lines: `on_order`, and `on_order_stock` for those not for a job.
 * - `r.required`: a finished part's open order lines; the sheets open jobs still need of a board
 *   part, cut from stock (`BOARD_NEEDS`) or bought for them (`mill`); the pounds in `rolls`; an
 *   ink's usual take; and what open kit jobs need. Of it, `uncovered` has no stock held or on order
 *   for it, and `to_buy` is the same of board bought for its job.
 * - `av.available`, the one figure every screen shows: free and on order for stock, less both.
 *   Below 0, jobs are short. `av.for_stock` leaves `to_buy` out: what a minimum is checked against.
 */
export const partFigures = (
  sql: SqlClient.SqlClient,
  rolls: ReadonlyArray<RollNeed>,
  mill: ReadonlyArray<MillBoardNeed>,
) => sql`
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(pl.quantity), 0) AS physical,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL
                                               AND pl.not_as_ordered IS NULL), 0) AS allocated,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL
                                               AND pl.not_as_ordered IS NULL), 0) AS free,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.not_as_ordered IS NOT NULL), 0) AS set_aside
    FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
  ) s
  ${sql.literal(ON_ORDER)}
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(x.need), 0) AS required,
           coalesce(sum(greatest(x.need - x.covered, 0)) FILTER (WHERE NOT x.for_job), 0)
             AS uncovered,
           coalesce(sum(greatest(x.need - x.covered, 0)) FILTER (WHERE x.for_job), 0) AS to_buy
    FROM (
      SELECT greatest(l.quantity - l.despatched_qty, 0) AS need,
             ${sql.literal(
               coveredFor(
                 "SELECT lw.wo_no FROM works_orders lw WHERE lw.sales_order_line_id = l.id",
               ),
             )} AS covered, false AS for_job
      FROM sales_order_lines l
      WHERE p.kind = 'finished' AND l.part_id = p.id AND l.status = 'open'
      UNION ALL
      SELECT b.need, b.covered, false FROM (${sql.literal(BOARD_NEEDS)}) b WHERE p.kind = 'board'
      UNION ALL
      -- Board bought for its job. A stock sheet of the same size is left out: that board comes off
      -- no stock, and Board to order lists the job. Looked up by grade and size, so a long list of
      -- parts doesn't read every job's need for each.
      SELECT mn.sheets, ${sql.literal(coveredFor("mn.wo_no"))}, true
      FROM jsonb_to_recordset(${millBySize(mill)}::text::jsonb
             -> (p.material_id || '/' || p.deckle_16ths || '/' || p.chop_16ths))
        AS mn(wo_no int, sheets numeric)
      WHERE p.kind = 'board' AND NOT p.is_trim AND NOT p.is_stock_board
      UNION ALL
      SELECT i.job_qty * (SELECT count(*) FROM ${sql.literal(INK_JOBS_FROM)}
                          WHERE ${sql.literal(INK_JOB_WHERE)}), 0, false
      FROM ink_parts i WHERE p.kind = 'other' AND i.part_id = p.id
      UNION ALL
      SELECT kn.need, kn.covered, false FROM (${sql.literal(KIT_NEEDS)}) kn
      WHERE p.kind IN ('finished', 'other')
      UNION ALL
      SELECT rn.lbs, ${sql.literal(coveredFor("rn.wo_no"))}, false
      FROM jsonb_to_recordset(${JSON.stringify(
        rolls.map((n) => ({ part_id: n.partId, wo_no: n.woNo, lbs: n.lbs })),
      )}::text::jsonb) AS rn(part_id int, wo_no int, lbs numeric)
      WHERE p.kind = 'roll' AND rn.part_id = p.id
    ) x
  ) r
  CROSS JOIN LATERAL (
    SELECT s.free + o.on_order_stock - r.uncovered AS for_stock,
           s.free + o.on_order_stock - r.uncovered - r.to_buy AS available
  ) av
`;

/**
 * `partFigures` with what it needs read first: for one `kind` of part, only what that kind takes.
 */
export const readPartFigures = Effect.fn("readPartFigures")(function* (
  sql: SqlClient.SqlClient,
  kind?: StockPartKind,
) {
  const [rolls, mill] = yield* atOnce([
    kind === undefined || kind === "roll" ? rollNeeds(sql) : Effect.succeed([]),
    kind === undefined || kind === "board" ? millBoardNeeds(sql) : Effect.succeed([]),
  ]);
  return partFigures(sql, rolls, mill);
});

/** `mill` as JSON, by grade and sheet as `partFigures` looks it up. */
const millBySize = (mill: ReadonlyArray<MillBoardNeed>) => {
  const sizes: Record<string, Array<{ readonly wo_no: number; readonly sheets: number }>> = {};
  for (const n of mill) {
    const key = `${n.materialId}/${n.width}/${n.length}`;
    sizes[key] = [...(sizes[key] ?? []), { wo_no: n.woNo, sheets: n.sheets }];
  }
  return JSON.stringify(sizes);
};

/** `av.for_stock` of `partFigures` for board part `p` by itself, for a count of sizes. */
const BOARD_AVAILABLE = `(
  coalesce((SELECT sum(pl.quantity) FROM pallets pl
            WHERE pl.part_id = p.id AND pl.quantity > 0 AND pl.works_order_no IS NULL
              AND pl.not_as_ordered IS NULL), 0)
  + coalesce((SELECT sum(greatest(ol.quantity - ol.received_qty, 0))
              FROM purchase_order_lines ol
              WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
                AND ol.works_order_no IS NULL), 0)
  - coalesce((SELECT sum(greatest(b.need - b.covered, 0)) FROM (${BOARD_NEEDS}) b), 0))`;

/**
 * Whether Board inventory lists board part `p` of `available` sheets for stock: an active stock
 * sheet size, and any size open jobs are short of, so a job's board is always on a list to buy.
 */
export const stockSheetListed = (available: string) => `(NOT p.is_trim
  AND ((p.is_stock_board AND p.active) OR (p.id IN ${JOB_STOCK_PARTS} AND ${available} < 0)))`;

/**
 * How many stock sheet sizes are due a re-order, as Board inventory works it out
 * (`stockBoardLevel`).
 */
export const STOCK_BOARD_TO_REORDER_COUNT = `(
  SELECT count(*)::int
  FROM parts p CROSS JOIN LATERAL (SELECT ${BOARD_AVAILABLE} AS available) av
  WHERE p.kind = 'board' AND p.deckle_16ths > 0 AND p.chop_16ths > 0
    AND ${stockSheetListed("av.available")}
    AND (av.available < 0 OR (p.min_stock > 0 AND av.available < p.min_stock)
         OR (p.reorder_level > 0 AND av.available <= p.reorder_level)))`;

export interface PartRangeInput {
  readonly partFrom?: string | undefined;
  readonly partTo?: string | undefined;
  readonly styleNo?: string | undefined;
}

/**
 * An inclusive range on text `column`, case ignored; `to` also takes every code starting with it
 * ("ZZ1" takes "ZZ1-004"). Compared byte by byte, as the screen sorts.
 */
export const rangeWhere = (
  sql: SqlClient.SqlClient,
  column: string,
  from: string | undefined,
  to: string | undefined,
) => {
  const first = from?.trim().toUpperCase();
  const last = to?.trim().toUpperCase();
  const code = sql.literal(`upper(${column})`);
  return given(
    first && sql`${code} COLLATE "C" >= ${first} COLLATE "C"`,
    last && sql`left(${code}, ${last.length}) COLLATE "C" <= ${last} COLLATE "C"`,
  );
};

export const partRangeWhere = (sql: SqlClient.SqlClient, input: PartRangeInput) => {
  const style = input.styleNo?.trim().toUpperCase();
  return [
    ...rangeWhere(sql, "p.part_no", input.partFrom, input.partTo),
    ...given(
      style &&
        sql`EXISTS (SELECT 1 FROM spec_versions sv JOIN styles st ON st.id = sv.style_id
                      WHERE sv.id = p.spec_version_id AND upper(st.style_no) = ${style})`,
    ),
  ];
};
