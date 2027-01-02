import { FIRST_SHEETS } from "./jobBoardSql.ts";
import { SECOND_COMPONENT_SHEETS } from "./pieces.ts";
import {
  BOARD_KINDS,
  DECIDED_REST_SHEETS,
  DECIDED_STOCK_PART,
  DECIDED_STOCK_SHEETS,
  IS_KIT,
  innerBoard,
  isSecondSheet,
  NAMES_BOARD,
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  ownBoard,
  TWO_SHEETS,
} from "./rows.ts";

/**
 * What job `w`'s board costs it, joined to its spec version `v` and order line `l` (null for a job
 * with none): the rule in docs/departures.md, "Board issued costs the job".
 *
 * The cost price takes the board at a planned cost a sheet. Finished stock goes in at it plus, for
 * each box, its sheets times what the board issued cost a sheet less the planned cost. So a
 * substitute board, or a pallet cost other than planned, costs the job; sheets beyond what it needs
 * do not. A sheet of another size counts as the planned sheets its area makes.
 *
 * The planned cost is the stock sheet's register cost, else what the spec's own board issued to the
 * job cost, else what its own board held for it cost (trim left out). With none, stock goes in at
 * the cost price.
 *
 * A job put on stock sheets is planned on those at what they cost, and on its own board for the
 * rest (`DECIDED_REST_SHEETS`).
 */

/** Not inner sleeves, nor a second component's sheets of another size: the cost price has those. */
const COSTED_BOARD = `ip.kind IN ${BOARD_KINDS} AND NOT ${innerBoard("ip")}
          AND NOT coalesce(${TWO_SHEETS} AND ${isSecondSheet("ip")}, false)`;

/**
 * The average of its free pallets that have a cost, else its register cost, else 0. Offered when
 * stock board is picked and charged when a pallet with no cost is issued, so both say the same.
 */
export const STOCK_SHEET_COST = (alias: string) => `(
  CASE WHEN ${alias}.kind <> 'board' OR ${alias}.is_trim THEN 0
       ELSE coalesce(
         (SELECT sum(cpl.quantity * cpl.unit_cost) / nullif(sum(cpl.quantity), 0) FROM pallets cpl
          WHERE cpl.part_id = ${alias}.id AND cpl.quantity > 0 AND cpl.unit_cost > 0
            AND cpl.works_order_no IS NULL AND cpl.not_as_ordered IS NULL),
         ${alias}.sheet_cost, 0) END)`;

/** Not trim of its grade, which is at $0. */
const PLANNED_BOARD = `${ownBoard("ip")} AND NOT ip.is_trim`;

/** Square sixteenths; null when its size is not known. */
const PART_AREA = (alias: string) =>
  `nullif(${alias}.deckle_16ths * ${alias}.chop_16ths, 0)::numeric`;

/** Square sixteenths: its stock sheet, else its order sheet. */
const ITEM_SHEET_AREA = `coalesce(
  (SELECT ${PART_AREA("sbp")} FROM parts sbp WHERE sbp.id = v.stock_board_part_id),
  nullif(${ORDER_SHEET_WIDTH} * ${ORDER_SHEET_LENGTH}, 0)::numeric)`;

/** By a board decision. */
const CHOSEN = "coalesce(ip.id = jbn.chosen_part_id, false)";

/**
 * A roll, issued in pounds, as the sheets its area makes (so its edge trim counts as more sheets),
 * and a sheet of another size by its area. Null when a weight or size is not known. 36,864,000
 * square sixteenths are 1,000 square feet.
 */
const inItemSheets = (quantity: string) => `(CASE WHEN ip.kind = 'roll'
  THEN ${quantity} / nullif(ip.lb_per_msf, 0) * 36864000 / jbn.item_area
  ELSE ${quantity} * coalesce(${PART_AREA("ip")} / jbn.item_area, 1) END)`;

/** A sheet is one sheet whatever its size. */
const asIssued = (quantity: string) =>
  `(CASE WHEN ip.kind = 'roll' THEN ${inItemSheets(quantity)} ELSE ${quantity} END)`;

const heldCost = (which: string, sheets: string) => `(
  SELECT sum(jh.cost) / nullif(sum(jh.sheets), 0) FROM (
    SELECT ${sheets} AS sheets, hp.quantity * hp.unit_cost AS cost
    FROM pallets hp JOIN parts ip ON ip.id = hp.part_id
    WHERE hp.works_order_no = w.wo_no AND hp.quantity > 0 AND ${which}) jh
  WHERE jh.sheets IS NOT NULL)`;

/**
 * One row; `applies` is false when the spec names no board. `planned_equivalent` and
 * `issued_equivalent` are in item sheets.
 */
