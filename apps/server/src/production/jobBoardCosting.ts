import { SHEETS_REQUIRED } from "./jobBoardSql.ts";
import { BOARD_KINDS } from "./rows.ts";

/**
 * What job `w`'s board costs it, for job `w` joined to its spec version `v` (null for a job with
 * no spec) and its order line `l` (null for a stock or component job): the rule in
 * docs/orderline-departures.md ("Board issued costs the job").
 *
 * The order line's cost price (a component or stock job's own unit cost) takes the job's board
 * at a planned cost a sheet. Finished stock booked from the job goes in at that cost price
 * plus, for each box, its sheets (the board the job needs over its quantity) times what the
 * board issued so far cost a sheet less the planned cost. So a substitute board, or the spec's
 * own board at a pallet cost other than planned, costs the job; sheets issued beyond what it
 * needs do not.
 *
 * The planned cost of a sheet is the spec's stock sheet's register cost, else what the spec's
 * own board issued to the job cost, else what its own board held for the job cost. With none of
 * those, it is not known and stock goes in at the cost price.
 */

/** Part `ip` is a sheet of the spec's own (outer) board: its stock sheet or its mill grade. */
const ownBoard = (ip: string) => `coalesce(
  ${ip}.id = v.stock_board_part_id
  OR ${ip}.material_id = (SELECT jsm.material_id FROM supplier_materials jsm
                          WHERE jsm.id = v.supplier_material_id), false)`;

/** Part `ip` is a laminated job's inner-sleeve board (and not also its outer board). */
const innerBoard = (ip: string) => `coalesce(
  v.inner_sleeve AND NOT ${ownBoard(ip)}
  AND (${ip}.id = v.inner_stock_board_part_id
       OR ${ip}.material_id = (SELECT jsm.material_id FROM supplier_materials jsm
                               WHERE jsm.id = v.inner_supplier_material_id)), false)`;

/** Average cost a sheet over `rows` (quantity `q`, unit cost `c`); null with none. */
const averageCost = `sum(q * c) / nullif(sum(q), 0)`;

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
        coalesce(${SHEETS_REQUIRED}, 0) AS planned_sheets,
        coalesce(jbi.sheets, 0) AS issued_sheets,
        coalesce(jbi.cost, 0) AS issued_cost,
        (SELECT nullif(bp.sheet_cost, 0) FROM parts bp WHERE bp.id = v.stock_board_part_id)
          AS register_cost,
        (SELECT ${averageCost} FROM (
           SELECT i.quantity AS q, i.unit_cost AS c
           FROM material_issues i JOIN parts ip ON ip.id = i.part_id
           WHERE i.wo_no = w.wo_no AND ${ownBoard("ip")}) jo) AS own_issued_cost,
        (SELECT ${averageCost} FROM (
           SELECT hp.quantity AS q, hp.unit_cost AS c
           FROM pallets hp JOIN parts ip ON ip.id = hp.part_id
           WHERE hp.works_order_no = w.wo_no AND hp.quantity > 0 AND ${ownBoard("ip")}) jh)
          AS own_held_cost
      FROM (
        -- Board issued, net of returns; a laminated job's inner-sleeve board is not counted.
        SELECT sum(i.quantity) AS sheets, sum(i.quantity * i.unit_cost) AS cost
        FROM material_issues i JOIN parts ip ON ip.id = i.part_id
        WHERE i.wo_no = w.wo_no AND ip.kind IN ${BOARD_KINDS} AND NOT ${innerBoard("ip")}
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
    'baseUnitCost', jbc.base::float8,
    'adjustmentEach', jbc.adjustment::float8,
    'stockUnitCost', greatest(jbc.base + jbc.adjustment, 0)::float8) END
  FROM (${COSTING_ROW}) jbc)`;
