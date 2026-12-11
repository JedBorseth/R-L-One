import {
  type AddJobOperationInput,
  AlreadyExists,
  type CompleteOperationInput,
  type CreateStockWorksOrderInput,
  InvalidState,
  type IsoDate,
  type JobOperation,
  type ListWorksOrdersInput,
  MachineSchedule,
  type MachineScheduleInput,
  NotFound,
  type PlanOperationInput,
  type UnknownReference,
  type UpdateJobOperationInput,
  type UpdateWorksOrderInput,
  ValidationFailed,
  WorksOrder,
  type WorksOrderSummary,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { References } from "../shared/References.ts";
import { Sequences } from "../shared/Sequences.ts";
import { daysBetween, ProductionCalendar } from "./Calendar.ts";
import { BOOK_TO_STOCK, ISSUE_MATERIAL, JobFactory } from "./JobFactory.ts";
import {
  BOOKING_COLUMNS,
  decodeOperations,
  decodeSummaries,
  ESTIMATED_HOURS,
  IS_MACHINE_OP,
  ISSUE_COLUMNS,
  OPERATION_COLUMNS,
  PALLET_COLUMNS,
  REMAINING_QTY,
  WORKS_ORDER_COLUMNS,
  WORKS_ORDER_FROM,
  WORKS_ORDER_JOINS,
} from "./rows.ts";

const decodeWorksOrder = Schema.decodeUnknownEffect(WorksOrder);
const decodeSchedule = Schema.decodeUnknownEffect(MachineSchedule);

const JobRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  partId: Schema.Int,
});
const decodeJobRows = Schema.decodeUnknownEffect(Schema.Array(JobRow));

const OperationLockRow = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  complete: Schema.Boolean,
  jobStatus: Schema.String,
  bookingCount: Schema.Int,
});
const decodeOperationLocks = Schema.decodeUnknownEffect(Schema.Array(OperationLockRow));

const MachineDefaults = Schema.Struct({
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: Schema.Int,
  runSpeed: Schema.Number,
  operators: Schema.Int,
});
const decodeMachineDefaults = Schema.decodeUnknownEffect(Schema.Array(MachineDefaults));

const PlanRow = Schema.Struct({
  id: Schema.Int,
  machineCode: Schema.String,
  plannedOn: Schema.NullOr(Schema.String),
  dateLocked: Schema.Boolean,
});
const decodePlanRows = Schema.decodeUnknownEffect(Schema.Array(PlanRow));

const ScheduleOpRow = Schema.Struct({
  machineCode: Schema.String,
  plannedOn: Schema.String,
  estimatedHours: Schema.Number,
});
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));

const isPseudo = (operationCode: string | null) =>
  operationCode === ISSUE_MATERIAL || operationCode === BOOK_TO_STOCK;

const closed = (status: string) => status === "complete" || status === "cancelled";

/** At most this many days on one machine schedule. */
const MAX_SCHEDULE_DAYS = 92;

export const listLimit = (limit: number | undefined) => Math.min(limit ?? 100, 500);

/**
 * Works orders: reading jobs, editing their routing, manual planning and closing them out.
 * Bookings and material issues live in `BookingService`.
 */
export class WorksOrderRepo extends Context.Service<
  WorksOrderRepo,
  {
    readonly list: (input: ListWorksOrdersInput) => Effect.Effect<ReadonlyArray<WorksOrderSummary>>;
    readonly get: (woNo: number) => Effect.Effect<WorksOrder, NotFound>;
    readonly operation: (id: number) => Effect.Effect<JobOperation, NotFound>;
    readonly createStock: (
      input: CreateStockWorksOrderInput,
    ) => Effect.Effect<WorksOrder, NotFound | ValidationFailed>;
    readonly update: (
      input: UpdateWorksOrderInput,
    ) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    readonly markPrinted: (woNo: number) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    readonly addOperation: (
      input: AddJobOperationInput,
    ) => Effect.Effect<
      JobOperation,
      NotFound | InvalidState | ValidationFailed | AlreadyExists | UnknownReference
    >;
    readonly updateOperation: (
      input: UpdateJobOperationInput,
    ) => Effect.Effect<JobOperation, NotFound | InvalidState | ValidationFailed | UnknownReference>;
    readonly deleteOperation: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly plan: (
      input: PlanOperationInput,
    ) => Effect.Effect<ReadonlyArray<JobOperation>, NotFound | InvalidState>;
    readonly schedule: (
      input: MachineScheduleInput,
    ) => Effect.Effect<MachineSchedule, ValidationFailed>;
    readonly completeOperation: (
      input: CompleteOperationInput,
    ) => Effect.Effect<JobOperation, NotFound | InvalidState>;
    readonly complete: (woNo: number) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
    readonly cancel: (woNo: number) => Effect.Effect<WorksOrder, NotFound | InvalidState>;
  }
