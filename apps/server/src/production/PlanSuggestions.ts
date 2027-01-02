import {
  type AcceptPlanSuggestionsInput,
  businessDate,
  type IsoDate,
  PlanSuggestion,
  type PlanSuggestionsInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";
import {
  addDays,
  type CalendarView,
  nextNormalDay,
  ProductionCalendar,
  previousNormalDay,
} from "./Calendar.ts";
import { dueBack, WHOLE_ITEM_PO } from "./outworkSql.ts";
import { ON_PLAN } from "./shippedOut.ts";

/** An operation still to do, as the suggester sees it. */
export interface SuggestOperation {
  readonly id: number;
  readonly seq: number;
  readonly machineCode: string;
  readonly plannedOn: string | null;
  /** Setup plus the remaining quantity at the run speed. */
  readonly machineHours: number;
  /** A supplier does it: never suggested. `dueBackOn` is when, if it is on order. */
  readonly outside?: boolean;
  readonly dueBackOn?: string | null;
}

/** An open job with at least one unplanned operation, its operations still to do by seq. */
export interface SuggestJob {
  readonly woNo: number;
  readonly dueOn: string;
  readonly operations: ReadonlyArray<SuggestOperation>;
  /** A kit's part: the day the kit's first step is planned, which the part is made before. */
  readonly neededBefore?: string | null;
  /** A kit: the last day any of its parts is planned to be made; it is put together after. */
  readonly partsUntil?: string | null;
}

/** Longest run, in working days, one operation may span. */
const MAX_SPAN = 120;
const EPSILON = 1e-9;

/**
 * The day an operation of `hours` reaches, going from `from` over the machine's normal working
 * days the way `next` goes, and how many days it spans.
 */
const spanFrom = (
  view: CalendarView,
  machine: string,
  from: IsoDate,
  hours: number,
  next: typeof nextNormalDay,
) => {
  let day = from;
  let left = hours;
  let days = 1;
  while (days < MAX_SPAN) {
    left -= view.day(machine, day).hours;
    if (left <= EPSILON) break;
    day = next(view, machine, day, true);
    days += 1;
  }
  return { day, days };
};

/**
 * The last day of an operation of `hours` that starts on `start` (which may be a catch-up
 * day it was planned on by hand), going forward over normal working days.
 */
export const spanForward = (view: CalendarView, machine: string, start: IsoDate, hours: number) => {
  const { day: end, days } = spanFrom(view, machine, start, hours, nextNormalDay);
  return { end, days };
};

const later = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b);

/**
 * Suggested days for a job's unplanned operations. Works back from the due date: the last
 * operation ends `bufferDays` working days before it, and each earlier one ends on its
 * machine's working day before the next one starts (operations already planned stay where
 * they are and bound the ones before them). An operation spans as many of its machine's
 * normal working days as its machine hours need; catch-up days are never counted.
 *
 * Then forward from today: no operation is suggested before today or before the operation
 * ahead of it ends, so a job that is already behind is suggested as soon as it can run and
 * flagged `late`.
 *
 * A kit's parts are made before the kit's first step, and the kit is put together after the last
 * of them.
 *
 * A step done outside is not suggested. Once it is on order, the steps before it must be done
 * by the day it is due back, and the ones after it start later than that day.
 */
