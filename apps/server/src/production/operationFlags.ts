import { ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * What an operation code's flags (WIPm003) do in production:
 *
 * - **Manual time** (`manualTime`): its time is entered by hand, so the shop-floor tablet
 *   does not time it; the office books it on the job's page.
 * - **Outside process** (`outsideProcess`): a supplier does it, so a route step with that
 *   operation is outwork and names the outside process (by default the one with the
 *   operation's code, else the machine's, as RL's `OP1` is all three).
 *
 * - **Multi-op** (`multiOp`): several of its steps can be timed on a machine at once, so jobs
 *   run together are timed together (`TimerService.start`).
 */

/** Operation `<alias>` (a `job_operations` row) has an operation code flagged manual time. */
export const MANUAL_TIME = (alias = "o") => `coalesce((
  SELECT (mt.attributes->>'manualTime')::boolean FROM reference_codes mt
  WHERE mt.kind = 'operation_code' AND mt.code = ${alias}.operation_code), false)`;

/** Operation `<alias>` (a `job_operations` row) has an operation code flagged multi-op. */
export const MULTI_OP = (alias = "o") => `coalesce((
  SELECT (mo.attributes->>'multiOp')::boolean FROM reference_codes mo
  WHERE mo.kind = 'operation_code' AND mo.code = ${alias}.operation_code), false)`;

/**
 * The outside process a step with operation code `operationExpr` on machine `machineExpr`
 * defaults to: null unless the operation code is flagged outside process, then the active
 * outside process with the operation's code, else the machine's.
 */
export const DEFAULT_OUTSIDE_PROCESS = (operationExpr: string, machineExpr: string) => `(
  SELECT xp.code FROM reference_codes oc
  JOIN reference_codes xp ON xp.kind = 'outside_process' AND xp.active
                         AND xp.code IN (oc.code, ${machineExpr})
  WHERE oc.kind = 'operation_code' AND oc.code = ${operationExpr}
    AND coalesce((oc.attributes->>'outsideProcess')::boolean, false)
  ORDER BY xp.code = oc.code DESC LIMIT 1)`;

const FlagRow = Schema.Struct({
  manualTime: Schema.Boolean,
  outsideProcess: Schema.Boolean,
  defaultProcess: Schema.NullOr(Schema.String),
});
const decodeFlags = Schema.decodeUnknownEffect(Schema.Array(FlagRow));

const NO_FLAGS = { manualTime: false, outsideProcess: false, defaultProcess: null } as const;

/** An operation code's flags, and the outside process its steps on `machineCode` default to. */
export const operationFlags = (
  sql: SqlClient.SqlClient,
  operationCode: string | null,
  machineCode: string,
): Effect.Effect<typeof FlagRow.Type> =>
  operationCode === null
    ? Effect.succeed(NO_FLAGS)
    : sql`
        SELECT coalesce((oc.attributes->>'manualTime')::boolean, false) AS "manualTime",
               coalesce((oc.attributes->>'outsideProcess')::boolean, false) AS "outsideProcess",
               (SELECT xp.code FROM reference_codes xp
                WHERE xp.kind = 'outside_process' AND xp.active
                  AND xp.code IN (oc.code, ${machineCode})
                ORDER BY xp.code = oc.code DESC LIMIT 1) AS "defaultProcess"
        FROM reference_codes oc WHERE oc.kind = 'operation_code' AND oc.code = ${operationCode}
      `.pipe(
        Effect.flatMap(decodeFlags),
        Effect.map((rows) => rows[0] ?? NO_FLAGS),
        Effect.orDie,
      );

/**
 * The outside process a step names once its operation's flags are applied: the one given;
 * else, when its operation is done by a supplier, the default one (refused when there is
 * none: a supplier's operation is never run in-house).
 */
export const outsideProcessOf = Effect.fn("operationFlags.outsideProcessOf")(function* (
  sql: SqlClient.SqlClient,
  step: {
    readonly operationCode: string | null;
    readonly machineCode: string;
    readonly outsideProcessCode: string | null | undefined;
  },
) {
  if (typeof step.outsideProcessCode === "string") return step.outsideProcessCode;
  const flags = yield* operationFlags(sql, step.operationCode, step.machineCode);
  if (!flags.outsideProcess) return null;
  if (flags.defaultProcess !== null) return flags.defaultProcess;
  return yield* new ValidationFailed({
    message: `${step.operationCode} operations are done by a supplier: say which outside process does the step`,
  });
});