const COSTING_ROW = `
  SELECT jbp.*,
    (CASE WHEN jbp.applies AND jbp.issued_equivalent > 0 AND jbp.planned_cost IS NOT NULL
               AND w.quantity > 0
               -- Two boards: compared once some of each is in, as one alone costs what it costs.
               AND (jbp.chosen_part_id IS NULL OR jbp.own_sheets = 0
                    OR (jbp.chosen_issued_cost IS NOT NULL AND jbp.own_issued_cost IS NOT NULL))
          THEN round((jbp.issued_cost / jbp.issued_equivalent * jbp.planned_equivalent
                      - jbp.planned_cost * jbp.planned_sheets) / w.quantity, 4)
          ELSE 0 END) AS adjustment
  FROM (
    SELECT jbs.*,
      jbs.chosen_sheets + jbs.own_sheets AS planned_sheets,
      jbs.chosen_sheets * coalesce(jbs.chosen_area / jbs.item_area, 1) + jbs.own_sheets
        AS planned_equivalent,
      CASE WHEN jbs.chosen_part_id IS NULL THEN jbs.own_cost
           ELSE (jbs.chosen_sheets * jbs.chosen_cost
                 + CASE WHEN jbs.own_sheets > 0 THEN jbs.own_sheets * jbs.own_cost ELSE 0 END)
                / nullif(jbs.chosen_sheets + jbs.own_sheets, 0) END AS planned_cost,
      CASE WHEN jbs.chosen_part_id IS NOT NULL
             THEN CASE WHEN jbs.chosen_cost IS NOT NULL
                            AND (jbs.own_sheets = 0 OR jbs.own_cost IS NOT NULL) THEN 'stock' END
           WHEN jbs.register_cost IS NOT NULL THEN 'register'
           WHEN jbs.own_issued_cost IS NOT NULL THEN 'issued'
           WHEN jbs.own_cost IS NOT NULL THEN 'held' END AS planned_from
    FROM (
      SELECT jbn.*,
        coalesce(jbi.sheets, 0) AS issued_sheets,
        coalesce(jbi.equivalent, 0) AS issued_equivalent,
        coalesce(jbi.cost, 0) AS issued_cost,
        greatest(coalesce(jbi.uncosted, 0), 0) AS uncosted_sheets,
        jbi.own_cost AS own_issued_cost,
        coalesce(jbn.register_cost, jbi.own_cost,
                 ${heldCost(`${COSTED_BOARD} AND ${PLANNED_BOARD} AND NOT ${CHOSEN}`, inItemSheets("hp.quantity"))}) AS own_cost,
        jbi.chosen_cost AS chosen_issued_cost,
        coalesce(jbi.chosen_cost, ${heldCost(CHOSEN, "hp.quantity")},
                 (SELECT nullif(${STOCK_SHEET_COST("cp")}, 0) FROM parts cp
                  WHERE cp.id = jbn.chosen_part_id)) AS chosen_cost
      FROM (
        SELECT
          coalesce(${NAMES_BOARD} AND NOT ${IS_KIT}, false) AS applies,
          coalesce(l.cost_price, w.unit_cost, 0) AS base,
          jbd.part_id AS chosen_part_id,
          coalesce(jbd.sheets, 0) AS chosen_sheets,
          (SELECT ${PART_AREA("cp")} FROM parts cp WHERE cp.id = jbd.part_id) AS chosen_area,
          -- Sheets of the item's own size: all of them, or what the stock sheets chosen leave.
          coalesce(CASE WHEN jbd.part_id IS NULL THEN ${FIRST_SHEETS}
                        ELSE ${DECIDED_REST_SHEETS} END
                   + CASE WHEN ${TWO_SHEETS} THEN 0 ELSE ${SECOND_COMPONENT_SHEETS} END, 0)
            AS own_sheets,
          ${ITEM_SHEET_AREA} AS item_area,
          (SELECT nullif(bp.sheet_cost, 0) FROM parts bp WHERE bp.id = v.stock_board_part_id)
            AS register_cost
        FROM (SELECT ${DECIDED_STOCK_PART} AS part_id, ${DECIDED_STOCK_SHEETS} AS sheets) jbd
      ) jbn
      CROSS JOIN LATERAL (
        -- Board issued, net of returns.
        SELECT sum(ji.sheets) AS sheets, sum(ji.equivalent) AS equivalent, sum(ji.cost) AS cost,
               sum(ji.sheets) FILTER (WHERE ji.uncosted) AS uncosted,
               sum(ji.cost) FILTER (WHERE ji.own)
                 / nullif(sum(ji.equivalent) FILTER (WHERE ji.own), 0) AS own_cost,
               sum(ji.cost) FILTER (WHERE ji.chosen)
                 / nullif(sum(ji.sheets) FILTER (WHERE ji.chosen), 0) AS chosen_cost
        FROM (
          SELECT ${asIssued("i.quantity")} AS sheets, ${inItemSheets("i.quantity")} AS equivalent,
                 i.quantity * i.unit_cost AS cost,
                 ${PLANNED_BOARD} AND NOT ${CHOSEN} AS own, ${CHOSEN} AS chosen,
                 i.unit_cost = 0 AND NOT ip.is_trim AS uncosted
          FROM material_issues i JOIN parts ip ON ip.id = i.part_id
          WHERE i.wo_no = w.wo_no AND ${COSTED_BOARD}) ji
        WHERE ji.sheets IS NOT NULL
      ) jbi
    ) jbs
  ) jbp`;

/** The cost price adjusted for the board issued, never below zero. */
export const JOB_STOCK_UNIT_COST = `(
  SELECT greatest(jbc.base + jbc.adjustment, 0) FROM (${COSTING_ROW}) jbc)`;

/** Domain `JobBoardCosting`; null when no board applies. */
export const JOB_BOARD_COSTING_JSON = `(
  SELECT CASE WHEN jbc.applies THEN json_build_object(
    'plannedSheets', jbc.planned_sheets::float8,
    'plannedSheetCost', round(jbc.planned_cost, 4)::float8,
    'plannedFrom', jbc.planned_from,
    'issuedSheets', jbc.issued_sheets::float8,
    'issuedCost', round(jbc.issued_cost, 2)::float8,
    'uncostedSheets', jbc.uncosted_sheets::float8,
    'baseUnitCost', jbc.base::float8,
    'adjustmentEach', jbc.adjustment::float8,
    'stockUnitCost', greatest(jbc.base + jbc.adjustment, 0)::float8) END
  FROM (${COSTING_ROW}) jbc)`;