export function suggestJob(
  job: SuggestJob,
  view: CalendarView,
  today: IsoDate,
  bufferDays: number,
): ReadonlyArray<PlanSuggestion> {
  const ops = job.operations;
  const last = ops[ops.length - 1];
  if (!last || ops.every((o) => o.outside || o.plannedOn !== null)) return [];

  // Backwards: the latest start of each unplanned operation.
  let finishBy = previousNormalDay(view, last.machineCode, job.dueOn);
  for (let i = 0; i < bufferDays; i++) {
    finishBy = previousNormalDay(view, last.machineCode, finishBy, true);
  }
  if (job.neededBefore) {
    const ready = previousNormalDay(view, last.machineCode, job.neededBefore as IsoDate, true);
    if (ready < finishBy) finishBy = ready;
  }
  const latest = new Map<number, IsoDate>();
  let boundary: IsoDate = finishBy;
  let strict = false;
  for (const op of [...ops].reverse()) {
    if (op.outside) {
      if (op.dueBackOn && op.dueBackOn < boundary) {
        boundary = op.dueBackOn as IsoDate;
        strict = true;
      }
      continue;
    }
    if (op.plannedOn !== null) {
      boundary = op.plannedOn as IsoDate;
      strict = true;
      continue;
    }
    const end = previousNormalDay(view, op.machineCode, boundary, strict);
    boundary = spanFrom(view, op.machineCode, end, op.machineHours, previousNormalDay).day;
    latest.set(op.id, boundary);
    strict = true;
  }

  // Forwards: no earlier than today or the end of the operation ahead.
  const suggestions: Array<Omit<PlanSuggestion, "finishesAfterDue">> = [];
  const parts = (job.partsUntil ?? null) as IsoDate | null;
  let earliest: IsoDate = parts === null ? today : later(today, parts);
  let after = parts !== null && parts >= today;
  let finish: IsoDate = today;
  for (const op of ops) {
    if (op.outside) {
      if (op.dueBackOn) {
        earliest = later(earliest, op.dueBackOn as IsoDate);
        finish = later(finish, op.dueBackOn as IsoDate);
        after = true;
      }
      continue;
    }
    if (op.plannedOn !== null) {
      finish = spanForward(view, op.machineCode, op.plannedOn as IsoDate, op.machineHours).end;
      earliest = finish;
      after = true;
      continue;
    }
    const latestStart = latest.get(op.id);
    if (latestStart === undefined) continue;
    const first = later(
      nextNormalDay(view, op.machineCode, earliest, after),
      nextNormalDay(view, op.machineCode, today),
    );
    const suggestedOn = later(first, latestStart);
    const run = spanForward(view, op.machineCode, suggestedOn, op.machineHours);
    finish = run.end;
    earliest = finish;
    after = true;
    suggestions.push({
      operationId: op.id,
      woNo: job.woNo,
      seq: op.seq,
      machineCode: op.machineCode,
      jobDueOn: job.dueOn as IsoDate,
      suggestedOn,
      latestStart,
      late: latestStart < today,
      machineHours: Math.round(op.machineHours * 100) / 100,
      days: run.days,
    });
  }
  const finishesAfterDue = finish > job.dueOn;
  return suggestions.map((s) => new PlanSuggestion({ ...s, finishesAfterDue }));
}

const readOperationRows = rowsOf({
  woNo: Schema.Int,
  dueOn: Schema.String,
  id: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  plannedOn: Schema.NullOr(Schema.String),
  machineHours: Schema.Number,
  outside: Schema.Boolean,
  dueBackOn: Schema.NullOr(Schema.String),
});
/** A kit's part's last step still to do, or a kit's first, and the day it is planned on. */
const readKitSteps = rowsOf({
  woNo: Schema.Int,
  machineCode: Schema.String,
  plannedOn: Schema.String,
  machineHours: Schema.Number,
});

/** Machine hours still to do on an operation `o`: setup plus remaining at the run speed. */
const MACHINE_HOURS = `(o.setup_minutes / 60.0
  + CASE WHEN o.run_speed > 0
         THEN greatest(o.planned_qty - o.booked_qty - o.scrapped_qty, 0) / o.run_speed
         ELSE 0 END)::float8`;

/** Days of dated calendar rows read around the jobs' dates; further out, the week alone. */
const LOOK_BACK = 240;
const LOOK_AHEAD = 240;

/**
 * Suggested plan dates (go-live questionnaire P12): worked back from each job's due date.
 * A new job is planned on them as it is made (`plan`, owner decision 2026-12-16); for steps
 * still unplanned they are offered to the planner and saved when accepted.
 */
