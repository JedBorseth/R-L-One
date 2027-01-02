import { IsoDate, SpecRoutePiece } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { ProductionCalendar } from "./Calendar.ts";
import { voidNote, voidSheetFor } from "./jobChanges.ts";
import { liveSplits } from "./jobSplitSql.ts";
import { DEFAULT_OUTSIDE_PROCESS } from "./operationFlags.ts";
import { OUTWORK_PO_NOS } from "./outworkSql.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";

const RouteStep = Schema.Struct({
  seq: Schema.Int,
  machine_code: Schema.String,
  operation_code: Schema.NullOr(Schema.String),
  setup_minutes: Schema.Int,
  run_speed: Schema.Number,
  operators: Schema.Int,
  outside_process_code: Schema.NullOr(Schema.String),
  piece: SpecRoutePiece,
});
const readRoute = rowsAs(RouteStep);
const readNotes = rowsOf({ jobNotes: Schema.String, specialRequirements: Schema.String });

const JobProgressRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  dueOn: IsoDate,
  bookings: Schema.Int,
  receipts: Schema.Int,
  issues: Schema.Int,
  /** For steps done outside, or for the whole item. */
  outworkPoNos: Schema.Array(Schema.Int),
});
const readProgress = rowsAs(JobProgressRow);

/** For deciding whether the job can follow a change to its line or sample. */
export type JobProgress = typeof JobProgressRow.Type & {
  /** Not the cancelled ones. */
  readonly splits: ReadonlyArray<number>;
  /** Nothing booked, received or issued, and not split. */
  readonly quantityCanChange: boolean;
  readonly dueCanMove: boolean;
  /** Why the quantity cannot change, or what to check when it does. */
  readonly notes: ReadonlyArray<string>;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

interface NewWorksOrder {
  readonly woNo: number;
  /** Null for a stock job. */
  readonly salesOrderLineId: number | null;
  readonly specSampleId?: number | undefined;
  /** The order line's own job, when this one makes more for the line beside it. */
  readonly splitFrom?: number | undefined;
  /** Whose scrapped goods the job makes again. */
  readonly customerReturnLineId?: number | undefined;
  readonly partId: number;
  readonly quantity: number;
  readonly dueOn: IsoDate;
  /** The part is planned to be made before the kit's first step. */
  readonly kitWoNo?: number | undefined;
  /** Default to the spec version's. */
  readonly jobNotes?: string | undefined;
  readonly specialRequirements?: string | undefined;
}

/**
 * Creates a works order with the part's spec route, each step planned on its suggested day
 * (`PlanSuggestions`). An outside step waits to be ordered from a supplier (domain Outwork.ts).
 * Issuing material and booking to stock are not steps (docs/departures.md, "Routing holds machine
 * steps only"). Joins the caller's transaction.
 */
export class JobFactory extends Context.Service<JobFactory>()("rl-one/production/JobFactory", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const suggestions = yield* PlanSuggestions;

    const routeOf = (partId: number) =>
      sql`
            SELECT r.seq, r.machine_code,
                   -- A supplier's step with no operation is one put on a machine of ours that
                   -- does something else (the folder-gluer, for a coating): it stays without.
                   CASE WHEN r.outside_process_code IS NULL
                        THEN coalesce(r.operation_code, m.operation_code)
                        ELSE r.operation_code END AS operation_code,
                   r.setup_minutes, r.run_speed::float8 AS run_speed,
                   r.operators, r.piece,
                   -- A supplier's operation (WIPm003 outside process) is outwork even on a
                   -- route saved before it was flagged.
                   coalesce(r.outside_process_code,
                            ${sql.literal(DEFAULT_OUTSIDE_PROCESS("coalesce(r.operation_code, m.operation_code)", "r.machine_code"))})
                     AS outside_process_code
            FROM parts p
            JOIN spec_route_ops r ON r.spec_version_id = p.spec_version_id
            JOIN machines m ON m.code = r.machine_code
            WHERE p.id = ${partId}
            ORDER BY r.seq
          `.pipe(readRoute);

    const addSteps = (
      woNo: number,
      quantity: number,
      route: ReadonlyArray<typeof RouteStep.Type>,
    ) => {
      const rows = route.map((step) => ({ wo_no: woNo, ...step, planned_qty: quantity }));
      return sql`INSERT INTO job_operations ${sql.insert(rows as [(typeof rows)[0]])}`;
    };

    const create = Effect.fn("JobFactory.create")(function* (input: NewWorksOrder) {
      const [route, notes] = yield* Effect.all(
        [
          routeOf(input.partId),
          sql`
              SELECT v.job_notes AS "jobNotes", v.special_requirements AS "specialRequirements"
              FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
              WHERE p.id = ${input.partId}
            `.pipe(readNotes),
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
      // Production staff are told as the call ends.
      const noted = sql`
          SELECT set_config('rlone.new_jobs',
                            concat_ws(',', nullif(current_setting('rlone.new_jobs', true), ''),
                                      ${String(input.woNo)}::text), true)
        `;

      if (route.length > 0) {
        yield* addSteps(input.woNo, input.quantity, route);
        // Planned straight away (owner decision 2026-12-16).
        yield* Effect.all([noted, suggestions.plan(input.woNo)], { concurrency: "unbounded" });
      } else {
        yield* noted;
      }
    }, Effect.orDie);

    /** At most one. */
    const progressOf = Effect.fn("JobFactory.progressOf")(function* (
      where: ReturnType<typeof sql.and>,
    ) {
      // Lock, then count: counted in the locking statement, a booking committed while it waited
      // would be missed and a started job resized.
      yield* sql`SELECT w.wo_no FROM works_orders w WHERE ${where} FOR UPDATE`;
      const [row] = yield* sql`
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
          `.pipe(readProgress);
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
        splits,
        quantityCanChange: live && !started && splits.length === 0,
        dueCanMove: live,
        notes,
      } satisfies JobProgress;
    }, Effect.orDie);

    /** Locked for the caller's transaction. */
    const progressOfLine = (lineId: number) =>
      progressOf(sql.and([sql`w.sales_order_line_id = ${lineId}`]));
    const progressOfJob = (woNo: number) => progressOf(sql.and([sql`w.wo_no = ${woNo}`]));
    /** A cancelled one does not count. */
    const progressOfSample = (sampleId: number) =>
      progressOf(sql.and([sql`w.spec_sample_id = ${sampleId}`, sql`w.status <> 'cancelled'`]));

    /**
     * Moves a job with its order line. Its printed sheet is void once the quantity changes, or the
     * due date of a job not started; answers whether it was. The caller checks `JobProgress` first.
     */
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
        // A planned quantity changed by hand scales.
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

    /**
     * Puts a job nothing has been done on onto another part, with its order line. Steps stay as
     * planned when the new route has the same machines and operations in the same order, else they
     * are replaced and planned. The caller checks `JobProgress` first.
     */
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
      const steps = route.map((op) => `${op.machine_code}/${op.operation_code ?? ""}`);
      const sameRoute =
        job !== undefined &&
        job.steps.length === steps.length &&
        job.steps.every((step, i) => step === steps[i]);
      // The sheet printed for the old item is void, and the new one says which copy it replaces.
      const printedAt = job?.printedAt == null ? null : new Date(job.printedAt);
      const note = printedAt && voidNote(printedAt, `item changed to ${input.partNo}`);
      // Notes copied from the old item follow the item; notes typed on the job stay.
      yield* sql`
            UPDATE works_orders w
            SET part_id = ${input.partId}, job_sheet_printed_at = NULL, kept_design = NULL,
                -- The CAD marked ready was the old item's.
                cad_ready_at = NULL, cad_ready_by = NULL,
                -- Not printed since an earlier move: the copy still void now names this item.
                job_sheet_void_note = coalesce(
                  ${note}::text,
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
        if (route.length > 0) {
          yield* addSteps(input.woNo, job?.quantity ?? 0, route);
          yield* suggestions.plan(input.woNo);
        }
      }
      return { stepsReplaced: !sameRoute, sheetPrintedAt: printedAt };
    }, Effect.orDie);

    return {
      create,
      planAfterParts: suggestions.planAfterParts,
      progressOfLine,
      progressOfJob,
      progressOfSample,
      follow,
      moveToPart,
    };
  }),
}) {
  static readonly layer = Layer.effect(JobFactory, JobFactory.make).pipe(
    Layer.provide(PlanSuggestions.layer),
    Layer.provide(ProductionCalendar.layer),
  );
}
