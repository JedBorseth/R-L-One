import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { invalid } from "../shared/refusals.ts";
import { rowsAs } from "../shared/rows.ts";

/**
 * What an operation code's flags (WIPm003) do in production:
 *
 * - `manualTime`: entered by hand, so the floor tablet does not time it.
 * - `outsideProcess`: a supplier does it, so a step with it is outwork.
 * - `multiOp`: several of its steps can be timed on a machine at once (`TimerService.start`).
 */

const flagged = (flag: "manualTime" | "multiOp", alias: string) => `coalesce((
  SELECT (fc.attributes->>'${flag}')::boolean FROM reference_codes fc
  WHERE fc.kind = 'operation_code' AND fc.code = ${alias}.operation_code), false)`;

export const MANUAL_TIME = (alias = "o") => flagged("manualTime", alias);

export const MULTI_OP = (alias = "o") => flagged("multiOp", alias);

/**
 * Null unless the operation code is flagged outside process; then the active outside process with
 * the operation's code, else the machine's (RL's `OP1` is all three).
 */
export const DEFAULT_OUTSIDE_PROCESS = (operationExpr: string, machineExpr: string) => `(
  SELECT xp.code FROM reference_codes oc
  JOIN reference_codes xp ON xp.kind = 'outside_process' AND xp.active
                         AND xp.code IN (oc.code, ${machineExpr})
  WHERE oc.kind = 'operation_code' AND oc.code = ${operationExpr}
    AND coalesce((oc.attributes->>'outsideProcess')::boolean, false)
  ORDER BY xp.code = oc.code DESC LIMIT 1)`;

const Flags = Schema.Struct({
  outsideProcess: Schema.Boolean,
  defaultProcess: Schema.NullOr(Schema.String),
});
const readFlags = rowsAs(Flags);

const NO_FLAGS: typeof Flags.Type = { outsideProcess: false, defaultProcess: null };

export const operationFlags = (
  sql: SqlClient.SqlClient,
  operationCode: string | null,
  machineCode: string,
) =>
  operationCode === null
    ? Effect.succeed(NO_FLAGS)
    : sql`
        SELECT coalesce((op.attributes->>'outsideProcess')::boolean, false) AS "outsideProcess",
               ${sql.literal(DEFAULT_OUTSIDE_PROCESS("op.code", "on_machine.code"))}
                 AS "defaultProcess"
        FROM reference_codes op, (SELECT ${machineCode}::text AS code) on_machine
        WHERE op.kind = 'operation_code' AND op.code = ${operationCode}
      `.pipe(
        readFlags,
        Effect.map((rows) => rows[0] ?? NO_FLAGS),
      );

/**
 * The one given; else, when a supplier does the operation, the default one. Refused when there is
 * none: a supplier's operation is never run in-house.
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
  return yield* invalid(
    `${step.operationCode} operations are done by a supplier: say which outside process does the step`,
  );
});
