import type { SpecRouteOpInput } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { outsideProcessOf } from "../production/operationFlags.ts";
import { References } from "../shared/index.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { rowsOf } from "../shared/rows.ts";

const readMachines = rowsOf({
  code: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
});

/** Checks a route and fills each operation's blanks from its machine. */
export class RouteOps extends Context.Service<RouteOps>()("rl-one/estimating/RouteOps", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const references = yield* References;

    const resolve = Effect.fn("RouteOps.resolve")(function* (ops: ReadonlyArray<SpecRouteOpInput>) {
      const seqs = new Set(ops.map((op) => op.seq));
      if (seqs.size !== ops.length) {
        return yield* invalid("Route sequence numbers must be unique");
      }
      const codes = [...new Set(ops.map((op) => op.machineCode))];
      const machines =
        codes.length === 0
          ? []
          : yield* sql`
                SELECT code, operation_code AS "operationCode", setup_minutes AS "setupMinutes",
                       run_speed::float8 AS "runSpeed", operators
                FROM machines WHERE ${sql.in("code", codes)}
              `.pipe(readMachines);
      const byCode = new Map(machines.map((m) => [m.code, m]));
      const inOrder = [...ops].sort((a, b) => a.seq - b.seq);
      return yield* Effect.forEach(
        inOrder,
        Effect.fnUntraced(function* (op) {
          const machine = byCode.get(op.machineCode);
          if (!machine) return yield* notFound("Machine", op.machineCode);
          const operationCode =
            op.operationCode === undefined ? machine.operationCode : op.operationCode;
          yield* references.check("route.operationCode", "operation_code", operationCode);
          // A supplier's operation (WIPm003 outside process) is always outwork.
          const outsideProcessCode = yield* outsideProcessOf(sql, {
            operationCode,
            machineCode: machine.code,
            outsideProcessCode: op.outsideProcessCode,
          });
          yield* references.check(
            "route.outsideProcessCode",
            "outside_process",
            outsideProcessCode,
          );
          return {
            seq: op.seq,
            machine_code: machine.code,
            operation_code: operationCode,
            setup_minutes: op.setupMinutes ?? machine.setupMinutes,
            run_speed: op.runSpeed ?? machine.runSpeed,
            operators: op.operators ?? machine.operators,
            outside_process_code: outsideProcessCode,
          };
        }),
      );
    });

    return { resolve };
  }),
}) {
  static readonly layer = Layer.effect(RouteOps, RouteOps.make);
}
