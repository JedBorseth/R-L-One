import { FIRST_SHEETS } from "./jobBoardSql.ts";
import { SECOND_COMPONENT_SHEETS } from "./pieces.ts";
import {
  BOARD_KINDS,
  innerBoard,
  isSecondSheet,
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  ownBoard,
  TWO_SHEETS,
} from "./rows.ts";

/**
 * What job `w`'s board costs it, for job `w` joined to its spec version `v` (null for a job with
 * no spec) and its order line `l` (null for a stock or component job): the rule in
 * docs/departures.md ("Board issued costs the job").
 *
 * The order line's cost price (a component or stock job's own unit cost) takes the job's board
 * at a planned cost a sheet. Finished stock booked from the job goes in at that cost price
 * plus, for each box, its sheets (the board the job needs over its quantity) times what the
 * board issued so far cost a sheet less the planned cost. So a substitute board, or the spec's
 * own board at a pallet cost other than planned, costs the job; sheets issued beyond what it
 * needs do not.
 *
 * The planned cost of a sheet is the spec's stock sheet's register cost, else what the spec's
 * own board issued to the job cost, else what its own board held for the job cost (trim of its
 * grade left out). With none of those, it is not known and stock goes in at the cost price.
 */

/**
 * Part `ip` is board the job is costed with: not a laminated job's inner sleeves, nor the second
 * component's sheets when they are another size than the first's. The cost price has those.
 */
const COSTED_BOARD = `ip.kind IN ${BOARD_KINDS} AND NOT ${innerBoard("ip")}
          AND NOT coalesce(${TWO_SHEETS} AND ${isSecondSheet("ip")}, false)`;

/**
 * What a sheet of board part `alias` costs: the average of its free pallets that have a cost, else
 * its register cost, 0 when neither is known. Trim is kept at no cost. Offered when stock board is
 * picked for a job and charged when a pallet with no cost is issued, so both say the same.
 */
export const STOCK_SHEET_COST = (alias: string) => `(
  CASE WHEN ${alias}.kind <> 'board' OR ${alias}.is_trim THEN 0
       ELSE coalesce(
         (SELECT sum(cpl.quantity * cpl.unit_cost) / nullif(sum(cpl.quantity), 0) FROM pallets cpl
          WHERE cpl.part_id = ${alias}.id AND cpl.quantity > 0 AND cpl.unit_cost > 0
            AND cpl.works_order_no IS NULL AND cpl.not_as_ordered IS NULL),
         ${alias}.sheet_cost, 0) END)`;

/** The spec's own board as it was planned to be bought: not trim of its grade, which is at $0. */
const PLANNED_BOARD = `${ownBoard("ip")} AND NOT ip.is_trim`;

/**
 * `quantity` of part `ip` in the job's sheets. A roll is issued in pounds: the sheets its area
 * makes, so its edge trim counts as more sheets. Null when its weight or the sheet is not known.
 * (36,864,000 square sixteenths of an inch are 1,000 square feet.)
 */
const inSheets = (quantity: string) => `(CASE WHEN ip.kind <> 'roll' THEN ${quantity}
  ELSE ${quantity} / nullif(ip.lb_per_msf, 0) * 36864000
       / nullif(${ORDER_SHEET_WIDTH} * ${ORDER_SHEET_LENGTH}, 0) END)`;

/** One row: the job's board costing, with `applies` false when its spec names no board. */
const COSTING_ROW = `
  SELECT jbp.*,
    (CASE WHEN jbp.applies AND jbp.issued_sheets > 0 AND jbp.planned_cost IS NOT NULL
               AND w.quantity > 0
          THEN round((jbp.issued_cost / jbp.issued_sheets - jbp.planned_cost)
                     * jbp.planned_sheets / w.quantity, 4)
          ELSE 0 END) AS adjustment
  FROM (
    SELECT jbs.*,
      coalesce(jbs.register_cost, jbs.own_issued_cost, jbs.own_held_cost) AS planned_cost,
      CASE WHEN jbs.register_cost IS NOT NULL THEN 'register'
           WHEN jbs.own_issued_cost IS NOT NULL THEN 'issued'
           WHEN jbs.own_held_cost IS NOT NULL THEN 'held' END AS planned_from
    FROM (
      SELECT
        coalesce(v.id IS NOT NULL AND NOT v.bought_in
                 AND (v.stock_board_part_id IS NOT NULL OR v.supplier_material_id IS NOT NULL)
                 AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no),
                 false) AS applies,
        coalesce(l.cost_price, w.unit_cost, 0) AS base,
        coalesce(${FIRST_SHEETS}
                 + CASE WHEN ${TWO_SHEETS} THEN 0 ELSE ${SECOND_COMPONENT_SHEETS} END, 0)
          AS planned_sheets,
        coalesce(jbi.sheets, 0) AS issued_sheets,
        coalesce(jbi.cost, 0) AS issued_cost,
        greatest(coalesce(jbi.uncosted, 0), 0) AS uncosted_sheets,
        (SELECT nullif(bp.sheet_cost, 0) FROM parts bp WHERE bp.id = v.stock_board_part_id)
          AS register_cost,
        jbi.own_cost AS own_issued_cost,
        (SELECT sum(jh.cost) / nullif(sum(jh.sheets), 0) FROM (
           SELECT ${inSheets("hp.quantity")} AS sheets, hp.quantity * hp.unit_cost AS cost
           FROM pallets hp JOIN parts ip ON ip.id = hp.part_id
           WHERE hp.works_order_no = w.wo_no AND hp.quantity > 0
             AND ${COSTED_BOARD} AND ${PLANNED_BOARD}) jh
         WHERE jh.sheets IS NOT NULL) AS own_held_cost
      FROM (
        -- Board issued, net of returns.
        SELECT sum(ji.sheets) AS sheets, sum(ji.cost) AS cost,
               sum(ji.sheets) FILTER (WHERE ji.uncosted) AS uncosted,
               sum(ji.cost) FILTER (WHERE ji.planned)
                 / nullif(sum(ji.sheets) FILTER (WHERE ji.planned), 0) AS own_cost
        FROM (
          SELECT ${inSheets("i.quantity")} AS sheets, i.quantity * i.unit_cost AS cost,
                 ${PLANNED_BOARD} AS planned,
                 i.unit_cost = 0 AND NOT ip.is_trim AS uncosted
          FROM material_issues i JOIN parts ip ON ip.id = i.part_id
          WHERE i.wo_no = w.wo_no AND ${COSTED_BOARD}) ji
        WHERE ji.sheets IS NOT NULL
      ) jbi
    ) jbs
  ) jbp`;

/**
 * The unit cost finished stock booked from job `w` goes in at now (with `v` and `l` as above):
 * the cost price adjusted for the board issued, never below zero.
 */
export const JOB_STOCK_UNIT_COST = `(
  SELECT greatest(jbc.base + jbc.adjustment, 0) FROM (${COSTING_ROW}) jbc)`;

/** The job's board costing as JSON (domain `JobBoardCosting`); null when no board applies. */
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
