import { dueBack, placeOf } from "./outworkSql.ts";

/**
 * Which step of a job is the current one, as SQL: the one place the rule is worked out (domain
 * `JobStep`; docs/departures.md, "Current and later steps"). Nothing is stored, so
 * booking, completing, reopening, adding or removing a step shows at once everywhere.
 */

/**
 * Operation `<alias>` has nothing left to do: ticked complete, or its planned quantity all
 * booked, scrap included as in the quantity left (a step before the last is not ticked for that,
 * but the next one can run). A step with only scrap booked made nothing for the next one.
 */
export const stepDone = (alias: string) => `(${alias}.completed_at IS NOT NULL
  OR (${alias}.planned_qty > 0 AND ${alias}.booked_qty > 0
      AND ${alias}.booked_qty + ${alias}.scrapped_qty >= ${alias}.planned_qty))`;

/** Work was booked on operation `<alias>`, or a timer is on it or stopped for now. */
const stepStarted = (alias: string) => `(${alias}.booked_qty > 0 OR ${alias}.scrapped_qty > 0
  OR ${alias}.setup_hours + ${alias}.run_hours + ${alias}.down_hours > 0
  OR EXISTS (SELECT 1 FROM production_timers st WHERE st.job_operation_id = ${alias}.id
             AND (st.stopped_at IS NULL OR (st.held AND st.booking_id IS NULL))))`;

/**
 * Operation `o` cannot run before its job's operation `<alias>`: an earlier step of the same
 * piece. A laminated box's sleeve and outer are made side by side, so they do not wait for each
 * other until the sleeve is needed: at an outer step after the sleeve's last one (the laminator).
 */
const runsBefore = (alias: string) => `(${alias}.wo_no = o.wo_no AND ${alias}.seq < o.seq
  AND (${alias}.piece = o.piece
       OR (o.piece = 'outer' AND NOT EXISTS (
             SELECT 1 FROM job_operations sl
             WHERE sl.wo_no = o.wo_no AND sl.piece = 'inner' AND sl.seq > o.seq))))`;

/**
 * Joins an operation `o` to the step it waits for (`prev`): the nearest earlier one not done
 * that has to run before it. A step done outside shows as "outwork", on the day it is due back.
 */
export const PREVIOUS_OPERATION_JOIN = `
  LEFT JOIN LATERAL (
    SELECT po.seq, ${placeOf("po")} AS machine_code,
           CASE WHEN po.outside_process_code IS NULL THEN po.planned_on
                ELSE ${dueBack("po")} END AS planned_on
    FROM job_operations po
    WHERE ${runsBefore("po")} AND NOT ${stepDone("po")}
    ORDER BY po.seq DESC LIMIT 1
  ) prev ON true`;

/** Place of the step with sequence `seq` in job `o`'s route, from 1. */
const placeInRoute = (seq: string) => `(
  SELECT count(*) FROM job_operations sn WHERE sn.wo_no = o.wo_no AND sn.seq <= ${seq})`;

/** Operation `o` as a `JobStep`: its place in the route and whether it is the one to run. */
export const JOB_STEP_JSON = `(
  SELECT json_build_object(
    'no', ${placeInRoute("o.seq")},
    'of', (SELECT count(*) FROM job_operations sa WHERE sa.wo_no = o.wo_no),
    'state', CASE WHEN ${stepDone("o")} THEN 'done'
                  WHEN prev.seq IS NULL THEN 'current'
                  WHEN ${stepStarted("o")} THEN 'started'
                  ELSE 'later' END,
    'waitsFor', CASE WHEN prev.seq IS NOT NULL AND NOT ${stepDone("o")} THEN
      json_build_object('no', ${placeInRoute("prev.seq")}, 'machineCode', prev.machine_code) END)
  FROM (SELECT 1) one ${PREVIOUS_OPERATION_JOIN})`;

/**
 * The step `NEXT_PLACE` names, as a condition on it: work has begun on it, or for a supplier's,
 * goods went out. False with no step left.
 */
export const NEXT_STARTED = `coalesce((
  SELECT ${stepStarted("nx")} OR EXISTS (
    SELECT 1 FROM purchase_order_lines sl JOIN outwork_sends os ON os.po_line_id = sl.id
    WHERE sl.job_operation_id = nx.id AND sl.status <> 'cancelled')
  FROM job_operations nx
  WHERE nx.wo_no = w.wo_no AND nx.completed_at IS NULL
  ORDER BY ${stepDone("nx")}, nx.seq LIMIT 1), false)`;

/**
 * Where job `w` is now: the machine of its first step not done ("outwork" for a supplier's), or
 * of one fully booked but not ticked when there is no other. Null once every step is ticked.
 */
export const NEXT_PLACE = `(
  SELECT ${placeOf("nx")} FROM job_operations nx
  WHERE nx.wo_no = w.wo_no AND nx.completed_at IS NULL
  ORDER BY ${stepDone("nx")}, nx.seq LIMIT 1)`;
