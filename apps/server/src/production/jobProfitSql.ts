import { OUTWORK_COST } from "./outworkSql.ts";
import { BOOKED_HOURS, LABOUR_COST } from "./rows.ts";

/*
 * What a job was sold for, what it was quoted to cost and what it has cost (docs/departures.md,
 * "Job margin and gross profit by job"), for job `w`, its order line `l` and its order `so`. One
 * set of rules for the job's page and the Gross profit by job report, in Canadian dollars.
 */

/** Net of returns, at the pallets' cost. */
export const MATERIAL_COST = `coalesce((SELECT sum(i.quantity * i.unit_cost)
  FROM material_issues i WHERE i.wo_no = w.wo_no), 0)`;

/** Freight, duty, a tariff. */
export const LANDED_COST = `coalesce((SELECT sum(lc.value)
  FROM job_landed_costs lc WHERE lc.wo_no = w.wo_no), 0)`;

/** What the line shipped once it is complete; until then, what was ordered. */
export const SOLD_QTY = `(CASE WHEN l.status = 'complete' THEN l.despatched_qty
                              ELSE l.quantity END)`;

/**
 * A kit's component is sold with its kit, a make-only line sells nothing, and a line made by
 * several jobs sells once, on its first (`withSplits`).
 */
export const IS_SOLD = `(l.id IS NOT NULL AND w.kit_wo_no IS NULL AND w.split_from_wo_no IS NULL
                        AND l.order_type <> 'works_only')`;

/**
 * `cost` summed over job `w` and the jobs split off it, which together make what its line sells.
 * The inner `w` is each in turn; `own` holds the outer one's number.
 */
export const withSplits = (cost: string) => `(SELECT sum(${cost})
  FROM (SELECT w.wo_no) AS own (wo_no)
  JOIN works_orders w ON w.wo_no = own.wo_no OR w.split_from_wo_no = own.wo_no)`;

/**
 * With time booked to the job or one split off it: that time costs $0.00, so its labour is short.
 */
export const NO_RATE_MACHINES = `(SELECT coalesce(json_agg(nr.code ORDER BY nr.code), '[]'::json)
  FROM (SELECT lm.code
        FROM works_orders nw
        JOIN job_operations o ON o.wo_no = nw.wo_no
        JOIN production_bookings b ON b.job_operation_id = o.id
        JOIN machines lm ON lm.code = o.machine_code
        WHERE (nw.wo_no = w.wo_no OR nw.split_from_wo_no = w.wo_no) AND lm.labour_rate = 0
        GROUP BY lm.code HAVING sum(${BOOKED_HOURS}) > 0) nr)`;

/** But for the cancelled ones. */
export const ALL_COMPLETE = `(w.status = 'complete' AND NOT EXISTS (
  SELECT 1 FROM works_orders sj
  WHERE sj.split_from_wo_no = w.wo_no AND sj.status NOT IN ('complete', 'cancelled')))`;

/** The last of job `w` and those split off it. */
export const ALL_COMPLETED_AT = `greatest(w.completed_at, (
  SELECT max(sj.completed_at) FROM works_orders sj
  WHERE sj.split_from_wo_no = w.wo_no AND sj.status = 'complete'))`;

/** A US dollar order at its own rate. */
export const SALES_VALUE = `(priced_value(${SOLD_QTY}, l.price, l.price_unit_code)
                            * coalesce(so.exchange_rate, 1))`;

/**
 * The item's cost as quoted at the quantity ordered, for the sold quantity. Null when it was never
 * costed.
 */
export const QUOTED_COST = `(nullif(l.cost_price, 0) * ${SOLD_QTY})`;

/** Of all the line's jobs, as the job's page adds them up. */
const ACTUAL_COST = `(round(${withSplits(MATERIAL_COST)}, 2) + round(${withSplits(LABOUR_COST)}, 2)
                      + round(${withSplits(OUTWORK_COST)}, 2)
                      + round(${withSplits(LANDED_COST)}, 2))`;

/** Null for a job with no sale of its own. */
export const JOB_MARGIN_JSON = `(CASE WHEN ${IS_SOLD} THEN json_build_object(
    'soldQty', ${SOLD_QTY}::float8,
    'shipped', l.status = 'complete',
    'finished', ${ALL_COMPLETE},
    'sales', round(${SALES_VALUE}, 2)::float8,
    'quotedCost', round(${QUOTED_COST}, 2)::float8,
    'noRateMachines', ${NO_RATE_MACHINES},
    'actualCost', nullif(${ACTUAL_COST}, 0)::float8) END)`;
