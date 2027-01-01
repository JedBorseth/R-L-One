import {
  businessDate,
  type CurrentUser,
  dateText,
  type IsoDate,
  SpecRoutePiece,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { ProductionCalendar } from "./Calendar.ts";
import { voidSheetFor } from "./jobChanges.ts";
import { liveSplits } from "./jobSplitSql.ts";
import { DEFAULT_OUTSIDE_PROCESS } from "./operationFlags.ts";
import { OUTWORK_PO_NOS } from "./outworkSql.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";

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
  outworkPoNos: Schema.Array(Schema.Int),
});
const decodeProgress = Schema.decodeUnknownEffect(Schema.Array(JobProgressRow));

/**
 * How far the job of a sales order line or a sample has got, for deciding whether it can follow
 * a change to them.
 */
export interface JobProgress {
  readonly woNo: number;
  readonly status: string;
  readonly quantity: number;
  readonly dueOn: IsoDate;
  readonly bookings: number;
  readonly receipts: number;
  readonly issues: number;
  /** Purchase orders for steps done outside, or for the whole item. */
  readonly outworkPoNos: ReadonlyArray<number>;
  /** Jobs split off it that are not cancelled (`JobSplits`). */
  readonly splits: ReadonlyArray<number>;
  /**
   * Open or in progress with nothing booked, received or issued, and not split: its quantity can
   * change.
   */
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
  /** The sample request the job makes. */
  readonly specSampleId?: number | undefined;
  /** The order line's own job, when this one makes more for the line beside it (`JobSplits`). */
  readonly splitFrom?: number | undefined;
  /** The customer return's line whose scrapped goods the job makes again. */
  readonly customerReturnLineId?: number | undefined;
  readonly partId: number;
  readonly quantity: number;
  readonly dueOn: IsoDate;
  /** The kit it makes a part of: it is planned to be made before the kit's first step. */
  readonly kitWoNo?: number | undefined;
  /** Default to the spec version's job notes and special requirements. */
  readonly jobNotes?: string | undefined;
  readonly specialRequirements?: string | undefined;
}

/**
 * Creates a works order with the part's spec route: one operation per machine step, each
 * with the job quantity, each planned on its suggested day (`PlanSuggestions`: back from the
 * due date less the buffer, a machine's working day before the next; from today when the job
 * is already behind). Planners move them on the planning board.
 *
 * A step the spec has done outside keeps its outside process: it waits to be ordered from a
 * supplier (domain Outwork.ts) instead of being planned.
 *
 * Issuing material and booking to stock are not route steps: they are recorded as material
 * issues and job receipts (docs/departures.md, "Routing holds machine steps only").
 *
 * Joins the caller's transaction. Used by sales order entry, stock jobs and samples.
 */
export class JobFactory extends Context.Service<
  JobFactory,
  {
    readonly create: (input: NewWorksOrder) => Effect.Effect<void, never, CurrentUser>;
    /** Plans a new kit after its parts' jobs, once they are made (`PlanSuggestions`). */
    readonly planAfterParts: (kitWoNo: number) => Effect.Effect<void>;
    /** The job of a sales order line, locked for the caller's transaction; none if it has none. */
    readonly progressOfLine: (lineId: number) => Effect.Effect<JobProgress | undefined>;
    /** Any one job, locked likewise. */
    readonly progressOfJob: (woNo: number) => Effect.Effect<JobProgress | undefined>;
    /** The job making a sample, locked likewise; a cancelled one does not count. */
    readonly progressOfSample: (sampleId: number) => Effect.Effect<JobProgress | undefined>;
    /**
     * Moves a job with its sales order line: a new quantity (each operation's planned quantity
     * scales with it) and a new due date. A copy of its job sheet already printed is void once
     * the quantity changes, and once the due date does on a job not started yet; answers whether
     * the job's own was. The caller checks `JobProgress` first.
     */
    readonly follow: (input: {
      readonly woNo: number;
      readonly quantity?: number | undefined;
      readonly dueOn?: IsoDate | undefined;
    }) => Effect.Effect<boolean>;
    /**
     * Puts a job nothing has been done on onto another part, with its sales order line: its
     * job sheet prints the new item and is to be printed again, and notes copied from the old
     * item are replaced by the new one's. Steps stay as planned when the new item's route has
     * the same machines and operations in the same order; otherwise they are replaced by its
     * route and planned on their suggested days. The caller checks `JobProgress` first.
     */
    readonly moveToPart: (input: {
      readonly woNo: number;
      readonly partId: number;
      /** The new item's number, for the note that voids a printed sheet. */
      readonly partNo: string;
    }) => Effect.Effect<{
      readonly stepsReplaced: boolean;
      /** When the sheet now void was printed; null when it had not been. */
      readonly sheetPrintedAt: Date | null;
    }>;
  }
