import { type CurrentUser, type IsoDate, SpecRoutePiece } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DEFAULT_OUTSIDE_PROCESS } from "./operationFlags.ts";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { isMaterialLine, OUTWORK_PO_NOS } from "./outworkSql.ts";

const RouteOp = Schema.Struct({
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
  outsideProcessCode: Schema.NullOr(Schema.String),
  piece: SpecRoutePiece,
});
const decodeRoute = Schema.decodeUnknownEffect(Schema.Array(RouteOp));
const decodeNotes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ jobNotes: Schema.String, specialRequirements: Schema.String })),
);

const JobProgressRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  dueOn: Schema.String,
  bookings: Schema.Int,
  receipts: Schema.Int,
  issues: Schema.Int,
  boardPoNos: Schema.Array(Schema.Int),
  outworkPoNos: Schema.Array(Schema.Int),
});
const decodeProgress = Schema.decodeUnknownEffect(Schema.Array(JobProgressRow));

/** How far a sales order line's job has got, for deciding whether it can follow the line. */
export interface JobProgress {
  readonly woNo: number;
  readonly status: string;
  readonly quantity: number;
  readonly dueOn: IsoDate;
  readonly bookings: number;
  readonly receipts: number;
  readonly issues: number;
  /** Open purchase orders raised against the job (its board). */
  readonly boardPoNos: ReadonlyArray<number>;
  /** Purchase orders for steps done outside, or for the whole item. */
  readonly outworkPoNos: ReadonlyArray<number>;
  /** Open or in progress with nothing booked, received or issued: its quantity can change. */
  readonly quantityCanChange: boolean;
  /** Open or in progress: its due date can move. */
  readonly dueCanMove: boolean;
  /** Why the quantity cannot change, or what to check when it does. */
  readonly notes: ReadonlyArray<string>;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
 * Creates a works order with the part's spec route: one operation per machine step, each
 * with the job quantity. The operations start unplanned (no date): they wait in the
 * planning board's drawer until a planner puts them on a machine and day.
 *
 * A step the spec has done outside keeps its outside process: it waits to be ordered from a
 * supplier (domain Outwork.ts) instead of being planned.
 *
 * Issuing material and booking to stock are not route steps: they are recorded as material
 * issues and job receipts (docs/orderline-departures.md, "Routing holds machine steps only").
 *
 * Joins the caller's transaction. Used by sales order entry and stock jobs.
 */
export class JobFactory extends Context.Service<
  JobFactory,
  {
    readonly create: (input: NewWorksOrder) => Effect.Effect<void, never, CurrentUser>;
    /** The job of a sales order line, locked for the caller's transaction; none if it has none. */
    readonly progressOfLine: (lineId: number) => Effect.Effect<JobProgress | undefined>;
    /**
     * Moves a job with its sales order line: a new quantity (each operation's planned quantity
     * scales with it) and a new due date. The caller checks `JobProgress` first.
     */
    readonly follow: (input: {
      readonly woNo: number;
      readonly quantity?: number | undefined;
      readonly dueOn?: IsoDate | undefined;
    }) => Effect.Effect<void>;
  }
>()("rl-one/production/JobFactory") {
  static readonly layer = Layer.effect(
    JobFactory,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const create = Effect.fn("JobFactory.create")(function* (input: NewWorksOrder) {
        const route = yield* sql`
            SELECT r.seq, r.machine_code AS "machineCode",
                   coalesce(r.operation_code, m.operation_code) AS "operationCode",
                   r.setup_minutes AS "setupMinutes", r.run_speed::float8 AS "runSpeed",
                   r.operators, r.piece,
                   -- A supplier's operation (WIPm003 outside process) is outwork even on a
                   -- route saved before it was flagged.
                   coalesce(r.outside_process_code,
                            ${sql.literal(DEFAULT_OUTSIDE_PROCESS("coalesce(r.operation_code, m.operation_code)", "r.machine_code"))})
                     AS "outsideProcessCode"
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

        // New jobs start unplanned, in the planning board's drawer.
        const rows = route.map((op) => ({
          wo_no: input.woNo,
          seq: op.seq,
          machine_code: op.machineCode,
          operation_code: op.operationCode,
          setup_minutes: op.setupMinutes,
          run_speed: op.runSpeed,
          operators: op.operators,
          outside_process_code: op.outsideProcessCode,
          piece: op.piece,
          planned_qty: input.quantity,
        }));
        if (rows.length > 0) {
          yield* sql`INSERT INTO job_operations ${sql.insert(rows as [(typeof rows)[0]])}`;
        }
      }, Effect.orDie);

      const progressOfLine = Effect.fn("JobFactory.progressOfLine")(function* (lineId: number) {
        // Lock the job, then count what has been done on it: counted in the locking statement,
        // a booking committed while it waited would be missed and a started job resized.
        yield* sql`SELECT wo_no FROM works_orders WHERE sales_order_line_id = ${lineId} FOR UPDATE`;
        const rows = yield* sql`
            SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                   w.due_on::text AS "dueOn",
                   (SELECT count(*) FROM production_bookings b
                    JOIN job_operations o ON o.id = b.job_operation_id
                    WHERE o.wo_no = w.wo_no)::int AS bookings,
                   (SELECT count(*) FROM job_receipts r WHERE r.wo_no = w.wo_no)::int AS receipts,
                   (SELECT count(*) FROM material_issues i WHERE i.wo_no = w.wo_no)::int AS issues,
                   coalesce((SELECT array_agg(DISTINCT pl.po_no ORDER BY pl.po_no)
                             FROM purchase_order_lines pl
                             WHERE pl.works_order_no = w.wo_no
                               AND pl.status IN ('open', 'part_received')
                               AND ${sql.literal(isMaterialLine("pl"))}
                               -- A kit job's other POs are for its bought-in parts (KitJobs).
                               AND NOT EXISTS (SELECT 1 FROM kit_job_components k
                                               WHERE k.kit_wo_no = w.wo_no)), '{}')
                     AS "boardPoNos",
                   ${sql.literal(OUTWORK_PO_NOS)} AS "outworkPoNos"
            FROM works_orders w
            WHERE w.sales_order_line_id = ${lineId}
          `.pipe(Effect.flatMap(decodeProgress));
        const [row] = rows;
        if (!row) return undefined;
        const live = row.status === "open" || row.status === "in_progress";
        const started = row.bookings + row.receipts + row.issues > 0;
        const notes: Array<string> = [];
        if (!live) {
          notes.push(`Job ${row.woNo} is ${row.status.replace("_", " ")}.`);
        } else if (started) {
          const done = [
            row.bookings > 0 ? plural(row.bookings, "booking") : "",
            row.receipts > 0 ? `${plural(row.receipts, "receipt")} to stock` : "",
            row.issues > 0 ? plural(row.issues, "material issue") : "",
          ].filter(Boolean);
          notes.push(
            `Job ${row.woNo} has started (${done.join(", ")}): change its quantity on the job if it must.`,
          );
        }
        if (live && row.boardPoNos.length > 0) {
          notes.push(
            `Board was ordered for job ${row.woNo} on PO ${row.boardPoNos.join(", ")}: check the PO quantity.`,
          );
        }
        if (live && row.outworkPoNos.length > 0) {
          notes.push(
            `Outside work is ordered for job ${row.woNo} on PO ${row.outworkPoNos.join(", ")}: check its quantity and date.`,
          );
        }
        return {
          ...row,
          dueOn: row.dueOn as IsoDate,
          quantityCanChange: live && !started,
          dueCanMove: live,
          notes,
        } satisfies JobProgress;
      }, Effect.orDie);

      const follow = Effect.fn("JobFactory.follow")(function* (input: {
        readonly woNo: number;
        readonly quantity?: number | undefined;
        readonly dueOn?: IsoDate | undefined;
      }) {
        if (input.quantity !== undefined) {
          // Operations keep their share of the job: a manually changed planned quantity scales.
          yield* sql`
              UPDATE job_operations o
              SET planned_qty = CASE WHEN w.quantity > 0
                                     THEN round(o.planned_qty * ${input.quantity} / w.quantity)
                                     ELSE ${input.quantity} END
              FROM works_orders w
              WHERE w.wo_no = o.wo_no AND o.wo_no = ${input.woNo}
            `;
          yield* sql`UPDATE works_orders SET quantity = ${input.quantity} WHERE wo_no = ${input.woNo}`;
        }
        if (input.dueOn !== undefined) {
          yield* sql`UPDATE works_orders SET due_on = ${input.dueOn} WHERE wo_no = ${input.woNo}`;
        }
      }, Effect.orDie);

      return JobFactory.of({ create, progressOfLine, follow });
    }),
  );
}
