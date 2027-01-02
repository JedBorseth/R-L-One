import { IN_HOUSE } from "./outworkSql.ts";
import { ON_PLAN } from "./shippedOut.ts";

/** Work still to do on our machines: what the planning board puts on its rows and in Arrears. */
export const STEP_TO_DO = `(o.completed_at IS NULL AND ${IN_HOUSE})`;

/**
 * The last step of job `w` still to do that is planned after it is due: `LATERAL`, no row when none
 * is. At risk, the order and the job all read it, so they agree.
 */
export const LAST_STEP_AFTER_DUE = `(
  SELECT o.planned_on, o.machine_code FROM job_operations o
  WHERE o.wo_no = w.wo_no AND o.planned_on > w.due_on AND ${STEP_TO_DO}
  ORDER BY o.planned_on DESC, o.seq DESC LIMIT 1)`;

/** Domain `LateFinish`; null when job `w` is off the plan or in time. */
export const LATE_FINISH_JSON = `(
  SELECT json_build_object(
    'on', f.planned_on::text, 'machineCode', f.machine_code,
    'machineName', (SELECT nullif(m.description, '') FROM machines m WHERE m.code = f.machine_code))
  FROM ${LAST_STEP_AFTER_DUE} f WHERE ${ON_PLAN})`;