>()("rl-one/production/JobFactory") {
  static readonly layer = Layer.effect(
    JobFactory,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const suggestions = yield* PlanSuggestions;

      /** The machine steps of a part's spec route, in order. */
      const routeOf = (partId: number) =>
        sql`
            SELECT r.seq, r.machine_code AS "machineCode",
                   -- A supplier's step with no operation is one put on a machine of ours that
                   -- does something else (the folder-gluer, for a coating): it stays without.
                   CASE WHEN r.outside_process_code IS NULL
                        THEN coalesce(r.operation_code, m.operation_code)
                        ELSE r.operation_code END AS "operationCode",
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
            WHERE p.id = ${partId}
            ORDER BY r.seq
          `.pipe(Effect.flatMap(decodeRoute));

      /** Job steps for `route`, each planned for the whole job. */
      const stepRows = (
        woNo: number,
        quantity: number,
        route: ReadonlyArray<typeof RouteOp.Type>,
      ) =>
        route.map((op) => ({
          wo_no: woNo,
          seq: op.seq,
          machine_code: op.machineCode,
          operation_code: op.operationCode,
          setup_minutes: op.setupMinutes,
          run_speed: op.runSpeed,
          operators: op.operators,
          outside_process_code: op.outsideProcessCode,
          piece: op.piece,
          planned_qty: quantity,
        }));

      const create = Effect.fn("JobFactory.create")(function* (input: NewWorksOrder) {
        const [route, notes] = yield* Effect.all(
          [
            routeOf(input.partId),
            sql`
              SELECT v.job_notes AS "jobNotes", v.special_requirements AS "specialRequirements"
              FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
              WHERE p.id = ${input.partId}
            `.pipe(Effect.flatMap(decodeNotes)),
          ],
          { concurrency: "unbounded" },
        );

        yield* sql`
            INSERT INTO works_orders ${sql.insert({
              wo_no: input.woNo,
              sales_order_line_id: input.salesOrderLineId,
              spec_sample_id: input.specSampleId ?? null,
              split_from_wo_no: input.splitFrom ?? null,
              kit_wo_no: input.kitWoNo ?? null,
              customer_return_line_id: input.customerReturnLineId ?? null,
              part_id: input.partId,
              quantity: input.quantity,
              due_on: input.dueOn,
              job_notes: input.jobNotes ?? notes[0]?.jobNotes ?? "",
              special_requirements:
                input.specialRequirements ?? notes[0]?.specialRequirements ?? "",
              created_by: yield* actorId,
            })}
          `;
        // Noted for `ChangeNotices.send`, which tells Production staff as the call ends.
        const noted = sql`
          SELECT set_config('rlone.new_jobs',
                            concat_ws(',', nullif(current_setting('rlone.new_jobs', true), ''),
                                      ${String(input.woNo)}::text), true)
        `;

        const rows = stepRows(input.woNo, input.quantity, route);
        if (rows.length > 0) {
          yield* sql`INSERT INTO job_operations ${sql.insert(rows as [(typeof rows)[0]])}`;
          // Planned on its suggested days straight away (owner decision 2026-12-16).
          yield* Effect.all([noted, suggestions.plan(input.woNo)], { concurrency: "unbounded" });
        } else {
          yield* noted;
        }
      }, Effect.orDie);

      /** The job matching `where` (over `works_orders w`), at most one. */
      const progressOf = Effect.fn("JobFactory.progressOf")(function* (
        where: ReturnType<typeof sql.and>,
      ) {
        // Lock the job, then count what has been done on it: counted in the locking statement,
        // a booking committed while it waited would be missed and a started job resized.
        yield* sql`SELECT w.wo_no FROM works_orders w WHERE ${where} FOR UPDATE`;
        const rows = yield* sql`
            SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                   w.due_on::text AS "dueOn",
                   (SELECT count(*) FROM production_bookings b
                    JOIN job_operations o ON o.id = b.job_operation_id
                    WHERE o.wo_no = w.wo_no)::int AS bookings,
                   (SELECT count(*) FROM job_receipts r WHERE r.wo_no = w.wo_no)::int AS receipts,
                   (SELECT count(*) FROM material_issues i WHERE i.wo_no = w.wo_no)::int AS issues,
                   ${sql.literal(OUTWORK_PO_NOS)} AS "outworkPoNos"
            FROM works_orders w
            WHERE ${where}
          `.pipe(Effect.flatMap(decodeProgress));
        const [row] = rows;
        if (!row) return undefined;
        const live = row.status === "open" || row.status === "in_progress";
        const started = row.bookings + row.receipts + row.issues > 0;
        const splits = yield* liveSplits(sql, row.woNo);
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
        } else if (splits.length > 0) {
          notes.push(
            `Job ${row.woNo} is split (job ${splits.join(", ")}): change the quantities on the jobs, or merge them first.`,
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
          splits,
          quantityCanChange: live && !started && splits.length === 0,
          dueCanMove: live,
          notes,
        } satisfies JobProgress;
      }, Effect.orDie);

      const progressOfLine = (lineId: number) =>
        progressOf(sql.and([sql`w.sales_order_line_id = ${lineId}`]));
      const progressOfJob = (woNo: number) => progressOf(sql.and([sql`w.wo_no = ${woNo}`]));
      const progressOfSample = (sampleId: number) =>
        progressOf(sql.and([sql`w.spec_sample_id = ${sampleId}`, sql`w.status <> 'cancelled'`]));

      const follow = Effect.fn("JobFactory.follow")(function* (input: {
        readonly woNo: number;
        readonly quantity?: number | undefined;
        readonly dueOn?: IsoDate | undefined;
      }) {
        const jobs = yield* sql<{
          woNo: number;
          status: string;
          quantity: number;
          dueOn: string;
        }>`
            SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                   w.due_on::text AS "dueOn"
            FROM works_orders j
            -- Jobs split from it move with it, unless they were given a due date of their own.
            JOIN works_orders w
              ON w.wo_no = j.wo_no
                 OR (w.split_from_wo_no = j.wo_no AND w.due_on = j.due_on
                     AND w.status IN ('open', 'in_progress'))
            WHERE j.wo_no = ${input.woNo}
            ORDER BY w.wo_no <> j.wo_no, w.wo_no
          `;
        const [own, ...splits] = jobs;
        if (own === undefined) return false;
        const sheetVoided = yield* voidSheetFor(sql, own, input);
        for (const split of splits) yield* voidSheetFor(sql, split, { dueOn: input.dueOn });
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
          yield* sql`
              UPDATE works_orders SET due_on = ${input.dueOn}
              WHERE ${sql.in(
                "wo_no",
                jobs.map((job) => job.woNo),
              )}
            `;
        }
        return sheetVoided;
      }, Effect.orDie);

      const moveToPart = Effect.fn("JobFactory.moveToPart")(function* (input: {
        readonly woNo: number;
        readonly partId: number;
        readonly partNo: string;
      }) {
        const [job] = yield* sql<{
          quantity: number;
          printedAt: Date | null;
          steps: ReadonlyArray<string>;
        }>`
            SELECT w.quantity::float8 AS quantity, w.job_sheet_printed_at AS "printedAt",
                   ARRAY(SELECT o.machine_code || '/' || coalesce(o.operation_code, '')
                         FROM job_operations o WHERE o.wo_no = w.wo_no ORDER BY o.seq) AS steps
            FROM works_orders w WHERE w.wo_no = ${input.woNo}
          `;
        const route = yield* routeOf(input.partId);
        const steps = route.map((op) => `${op.machineCode}/${op.operationCode ?? ""}`);
        const sameRoute =
          job !== undefined &&
          job.steps.length === steps.length &&
          job.steps.every((step, i) => step === steps[i]);
        // A copy printed for the old item is void: the floor and job page say so until the
        // sheet is printed again, and the new sheet says which copy it replaces.
        const printedAt = job?.printedAt == null ? null : new Date(job.printedAt);
        const voidNote =
          printedAt === null
            ? null
            : `Job sheet printed ${dateText(businessDate(printedAt))} is void: item changed to ${input.partNo}`;
        // Notes copied from the old item follow the item; notes typed on the job stay.
        yield* sql`
            UPDATE works_orders w
            SET part_id = ${input.partId}, job_sheet_printed_at = NULL, kept_design = NULL,
                -- The CAD marked ready was the old item's.
                cad_ready_at = NULL, cad_ready_by = NULL,
                -- Not printed since an earlier move: the copy still void now names this item.
                job_sheet_void_note = coalesce(
                  ${voidNote}::text,
                  regexp_replace(w.job_sheet_void_note, 'item changed to .*$',
                                 'item changed to ' || ${input.partNo}::text)),
                job_notes = CASE WHEN w.job_notes = coalesce(ov.job_notes, '')
                                 THEN coalesce(nv.job_notes, '') ELSE w.job_notes END,
                special_requirements =
                  CASE WHEN w.special_requirements = coalesce(ov.special_requirements, '')
                       THEN coalesce(nv.special_requirements, '') ELSE w.special_requirements END
            FROM parts op
            LEFT JOIN spec_versions ov ON ov.id = op.spec_version_id
            CROSS JOIN parts np
            LEFT JOIN spec_versions nv ON nv.id = np.spec_version_id
            WHERE w.wo_no = ${input.woNo} AND op.id = w.part_id AND np.id = ${input.partId}
          `;
        if (!sameRoute) {
          yield* sql`DELETE FROM job_operations WHERE wo_no = ${input.woNo}`;
          const rows = stepRows(input.woNo, job?.quantity ?? 0, route);
          if (rows.length > 0) {
            yield* sql`INSERT INTO job_operations ${sql.insert(rows as [(typeof rows)[0]])}`;
            yield* suggestions.plan(input.woNo);
          }
        }
        return { stepsReplaced: !sameRoute, sheetPrintedAt: printedAt };
      }, Effect.orDie);

      return JobFactory.of({
        create,
        planAfterParts: suggestions.planAfterParts,
        progressOfLine,
        progressOfJob,
        progressOfSample,
        follow,
        moveToPart,
      });
    }),
  ).pipe(Layer.provide(PlanSuggestions.layer), Layer.provide(ProductionCalendar.layer));
}
