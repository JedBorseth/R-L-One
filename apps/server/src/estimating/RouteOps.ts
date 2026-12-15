import { NotFound, type UnknownReference, ValidationFailed } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { outsideProcessOf } from "../production/operationFlags.ts";
import { References } from "../shared/index.ts";
import { decodeRows } from "./sqlSupport.ts";

/** A route operation as given by a caller: everything but seq and machine is optional. */
export interface RouteOpInput {
  readonly seq: number;
  readonly machineCode: string;
  readonly operationCode?: string | null;
  readonly setupMinutes?: number;
  readonly runSpeed?: number;
  readonly operators?: number;
  readonly outsideProcessCode?: string | null;
}

/** A route operation ready to insert, with the machine's standards filled in. */
export interface RouteOp {
  readonly seq: number;
  readonly machine_code: string;
  readonly operation_code: string | null;
  readonly setup_minutes: number;
  readonly run_speed: number;
  readonly operators: number;
  readonly outside_process_code: string | null;
}

const MachineDefaults = Schema.Struct({
  code: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
});

/**
 * Checks a process route (style standard route or spec route) and fills each operation's
 * blanks from its machine when a machine is picked on a route row.
 */
export class RouteOps extends Context.Service<
  RouteOps,
  {
    readonly resolve: (
      ops: ReadonlyArray<RouteOpInput>,
    ) => Effect.Effect<ReadonlyArray<RouteOp>, NotFound | UnknownReference | ValidationFailed>;
  }
>()("rl-one/estimating/RouteOps") {
  static readonly layer = Layer.effect(
    RouteOps,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const decodeMachines = decodeRows(MachineDefaults);

      const resolve = Effect.fn("RouteOps.resolve")(function* (ops: ReadonlyArray<RouteOpInput>) {
        const seqs = new Set(ops.map((op) => op.seq));
        if (seqs.size !== ops.length) {
          return yield* new ValidationFailed({ message: "Route sequence numbers must be unique" });
        }
        const codes = [...new Set(ops.map((op) => op.machineCode))];
        const machines =
          codes.length === 0
            ? []
            : yield* decodeMachines(sql`
                SELECT code, operation_code AS "operationCode", setup_minutes AS "setupMinutes",
                       run_speed::float8 AS "runSpeed", operators
                FROM machines WHERE ${sql.in("code", codes)}
              `);
        const byCode = new Map(machines.map((m) => [m.code, m]));
        const resolved: Array<RouteOp> = [];
        for (const op of [...ops].sort((a, b) => a.seq - b.seq)) {
          const machine = byCode.get(op.machineCode);
          if (!machine) return yield* new NotFound({ entity: "Machine", key: op.machineCode });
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
          resolved.push({
            seq: op.seq,
            machine_code: machine.code,
            operation_code: operationCode,
            setup_minutes: op.setupMinutes ?? machine.setupMinutes,
            run_speed: op.runSpeed ?? machine.runSpeed,
            operators: op.operators ?? machine.operators,
            outside_process_code: outsideProcessCode,
          });
        }
        return resolved;
      });

      return RouteOps.of({ resolve });
    }),
  );
}
