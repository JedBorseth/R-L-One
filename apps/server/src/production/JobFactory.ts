import type { IsoDate } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionCalendar } from "./Calendar.ts";

/** Operation codes of the two pseudo operations that bracket every route. */
export const ISSUE_MATERIAL = "ISM";
export const BOOK_TO_STOCK = "BTS";

/** The usual seq of BTS; a route that reaches it pushes BTS to max + 10. */
const BTS_SEQ = 90;
const ISM_SEQ = 10;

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
 * Creates a works order with the part's spec route: ISM at seq 10, the route's machine
 * operations, BTS at seq 90. The first machine operation is planned on the due date (snapped
 * to a working day), each later one on its machine's next working day; ISM and BTS stay
 * unplanned. Every operation's planned quantity is the job quantity.
 *
 * Joins the caller's transaction. Used by sales order entry and stock jobs.
 */
export class JobFactory extends Context.Service<
  JobFactory,
  { readonly create: (input: NewWorksOrder) => Effect.Effect<void> }
>()("rl-one/production/JobFactory") {
  static readonly layer = Layer.effect(
    JobFactory,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calendar = yield* ProductionCalendar;

      // OrderlineBOX keeps ISM and BTS as pseudo machines; job operations need a machine.
      const ensurePseudoMachines = sql`
        INSERT INTO machines (code, description, operation_code, operators, run_speed,
                              setup_minutes, hours_per_day)
        VALUES ('ISM', 'Issue material', 'ISM', 0, 0, 0, 0),
               ('BTS', 'Book to stock', 'BTS', 0, 0, 0, 0)
        ON CONFLICT (code) DO NOTHING
      `.pipe(Effect.asVoid);

      const create = Effect.fn("JobFactory.create")(function* (input: NewWorksOrder) {
        yield* ensurePseudoMachines;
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
            })}
          `;

        // Keep ISM first: a route starting at or before seq 10 is shifted up.
        const minSeq = route[0]?.seq ?? ISM_SEQ + 10;
        const offset = minSeq <= ISM_SEQ ? ISM_SEQ + 10 - minSeq : 0;
        const maxSeq = (route[route.length - 1]?.seq ?? 0) + offset;
        const btsSeq = maxSeq >= BTS_SEQ ? maxSeq + 10 : BTS_SEQ;

        const rows: Array<Record<string, unknown>> = [pseudoOp(input, ISM_SEQ, ISSUE_MATERIAL)];
        let previous: IsoDate | null = null;
        for (const op of route) {
          const plannedOn: IsoDate =
            previous === null
              ? yield* calendar.nextWorkingDay(op.machineCode, input.dueOn)
              : yield* calendar.nextWorkingDay(op.machineCode, previous, { after: true });
          previous = plannedOn;
          rows.push({
            wo_no: input.woNo,
            seq: op.seq + offset,
            machine_code: op.machineCode,
            operation_code: op.operationCode,
            setup_minutes: op.setupMinutes,
            run_speed: op.runSpeed,
            operators: op.operators,
            planned_qty: input.quantity,
            planned_on: plannedOn,
          });
        }
        rows.push(pseudoOp(input, btsSeq, BOOK_TO_STOCK));
        // Same keys in every row, as the multi-row insert requires.
        yield* sql`INSERT INTO job_operations ${sql.insert(rows as [Record<string, unknown>])}`;
      }, Effect.orDie);

      return JobFactory.of({ create });
    }),
  );
}

const pseudoOp = (input: NewWorksOrder, seq: number, code: string) => ({
  wo_no: input.woNo,
  seq,
  machine_code: code,
  operation_code: code,
  setup_minutes: 0,
  run_speed: 0,
  operators: 0,
  planned_qty: input.quantity,
  planned_on: null,
});