export class PlanSuggestions extends Context.Service<PlanSuggestions>()(
  "rl-one/production/PlanSuggestions",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const calendar = yield* ProductionCalendar;

      const compute = Effect.fn("PlanSuggestions.compute")(function* (
        filter: {
          readonly woNo?: number | undefined;
          readonly operationIds?: ReadonlyArray<number>;
          /** Every step not locked counts as unplanned. */
          readonly afresh?: boolean;
        },
        lock: boolean,
      ) {
        const plannedOn = sql.literal(
          filter.afresh ? "(CASE WHEN o.date_locked THEN o.planned_on END)" : "o.planned_on",
        );
        const where = [
          sql`w.status IN ('open', 'in_progress')`,
          sql`o.completed_at IS NULL`,
          sql.literal(`${WHOLE_ITEM_PO} IS NULL`),
        ];
        if (!filter.afresh) {
          where.push(sql`EXISTS (SELECT 1 FROM job_operations u
                      WHERE u.wo_no = w.wo_no AND u.planned_on IS NULL AND u.completed_at IS NULL
                        AND u.outside_process_code IS NULL)`);
        }
        if (filter.woNo !== undefined) where.push(sql`w.wo_no = ${filter.woNo}`);
        // Of every job, only those with something left to make.
        else where.push(sql.literal(ON_PLAN));
        if (filter.operationIds !== undefined) {
          where.push(sql`w.wo_no IN (SELECT wo_no FROM job_operations
                                     WHERE id IN ${sql.in(filter.operationIds)})`);
        }
        const rows = yield* sql`
          SELECT w.wo_no AS "woNo", w.due_on::text AS "dueOn", o.id, o.seq,
                 o.machine_code AS "machineCode", ${plannedOn}::text AS "plannedOn",
                 ${sql.literal(MACHINE_HOURS)} AS "machineHours",
                 o.outside_process_code IS NOT NULL AS outside,
                 ${sql.literal(dueBack("o"))}::text AS "dueBackOn"
          FROM works_orders w JOIN job_operations o ON o.wo_no = w.wo_no
          WHERE ${sql.and(where)}
          ORDER BY w.due_on, w.wo_no, o.seq
          ${lock ? sql`FOR UPDATE OF o` : sql``}
        `.pipe(readOperationRows);
        if (rows.length === 0) return [];

        const jobs = new Map<number, Array<(typeof rows)[number]>>();
        for (const row of rows) {
          const operations = jobs.get(row.woNo);
          if (operations) operations.push(row);
          else jobs.set(row.woNo, [row]);
        }
        const [neededBefore, partSteps] = yield* Effect.all(
          [
            sql`
            SELECT w.wo_no AS "woNo", o.machine_code AS "machineCode",
                   o.planned_on::text AS "plannedOn", 0::float8 AS "machineHours"
            FROM works_orders w
            CROSS JOIN LATERAL (
              SELECT f.machine_code, f.planned_on FROM job_operations f
              WHERE f.wo_no = w.kit_wo_no AND f.completed_at IS NULL AND f.planned_on IS NOT NULL
              ORDER BY f.seq LIMIT 1) o
            WHERE w.wo_no IN ${sql.in([...jobs.keys()])}
          `.pipe(readKitSteps),
            sql`
            SELECT w.kit_wo_no AS "woNo", o.machine_code AS "machineCode",
                   o.planned_on::text AS "plannedOn", o.hours AS "machineHours"
            FROM works_orders w
            CROSS JOIN LATERAL (
              SELECT o.machine_code, o.planned_on, ${sql.literal(MACHINE_HOURS)} AS hours
              FROM job_operations o
              WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL AND o.planned_on IS NOT NULL
              ORDER BY o.seq DESC LIMIT 1) o
            WHERE w.kit_wo_no IN ${sql.in([...jobs.keys()])} AND w.status IN ('open', 'in_progress')
          `.pipe(readKitSteps),
          ],
          { concurrency: "unbounded" },
        );
        const today = businessDate();
        const dates = [
          ...rows.flatMap((r) => (r.plannedOn === null ? [r.dueOn] : [r.dueOn, r.plannedOn])),
          ...[...neededBefore, ...partSteps].map((r) => r.plannedOn),
        ];
        const span = [...dates, today].sort();
        const earliest = span[0] ?? today;
        const latest = span[span.length - 1] ?? today;
        const machines = [...new Set([...rows, ...partSteps].map((r) => r.machineCode))];
        const [view, settings] = yield* Effect.all(
          [
            calendar.view(machines, addDays(earliest, -LOOK_BACK), addDays(latest, LOOK_AHEAD)),
            calendar.settings(),
          ],
          { concurrency: "unbounded" },
        );
        const before = new Map(neededBefore.map((r) => [r.woNo, r.plannedOn]));
        const until = new Map<number, IsoDate>();
        for (const p of partSteps) {
          const { end } = spanForward(view, p.machineCode, p.plannedOn as IsoDate, p.machineHours);
          until.set(p.woNo, later(until.get(p.woNo) ?? end, end));
        }
        return [...jobs].flatMap(([woNo, operations]) =>
          suggestJob(
            {
              woNo,
              dueOn: operations[0]!.dueOn,
              operations,
              neededBefore: before.get(woNo) ?? null,
              partsUntil: until.get(woNo) ?? null,
            },
            view,
            today,
            settings.bufferDays,
          ),
        );
      });

      const suggest = ({ woNo }: PlanSuggestionsInput) => compute({ woNo }, false);

      /**
       * Saves the suggestions for `operationIds` (every one, without it) as plan dates, leaving any
       * operation planned meanwhile alone; returns those applied.
       */
      const apply = Effect.fnUntraced(function* (
        filter: Parameters<typeof compute>[0],
        operationIds: ReadonlyArray<number> | undefined,
      ) {
        const wanted = operationIds && new Set(operationIds);
        const applied = (yield* compute(filter, true)).filter(
          (s) => wanted === undefined || wanted.has(s.operationId),
        );
        if (applied.length > 0) {
          yield* sql`
            UPDATE job_operations o SET planned_on = x.d, sequence_on_day = NULL
            FROM unnest(${applied.map((s) => s.operationId)}::int[],
                        ${applied.map((s) => s.suggestedOn)}::date[]) AS x(id, d)
            WHERE o.id = x.id AND o.planned_on IS NULL
          `;
        }
        return applied;
      });

      /** Plans each listed operation on its current suggestion; returns those applied. */
      const accept = Effect.fn("PlanSuggestions.accept")(
        ({ operationIds }: AcceptPlanSuggestionsInput) => apply({ operationIds }, operationIds),
        sql.withTransaction,
        Effect.orDie,
      );

      /**
       * Plans a job's unplanned machine steps on their suggestions (only `operationIds`, when
       * given); returns those applied. Joins the caller's transaction: used as a job is made.
       */
      const plan = Effect.fn("PlanSuggestions.plan")(
        (woNo: number, operationIds?: ReadonlyArray<number>) => apply({ woNo }, operationIds),
        Effect.orDie,
      );

      /**
       * Plans a new kit's steps again once its parts' jobs are planned, when they leave it no time:
       * it is put together after the last of them. Joins the caller's transaction.
       */
      const planAfterParts = Effect.fn("PlanSuggestions.planAfterParts")(function* (
        kitWoNo: number,
      ) {
        const planned = yield* sql<{ id: number }>`
          UPDATE job_operations SET planned_on = NULL, sequence_on_day = NULL
          WHERE wo_no = ${kitWoNo} AND completed_at IS NULL AND outside_process_code IS NULL
            AND planned_on IS NOT NULL
          RETURNING id
        `.pipe(Effect.orDie);
        if (planned.length > 0) yield* plan(kitWoNo);
      });

      /**
       * The days a job's machine steps still to do would go on worked back from its due date
       * afresh, whatever days they have now (`replanWorksOrder` with no start day). Only locked
       * dates stay, and bound the steps around them. Saves nothing.
       */
      const afresh = (woNo: number) => compute({ woNo, afresh: true }, false);

      return { suggest, accept, plan, planAfterParts, afresh };
    }),
  },
) {
  static readonly layer = Layer.effect(PlanSuggestions, PlanSuggestions.make);
}