>()("rl-one/production/WorksOrderRepo") {
  static readonly layer = Layer.effect(
    WorksOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const calendar = yield* ProductionCalendar;
      const jobs = yield* JobFactory;

      const operationsOf = (woNo: number) =>
        sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o
          WHERE o.wo_no = ${woNo} ORDER BY o.seq
        `.pipe(Effect.flatMap(decodeOperations), Effect.orDie);

      const operation = Effect.fn("WorksOrderRepo.operation")(function* (id: number) {
        const rows = yield* sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o WHERE o.id = ${id}
        `.pipe(Effect.flatMap(decodeOperations), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "JobOperation", key: String(id) });
        return row;
      });

      const get = Effect.fn("WorksOrderRepo.get")(function* (woNo: number) {
        const headers = yield* sql`
          SELECT ${sql.literal(WORKS_ORDER_COLUMNS)} FROM ${sql.literal(WORKS_ORDER_FROM)}
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.orDie);
        const [header] = headers;
        if (!header) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        const operations = yield* sql`
          SELECT ${sql.literal(OPERATION_COLUMNS)} FROM job_operations o
          WHERE o.wo_no = ${woNo} ORDER BY o.seq
        `.pipe(Effect.orDie);
        const bookings = yield* sql`
          SELECT ${sql.literal(BOOKING_COLUMNS)}
          FROM production_bookings b JOIN job_operations o ON o.id = b.job_operation_id
          WHERE o.wo_no = ${woNo} ORDER BY b.booked_at, b.id
        `.pipe(Effect.orDie);
        const materialIssues = yield* sql`
          SELECT ${sql.literal(ISSUE_COLUMNS)}
          FROM material_issues i JOIN parts ip ON ip.id = i.part_id
          WHERE i.wo_no = ${woNo} ORDER BY i.issued_at, i.id
        `.pipe(Effect.orDie);
        const pallets = yield* sql`
          SELECT ${sql.literal(PALLET_COLUMNS)}
          FROM pallets pl JOIN parts pp ON pp.id = pl.part_id
          WHERE pl.id IN (SELECT m.pallet_id FROM stock_movements m
                          WHERE m.type = 'production_receipt'
                            AND m.reference LIKE ${`WO ${woNo} booking %`})
          ORDER BY pl.id
        `.pipe(Effect.orDie);
        return yield* decodeWorksOrder({
          ...header,
          operations,
          bookings,
          materialIssues,
          pallets,
        }).pipe(Effect.orDie);
      });

      const list = Effect.fn("WorksOrderRepo.list")(function* (input: ListWorksOrdersInput) {
        const where = [];
        if (input.status !== undefined) where.push(sql`w.status = ${input.status}`);
        if (input.outstandingOnly) where.push(sql`w.status IN ('open', 'in_progress')`);
        if (input.customerCode !== undefined) where.push(sql`c.code = ${input.customerCode}`);
        if (input.machineCode !== undefined) {
          where.push(sql`EXISTS (SELECT 1 FROM job_operations o WHERE o.wo_no = w.wo_no
                         AND o.machine_code = ${input.machineCode} AND o.completed_at IS NULL)`);
        }
        if (input.dueFrom !== undefined) where.push(sql`w.due_on >= ${input.dueFrom}::date`);
        if (input.dueTo !== undefined) where.push(sql`w.due_on <= ${input.dueTo}::date`);
        if (input.jobSheetPrinted === true) where.push(sql`w.job_sheet_printed_at IS NOT NULL`);
        if (input.jobSheetPrinted === false) where.push(sql`w.job_sheet_printed_at IS NULL`);
        return yield* sql`
          SELECT ${sql.literal(WORKS_ORDER_COLUMNS)} FROM ${sql.literal(WORKS_ORDER_FROM)}
          WHERE ${sql.and(where)}
          ORDER BY w.due_on, w.wo_no
          LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
      });

      /** Lock a job for a write; fails if it does not exist. */
      const lockJob = Effect.fn("WorksOrderRepo.lockJob")(function* (woNo: number) {
        const rows = yield* sql`
          SELECT wo_no AS "woNo", status, quantity::float8 AS quantity, part_id AS "partId"
          FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeJobRows), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        return row;
      });

      const requireOpen = (job: { woNo: number; status: string }) =>
        closed(job.status)
          ? Effect.fail(
              new InvalidState({
                entity: "WorksOrder",
                key: String(job.woNo),
                message: `works order is ${job.status}`,
              }),
            )
          : Effect.void;

      /** Lock an operation and its job for a write. */
      const lockOperation = Effect.fn("WorksOrderRepo.lockOperation")(function* (id: number) {
        const rows = yield* sql`
          SELECT o.id, o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.completed_at IS NOT NULL AS complete,
                 w.status AS "jobStatus",
                 (SELECT count(*) FROM production_bookings b WHERE b.job_operation_id = o.id)::int
                   AS "bookingCount"
          FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
          WHERE o.id = ${id}
          FOR UPDATE OF o, w
        `.pipe(Effect.flatMap(decodeOperationLocks), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "JobOperation", key: String(id) });
        return row;
      });

      const opState = (id: number, message: string) =>
        new InvalidState({ entity: "JobOperation", key: String(id), message });

      const machineDefaults = Effect.fn("WorksOrderRepo.machineDefaults")(function* (code: string) {
        const rows = yield* sql`
          SELECT operation_code AS "operationCode", setup_minutes AS "setupMinutes",
                 run_speed::float8 AS "runSpeed", operators
          FROM machines WHERE code = ${code}
        `.pipe(Effect.flatMap(decodeMachineDefaults), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "Machine", key: code });
        return row;
      });

      const createStock = Effect.fn("WorksOrderRepo.createStock")(function* (
        input: CreateStockWorksOrderInput,
      ) {
        const woNo = yield* Effect.gen(function* () {
          const parts = yield* sql<{ kind: string }>`
            SELECT kind FROM parts WHERE id = ${input.partId}
          `;
          const [part] = parts;
          if (!part) return yield* new NotFound({ entity: "Part", key: String(input.partId) });
          if (part.kind !== "finished") {
            return yield* new ValidationFailed({
              message: "a works order needs a finished part (a spec version)",
            });
          }
          const woNo = yield* sequences.next("sales_order");
          yield* jobs.create({
            woNo,
            salesOrderLineId: null,
            partId: input.partId,
            quantity: input.quantity,
            dueOn: input.dueOn,
            jobNotes: input.jobNotes,
            specialRequirements: input.specialRequirements,
          });
          return woNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      const update = Effect.fn("WorksOrderRepo.update")(function* (input: UpdateWorksOrderInput) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(input.woNo);
          yield* requireOpen(job);
          const patch: Record<string, unknown> = {};
          if (input.jobNotes !== undefined) patch.job_notes = input.jobNotes;
          if (input.specialRequirements !== undefined) {
            patch.special_requirements = input.specialRequirements;
          }
          if (input.quantity !== undefined) patch.quantity = input.quantity;
          if (input.dueOn !== undefined) patch.due_on = input.dueOn;
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE works_orders SET ${sql.update(patch)} WHERE wo_no = ${job.woNo}`;
          }
          if (input.quantity !== undefined) {
            yield* sql`
              UPDATE job_operations SET planned_qty = ${input.quantity}
              WHERE wo_no = ${job.woNo} AND completed_at IS NULL
            `;
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.woNo));
      });

      const markPrinted = Effect.fn("WorksOrderRepo.markPrinted")(function* (woNo: number) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(woNo);
          if (job.status === "cancelled") yield* requireOpen(job);
          yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${woNo}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      const addOperation = Effect.fn("WorksOrderRepo.addOperation")(function* (
        input: AddJobOperationInput,
      ) {
        const id = yield* Effect.gen(function* () {
          const job = yield* lockJob(input.woNo);
          yield* requireOpen(job);
          if (isPseudo(input.machineCode)) {
            return yield* new ValidationFailed({
              message: "ISM and BTS are added with the job, not by hand",
            });
          }
          const machine = yield* machineDefaults(input.machineCode);
          yield* references.check("operationCode", "operation_code", input.operationCode);
          const ops = yield* operationsOf(job.woNo);
          if (ops.some((o) => o.seq === input.seq)) {
            return yield* new AlreadyExists({
              entity: "JobOperation",
              key: `${job.woNo}/${input.seq}`,
            });
          }
          const ism = ops.find((o) => o.operationCode === ISSUE_MATERIAL);
          const bts = ops.find((o) => o.operationCode === BOOK_TO_STOCK);
          if ((ism && input.seq < ism.seq) || (bts && input.seq > bts.seq)) {
            return yield* new ValidationFailed({
              message: "an operation goes between ISM and BTS",
            });
          }
          if (ops.some((o) => o.seq > input.seq && o.bookingCount > 0)) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(job.woNo),
              message: "a later operation already has bookings",
            });
          }
          const plannedOn =
            input.plannedOn === undefined
              ? null
              : yield* calendar.nextWorkingDay(input.machineCode, input.plannedOn);
          const rows = yield* sql<{ id: number }>`
            INSERT INTO job_operations ${sql.insert({
              wo_no: job.woNo,
              seq: input.seq,
              machine_code: input.machineCode,
              operation_code:
                input.operationCode === undefined ? machine.operationCode : input.operationCode,
              setup_minutes: input.setupMinutes ?? machine.setupMinutes,
              run_speed: input.runSpeed ?? machine.runSpeed,
              operators: input.operators ?? machine.operators,
              planned_qty: job.quantity,
              planned_on: plannedOn,
            })}
            RETURNING id
          `;
          return rows[0]!.id;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(operation(id));
      });

      const updateOperation = Effect.fn("WorksOrderRepo.updateOperation")(function* (
        input: UpdateJobOperationInput,
      ) {
        yield* Effect.gen(function* () {
          const op = yield* lockOperation(input.operationId);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          const patch: Record<string, unknown> = {};
          if (input.machineCode !== undefined && input.machineCode !== op.machineCode) {
            if (isPseudo(op.operationCode)) {
              return yield* opState(op.id, "ISM and BTS cannot move to a machine");
            }
            if (isPseudo(input.machineCode)) {
              return yield* new ValidationFailed({ message: "ISM and BTS are not machines" });
            }
            if (op.bookingCount > 0) {
              return yield* opState(op.id, "an operation with bookings cannot change machine");
            }
            // A move takes the new machine's standards unless the request says otherwise.
            const machine = yield* machineDefaults(input.machineCode);
            patch.machine_code = input.machineCode;
            patch.operation_code = machine.operationCode;
            patch.setup_minutes = machine.setupMinutes;
            patch.run_speed = machine.runSpeed;
            patch.operators = machine.operators;
          }
          if (input.operationCode !== undefined) {
            if (isPseudo(op.operationCode) || isPseudo(input.operationCode)) {
              return yield* opState(op.id, "the ISM and BTS operation codes are fixed");
            }
            yield* references.check("operationCode", "operation_code", input.operationCode);
            patch.operation_code = input.operationCode;
          }
          if (input.setupMinutes !== undefined) patch.setup_minutes = input.setupMinutes;
          if (input.runSpeed !== undefined) patch.run_speed = input.runSpeed;
          if (input.operators !== undefined) patch.operators = input.operators;
          if (input.plannedQty !== undefined) patch.planned_qty = input.plannedQty;
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${op.id}`;
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(operation(input.operationId));
      });

      const deleteOperation = Effect.fn("WorksOrderRepo.deleteOperation")(function* (id: number) {
        yield* Effect.gen(function* () {
          const op = yield* lockOperation(id);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (isPseudo(op.operationCode)) {
            return yield* opState(id, "ISM and BTS cannot be deleted");
          }
          if (op.bookingCount > 0) {
            return yield* opState(id, "an operation with bookings cannot be deleted");
          }
          if (op.complete) return yield* opState(id, "operation is complete");
          yield* sql`DELETE FROM job_operations WHERE id = ${id}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const plan = Effect.fn("WorksOrderRepo.plan")(function* (input: PlanOperationInput) {
        const woNo = yield* Effect.gen(function* () {
          const op = yield* lockOperation(input.operationId);
          yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          if (op.complete) return yield* opState(op.id, "operation is complete");
          const plannedOn = yield* calendar.nextWorkingDay(op.machineCode, input.plannedOn);
          const patch: Record<string, unknown> = { planned_on: plannedOn };
          if (input.sequenceOnDay !== undefined) patch.sequence_on_day = input.sequenceOnDay;
          if (input.lock !== undefined) patch.date_locked = input.lock;
          yield* sql`UPDATE job_operations SET ${sql.update(patch)} WHERE id = ${op.id}`;

          if (input.pushLater ?? true) {
            const later = yield* sql`
              SELECT o.id, o.machine_code AS "machineCode", o.planned_on::text AS "plannedOn",
                     o.date_locked AS "dateLocked"
              FROM job_operations o
              WHERE o.wo_no = ${op.woNo} AND o.seq > ${op.seq} AND o.completed_at IS NULL
                AND ${sql.literal(IS_MACHINE_OP)}
              ORDER BY o.seq
              FOR UPDATE
            `.pipe(Effect.flatMap(decodePlanRows));
            let previous: IsoDate = plannedOn;
            for (const next of later) {
              if (next.dateLocked || next.plannedOn === null) continue;
              if (next.plannedOn < previous) {
                const moved = yield* calendar.nextWorkingDay(next.machineCode, previous, {
                  after: true,
                });
                yield* sql`UPDATE job_operations SET planned_on = ${moved} WHERE id = ${next.id}`;
                previous = moved;
              } else {
                previous = next.plannedOn as IsoDate;
              }
            }
          }
          return op.woNo;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* operationsOf(woNo);
      });

      const schedule = Effect.fn("WorksOrderRepo.schedule")(function* (
        input: MachineScheduleInput,
      ) {
        const span = daysBetween(input.from, input.to);
        if (span < 0) return yield* new ValidationFailed({ message: "`to` is before `from`" });
        if (span > MAX_SCHEDULE_DAYS) {
          return yield* new ValidationFailed({
            message: `a schedule covers at most ${MAX_SCHEDULE_DAYS} days`,
          });
        }
        if (input.machineCode !== undefined) {
          const found =
            yield* sql`SELECT code FROM machines WHERE code = ${input.machineCode}`.pipe(
              Effect.flatMap(decodeCodes),
              Effect.orDie,
            );
          if (found.length === 0) {
            return yield* new ValidationFailed({ message: `unknown machine ${input.machineCode}` });
          }
        }
        const where = [
          sql`o.planned_on BETWEEN ${input.from}::date AND ${input.to}::date`,
          sql`w.status <> 'cancelled'`,
        ];
        if (!input.includeComplete) {
          where.push(sql`o.completed_at IS NULL AND w.status <> 'complete'`);
        }
        if (input.machineCode !== undefined) where.push(sql`o.machine_code = ${input.machineCode}`);
        const operations = yield* sql`
          SELECT o.id AS "operationId", o.wo_no AS "woNo", o.seq, o.machine_code AS "machineCode",
                 o.operation_code AS "operationCode", o.planned_on::text AS "plannedOn",
                 o.sequence_on_day AS "sequenceOnDay", o.date_locked AS "dateLocked",
                 o.planned_qty::float8 AS "plannedQty", o.booked_qty::float8 AS "bookedQty",
                 ${sql.literal(REMAINING_QTY)} AS "remainingQty",
                 ${sql.literal(ESTIMATED_HOURS)} AS "estimatedHours",
                 o.completed_at AS "completedAt", w.status AS "jobStatus",
                 w.due_on::text AS "jobDueOn", o.planned_on > w.due_on AS late,
                 l.order_no AS "orderNo", l.line_no AS "lineNo", c.code AS "customerCode",
                 c.name AS "customerName", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description
          FROM job_operations o
          JOIN works_orders w ON w.wo_no = o.wo_no
          ${sql.literal(WORKS_ORDER_JOINS)}
          WHERE ${sql.and(where)}
          ORDER BY o.machine_code, o.planned_on, o.sequence_on_day NULLS LAST, o.wo_no, o.seq
        `.pipe(Effect.orDie);
        const loads = yield* Schema.decodeUnknownEffect(Schema.Array(ScheduleOpRow))(
          operations,
        ).pipe(Effect.orDie);

        const machines =
          input.machineCode !== undefined
            ? [input.machineCode]
            : yield* sql`
                SELECT code FROM machines
                WHERE (active AND coalesce(operation_code, '') NOT IN ('ISM', 'BTS'))
                   OR code IN (SELECT machine_code FROM job_operations
                               WHERE planned_on BETWEEN ${input.from}::date AND ${input.to}::date)
                ORDER BY code
              `.pipe(
                Effect.flatMap(decodeCodes),
                Effect.map((rows) => rows.map((r) => r.code)),
                Effect.orDie,
              );
        const days = [];
        for (const machineCode of machines) {
          const capacity = yield* calendar.hours(machineCode, input.from, input.to);
          for (const [day, capacityHours] of capacity) {
            const onDay = loads.filter((o) => o.machineCode === machineCode && o.plannedOn === day);
            days.push({
              machineCode,
              day,
              operationCount: onDay.length,
              plannedHours: onDay.reduce((sum, o) => sum + o.estimatedHours, 0),
              capacityHours,
            });
          }
        }
        return yield* decodeSchedule({
          from: input.from,
          to: input.to,
          operations,
          days,
        }).pipe(Effect.orDie);
      });

      const completeOperation = Effect.fn("WorksOrderRepo.completeOperation")(function* (
        input: CompleteOperationInput,
      ) {
        yield* Effect.gen(function* () {
          const op = yield* lockOperation(input.operationId);
          if (op.jobStatus === "cancelled") {
            yield* requireOpen({ woNo: op.woNo, status: op.jobStatus });
          }
          if (input.complete ?? true) {
            yield* sql`
              UPDATE job_operations SET completed_at = coalesce(completed_at, now())
              WHERE id = ${op.id}
            `;
          } else {
            if (op.jobStatus === "complete") {
              return yield* opState(op.id, "the works order is complete");
            }
            yield* sql`UPDATE job_operations SET completed_at = NULL WHERE id = ${op.id}`;
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(operation(input.operationId));
      });

      const complete = Effect.fn("WorksOrderRepo.complete")(function* (woNo: number) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(woNo);
          if (job.status === "complete") return;
          yield* requireOpen(job);
          yield* sql`
            UPDATE works_orders SET status = 'complete', completed_at = now() WHERE wo_no = ${woNo}
          `;
          yield* sql`
            UPDATE job_operations SET completed_at = coalesce(completed_at, now())
            WHERE wo_no = ${woNo}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(woNo));
      });

      const cancel = Effect.fn("WorksOrderRepo.cancel")(function* (woNo: number) {
        yield* Effect.gen(function* () {
          const job = yield* lockJob(woNo);
          if (job.status === "cancelled") return;
          yield* requireOpen(job);
          const counts = yield* sql`
            SELECT ((SELECT count(*) FROM production_bookings b
                     JOIN job_operations o ON o.id = b.job_operation_id WHERE o.wo_no = ${woNo})
                  + (SELECT count(*) FROM material_issues i WHERE i.wo_no = ${woNo}))::float8 AS n
          `.pipe(Effect.flatMap(decodeCount));
          if ((counts[0]?.n ?? 0) > 0) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(woNo),
              message: "a works order with bookings or material issued cannot be cancelled",
            });
          }
          yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${woNo}`;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* Effect.orDie(get(woNo));
      });

      return WorksOrderRepo.of({
        list,
        get,
        operation,
        createStock,
        update,
        markPrinted,
        addOperation,
        updateOperation,
        deleteOperation,
        plan,
        schedule,
        completeOperation,
        complete,
        cancel,
      });
    }),
  );
}
