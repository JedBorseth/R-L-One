import type { CurrentUser, IsoDate } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { ProductionCalendar } from "./Calendar.ts";

const RouteOp = Schema.Struct({
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
});
const decodeRoute = Schema.decodeUnknownEffect(Schema.Array(RouteOp));
const decodeNotes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ jobNotes: Schema.String, specialRequirements: Schema.String })),
);

export interface NewWorksOrder {
  readonly woNo: number;
  /** Null for a stock job. */
  readonly salesOrderLineId: number | null;
  readonly partId: number;
  readonly quantity: number;
  readonly dueOn: IsoDate;
  /** Default to the spec version's job notes and special requirements. */
  readonly jobNotes?: string | undefined;
  readonly specialRequirements?: string | undefined;
}

/**
 * Creates a works order with the part's spec route: one operation per machine step. The
 * first is planned on the due date (snapped to a working day), each later one on its
 * machine's next working day. Every operation's planned quantity is the job quantity.
 *
 * OrderlineBOX also puts two pseudo operations on every job, ISM (issue material) and BTS
 * (book to stock), on pseudo machines. RL One records those as material issues and job
 * receipts instead (docs/orderline-departures.md, "Routing holds machine steps only").
 *
 * Joins the caller's transaction. Used by sales order entry and stock jobs.
 */
export class JobFactory extends Context.Service<
  JobFactory,
  { readonly create: (input: NewWorksOrder) => Effect.Effect<void, never, CurrentUser> }
>()("rl-one/production/JobFactory") {
  static readonly layer = Layer.effect(
    JobFactory,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calendar = yield* ProductionCalendar;

      const create = Effect.fn("JobFactory.create")(function* (input: NewWorksOrder) {
        const route = yield* sql`
            SELECT r.seq, r.machine_code AS "machineCode",
                   coalesce(r.operation_code, m.operation_code) AS "operationCode",
                   r.setup_minutes AS "setupMinutes", r.run_speed::float8 AS "runSpeed",
                   r.operators
            FROM parts p
            JOIN spec_route_ops r ON r.spec_version_id = p.spec_version_id
            JOIN machines m ON m.code = r.machine_code
            WHERE p.id = ${input.partId}
            ORDER BY r.seq
          `.pipe(Effect.flatMap(decodeRoute));
        const notes = yield* sql`
            SELECT v.job_notes AS "jobNotes", v.special_requirements AS "specialRequirements"
            FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE p.id = ${input.partId}
          `.pipe(Effect.flatMap(decodeNotes));

        yield* sql`
            INSERT INTO works_orders ${sql.insert({
              wo_no: input.woNo,
              sales_order_line_id: input.salesOrderLineId,
              part_id: input.partId,
              quantity: input.quantity,
              due_on: input.dueOn,
              job_notes: input.jobNotes ?? notes[0]?.jobNotes ?? "",
              special_requirements:
                input.specialRequirements ?? notes[0]?.specialRequirements ?? "",
              created_by: yield* actorId,
            })}
          `;

        const rows: Array<Record<string, unknown>> = [];
        let previous: IsoDate | null = null;
        for (const op of route) {
          const plannedOn: IsoDate =
            previous === null
              ? yield* calendar.nextWorkingDay(op.machineCode, input.dueOn)
              : yield* calendar.nextWorkingDay(op.machineCode, previous, { after: true });
          previous = plannedOn;
          rows.push({
            wo_no: input.woNo,
            seq: op.seq,
            machine_code: op.machineCode,
            operation_code: op.operationCode,
            setup_minutes: op.setupMinutes,
            run_speed: op.runSpeed,
            operators: op.operators,
            planned_qty: input.quantity,
            planned_on: plannedOn,
          });
        }
        if (rows.length > 0) {
          yield* sql`INSERT INTO job_operations ${sql.insert(rows as [Record<string, unknown>])}`;
        }
      }, Effect.orDie);

      return JobFactory.of({ create });
    }),
  );
}
