import { OUTWORK_COST } from "./outworkSql.ts";
import { BOOKED_HOURS, LABOUR_COST } from "./rows.ts";

/*
 * What a job was sold for, what it was quoted to cost and what it has cost (docs/departures.md,
 * "Job margin and gross profit by job"), for job `w`, its order line `l` and its order `so`. One
 * set of rules for the job's page and the Gross profit by job report, in Canadian dollars.
 */

/** Material issued to job `w`, net of returns, at the pallets' cost. */
export const MATERIAL_COST = `coalesce((SELECT sum(i.quantity * i.unit_cost)
  FROM material_issues i WHERE i.wo_no = w.wo_no), 0)`;

/** Charges on what was bought for job `w` (freight, duty, a tariff): `job_landed_costs`. */
export const LANDED_COST = `coalesce((SELECT sum(lc.value)
  FROM job_landed_costs lc WHERE lc.wo_no = w.wo_no), 0)`;

/** What the line sells: what it shipped once it is complete, and what was ordered until then. */
export const SOLD_QTY = `(CASE WHEN l.status = 'complete' THEN l.despatched_qty
                              ELSE l.quantity END)`;

/**
 * Whether the job has a sale of its own. A kit's component is sold with its kit, whose cost
 * takes the component in as it is assembled, and a make-only line sells nothing. A line made by
 * several jobs sells once, on its first (`withSplits`).
 */
export const IS_SOLD = `(l.id IS NOT NULL AND w.kit_wo_no IS NULL AND w.split_from_wo_no IS NULL
                        AND l.order_type <> 'works_only')`;

/**
 * `cost`, an expression for job `w`, summed over job `w` and the jobs split off it: together they
 * make what its line sells. The inner `w` is each of them in turn; `own` holds the outer one's number.
 */
export const withSplits = (cost: string) => `(SELECT sum(${cost})
  FROM (SELECT w.wo_no) AS own (wo_no)
  JOIN works_orders w ON w.wo_no = own.wo_no OR w.split_from_wo_no = own.wo_no)`;

/**
 * The machines with time booked to job `w` or a job split off it and no labour rate: that time
 * costs $0.00, so the job's labour is short by it.
 */
export const NO_RATE_MACHINES = `(SELECT coalesce(json_agg(nr.code ORDER BY nr.code), '[]'::json)
  FROM (SELECT lm.code
        FROM works_orders nw
        JOIN job_operations o ON o.wo_no = nw.wo_no
        JOIN production_bookings b ON b.job_operation_id = o.id
        JOIN machines lm ON lm.code = o.machine_code
        WHERE (nw.wo_no = w.wo_no OR nw.split_from_wo_no = w.wo_no) AND lm.labour_rate = 0
        GROUP BY lm.code HAVING sum(${BOOKED_HOURS}) > 0) nr)`;

/** Job `w` and every job split off it are complete, but for the cancelled ones. */
export const ALL_COMPLETE = `(w.status = 'complete' AND NOT EXISTS (
  SELECT 1 FROM works_orders sj
  WHERE sj.split_from_wo_no = w.wo_no AND sj.status NOT IN ('complete', 'cancelled')))`;

/** When the last of job `w` and the jobs split off it was completed. */
export const ALL_COMPLETED_AT = `greatest(w.completed_at, (
  SELECT max(sj.completed_at) FROM works_orders sj
  WHERE sj.split_from_wo_no = w.wo_no AND sj.status = 'complete'))`;

/** The sold quantity at the line's price, a US dollar order at its own rate. */
export const SALES_VALUE = `(priced_value(${SOLD_QTY}, l.price, l.price_unit_code)
                            * coalesce(so.exchange_rate, 1))`;

/**
 * The line's cost price, the item's cost at the quantity ordered as it was quoted, for the sold
 * quantity. Null when the item was never costed.
 */
export const QUOTED_COST = `(nullif(l.cost_price, 0) * ${SOLD_QTY})`;

/** Material, labour, outwork and landed charges, as the job's page adds them up, of all the line's jobs. */
const ACTUAL_COST = `(round(${withSplits(MATERIAL_COST)}, 2) + round(${withSplits(LABOUR_COST)}, 2)
                      + round(${withSplits(OUTWORK_COST)}, 2)
                      + round(${withSplits(LANDED_COST)}, 2))`;

/** The job's `JobMargin`; null for one with no sale of its own. */
export const JOB_MARGIN_JSON = `(CASE WHEN ${IS_SOLD} THEN json_build_object(
    'soldQty', ${SOLD_QTY}::float8,
    'shipped', l.status = 'complete',
    'finished', ${ALL_COMPLETE},
    'sales', round(${SALES_VALUE}, 2)::float8,
    'quotedCost', round(${QUOTED_COST}, 2)::float8,
    'noRateMachines', ${NO_RATE_MACHINES},
    'actualCost', nullif(${ACTUAL_COST}, 0)::float8) END)`;
