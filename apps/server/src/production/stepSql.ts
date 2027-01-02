import { dueBack, placeOf } from "./outworkSql.ts";

/**
 * Which step of a job is the current one: the one place the rule is worked out (domain `JobStep`;
 * docs/departures.md, "Current and later steps"). Nothing is stored.
 */

/**
 * Ticked complete, or its planned quantity all booked, scrap included (a step before the last is
 * not ticked for that, but the next can run). Only scrap booked made nothing for the next one.
 */
export const stepDone = (alias: string) => `(${alias}.completed_at IS NOT NULL
  OR (${alias}.planned_qty > 0 AND ${alias}.booked_qty > 0
      AND ${alias}.booked_qty + ${alias}.scrapped_qty >= ${alias}.planned_qty))`;

/** Or a timer is on it, or stopped for now. */
const stepStarted = (alias: string) => `(${alias}.booked_qty > 0 OR ${alias}.scrapped_qty > 0
  OR ${alias}.setup_hours + ${alias}.run_hours + ${alias}.down_hours > 0
  OR EXISTS (SELECT 1 FROM production_timers st WHERE st.job_operation_id = ${alias}.id
             AND (st.stopped_at IS NULL OR (st.held AND st.booking_id IS NULL))))`;

/**
 * `<alias>` is an earlier step of the same piece. A laminated box's sleeve and outer are made side
 * by side, so they wait for each other only at an outer step after the sleeve's last one (the
 * laminator).
 */
const runsBefore = (alias: string) => `(${alias}.wo_no = o.wo_no AND ${alias}.seq < o.seq
  AND (${alias}.piece = o.piece
       OR (o.piece = 'outer' AND NOT EXISTS (
             SELECT 1 FROM job_operations sl
             WHERE sl.wo_no = o.wo_no AND sl.piece = 'inner' AND sl.seq > o.seq))))`;

/**
 * The nearest earlier step not done that has to run before `o` (`prev`). One done outside shows as
 * "outwork", on the day it is due back.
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

/** From 1. */
const placeInRoute = (seq: string) => `(
  SELECT count(*) FROM job_operations sn WHERE sn.wo_no = o.wo_no AND sn.seq <= ${seq})`;

/** Its place in the route, and whether it is the one to run. */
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

/** On the step `NEXT_PLACE` names; for a supplier's, goods went out. False with no step left. */
export const NEXT_STARTED = `coalesce((
  SELECT ${stepStarted("nx")} OR EXISTS (
    SELECT 1 FROM purchase_order_lines sl JOIN outwork_sends os ON os.po_line_id = sl.id
    WHERE sl.job_operation_id = nx.id AND sl.status <> 'cancelled')
  FROM job_operations nx
  WHERE nx.wo_no = w.wo_no AND nx.completed_at IS NULL
  ORDER BY ${stepDone("nx")}, nx.seq LIMIT 1), false)`;

/**
 * The machine of job `w`'s first step not done ("outwork" for a supplier's), else of one fully
 * booked but not ticked. Null once every step is ticked.
 */
export const NEXT_PLACE = `(
  SELECT ${placeOf("nx")} FROM job_operations nx
  WHERE nx.wo_no = w.wo_no AND nx.completed_at IS NULL
  ORDER BY ${stepDone("nx")}, nx.seq LIMIT 1)`;
