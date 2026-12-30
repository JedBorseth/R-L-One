import { OUTWORK_COST } from "./outworkSql.ts";
import { LABOUR_COST } from "./rows.ts";

/*
 * What a job was sold for, what it was quoted to cost and what it has cost (docs/departures.md,
 * "Job margin and gross profit by job"), for job `w`, its order line `l` and its order `so`. One
 * set of rules for the job's page and the Gross profit by job report, in Canadian dollars.
 */

/** Material issued to job `w`, net of returns, at the pallets' cost. */
export const MATERIAL_COST = `coalesce((SELECT sum(i.quantity * i.unit_cost)
  FROM material_issues i WHERE i.wo_no = w.wo_no), 0)`;

/** What the line sells: what it shipped once it is complete, and what was ordered until then. */
export const SOLD_QTY = `(CASE WHEN l.status = 'complete' THEN l.despatched_qty
                              ELSE l.quantity END)`;

/**
 * Whether the job has a sale of its own. A kit's component is sold with its kit, whose cost
 * takes the component in as it is assembled, and a make-only line sells nothing.
 */
export const IS_SOLD = `(l.id IS NOT NULL AND w.kit_wo_no IS NULL AND l.order_type <> 'works_only')`;

/** The sold quantity at the line's price, a US dollar order at its own rate. */
export const SALES_VALUE = `(priced_value(${SOLD_QTY}, l.price, l.price_unit_code)
                            * coalesce(so.exchange_rate, 1))`;

/**
 * The line's cost price, the item's cost at the quantity ordered as it was quoted, for the sold
 * quantity. Null when the item was never costed.
 */
export const QUOTED_COST = `(nullif(l.cost_price, 0) * ${SOLD_QTY})`;

/** Material, labour and outwork, as the job's page adds them up. */
const ACTUAL_COST = `(round(${MATERIAL_COST}, 2) + round(${LABOUR_COST}, 2)
                      + round(${OUTWORK_COST}, 2))`;

/** The job's `JobMargin`; null for one with no sale of its own. */
export const JOB_MARGIN_JSON = `(CASE WHEN ${IS_SOLD} THEN json_build_object(
    'soldQty', ${SOLD_QTY}::float8,
    'shipped', l.status = 'complete',
    'sales', round(${SALES_VALUE}, 2)::float8,
    'quotedCost', round(${QUOTED_COST}, 2)::float8,
    'actualCost', nullif(${ACTUAL_COST}, 0)::float8) END)`;
