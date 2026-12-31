import {
  BUSINESS_TIME_ZONE,
  type CurrentUser,
  type HoldTimerInput,
  InvalidState,
  NotFound,
  type PauseTimerInput,
  type ProductionBooking,
  type ProductionTimer,
  type SetTimerHelpersInput,
  type StartTimerInput,
  StoppedTimer,
  type StopTimerInput,
  TimerKind,
  type UnknownReference,
  type UpdateTimerInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BookingService } from "../production/BookingService.ts";
import { MANUAL_TIME, MULTI_OP } from "../production/operationFlags.ts";
import { HAND_WORK } from "../production/rows.ts";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { FloorRepo } from "./FloorRepo.ts";
import { OperatorAccounts } from "./OperatorAccounts.ts";
import { netSecondsOf } from "./timerSql.ts";

const TimerRow = Schema.Struct({
  id: Schema.Int,
  machineCode: Schema.String,
  operationId: Schema.Int,
  kind: TimerKind,
  operatorCode: Schema.String,
  downtimeReasonCode: Schema.NullOr(Schema.String),
  startedAt: Schema.Date,
  stoppedAt: Schema.NullOr(Schema.Date),
  bookingId: Schema.NullOr(Schema.Int),
  stopKey: Schema.NullOr(Schema.String),
  multiOp: Schema.Boolean,
  helperCodes: Schema.Array(Schema.String),
  held: Schema.Boolean,
  /** When the pause going on began; null when it is not paused. */
  pausedAt: Schema.NullOr(Schema.Date),
  /** When it was first paused; null when it never was. */
  firstPausedAt: Schema.NullOr(Schema.Date),
  /** The database's clock, which started the timer. */
  now: Schema.Date,
});
type TimerRow = typeof TimerRow.Type;
const decodeTimerRows = Schema.decodeUnknownEffect(Schema.Array(TimerRow));
const decodeTimes = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      kind: TimerKind,
      seconds: Schema.Number,
      operatorCode: Schema.String,
      stoppedAt: Schema.Date,
      /** The plant's day it stopped on. */
      stoppedOn: Schema.String,
    }),
  ),
);
const decodePauses = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ startedAt: Schema.Date, endedAt: Schema.NullOr(Schema.Date) })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeSteps = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      woNo: Schema.Int,
      machineCode: Schema.String,
      kitJob: Schema.Boolean,
      handWork: Schema.Boolean,
      manualTime: Schema.Boolean,
      multiOp: Schema.Boolean,
      operationCode: Schema.NullOr(Schema.String),
    }),
  ),
);

/**
 * Where a clock started at `startedAt` had counted `seconds`, its pauses (oldest first) left
 * out: `stoppedAt` when it had not counted that much by then.
 */
export const countedUntil = (
  startedAt: Date,
  pauses: ReadonlyArray<{ readonly startedAt: Date; readonly endedAt: Date | null }>,
  seconds: number,
  stoppedAt: Date,
): Date => {
  let from = startedAt.getTime();
  let left = seconds * 1000;
  for (const pause of pauses) {
    const ran = Math.max(0, pause.startedAt.getTime() - from);
    if (left <= ran) break;
    left -= ran;
    from = Math.max(from, (pause.endedAt ?? stoppedAt).getTime());
  }
  return new Date(Math.min(from + left, stoppedAt.getTime()));
};

/** Booked hours carry two decimals, so a timer under 18 seconds has no time to book. */
const hoursOf = (seconds: number) => Math.round(seconds / 36) / 100;

/**
 * The timers on the shop floor. Starting one writes a record; stopping it books its hours
 * (and a run's quantities) through `BookingService`, in one transaction, so a refused booking
 * leaves the timer running and nothing is lost. A timer's hours are its time less its pauses,
 * by the database's clock, with the time held on its operation by its operator's timers stopped
 * for now that day. Time held by another operator, or on another day, is booked on its own, to
 * whoever ran it and when.
 */
export class TimerService extends Context.Service<
  TimerService,
  {
    readonly start: (
      input: StartTimerInput,
    ) => Effect.Effect<
      ProductionTimer,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly stop: (
      input: StopTimerInput,
    ) => Effect.Effect<
      StoppedTimer,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly update: (
      input: UpdateTimerInput,
    ) => Effect.Effect<
      ProductionTimer,
      NotFound | InvalidState | ValidationFailed | UnknownReference
    >;
    readonly setHelpers: (
      input: SetTimerHelpersInput,
    ) => Effect.Effect<
      ProductionTimer,
      NotFound | InvalidState | ValidationFailed | UnknownReference
    >;
    readonly discard: (
      id: number,
    ) => Effect.Effect<ProductionTimer, NotFound | InvalidState, CurrentUser>;
    readonly pause: (
      input: PauseTimerInput,
    ) => Effect.Effect<ProductionTimer, NotFound | InvalidState, CurrentUser>;
    readonly resume: (
      id: number,
    ) => Effect.Effect<ProductionTimer, NotFound | InvalidState, CurrentUser>;
    /** Stop for now: no booking; its time waits for the operation's next stopped timer. */
    readonly hold: (
      input: HoldTimerInput,
    ) => Effect.Effect<ProductionTimer, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/floor/TimerService") {
  static readonly layer = Layer.effect(
    TimerService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const bookings = yield* BookingService;
      const accounts = yield* OperatorAccounts;
      const floor = yield* FloorRepo;

      const timerState = (id: number, message: string) =>
        new InvalidState({ entity: "ProductionTimer", key: String(id), message });

      const lockTimer = Effect.fn("TimerService.lockTimer")(function* (id: number) {
        const [row] = yield* sql`
          SELECT id, machine_code AS "machineCode", job_operation_id AS "operationId", kind,
                 operator_code AS "operatorCode", downtime_reason_code AS "downtimeReasonCode",
                 started_at AS "startedAt", stopped_at AS "stoppedAt", booking_id AS "bookingId",
                 stop_key AS "stopKey", multi_op AS "multiOp",
                 helper_codes AS "helperCodes", held,
                 (SELECT p.started_at FROM production_timer_pauses p
                  WHERE p.timer_id = t.id AND p.ended_at IS NULL) AS "pausedAt",
                 (SELECT min(p.started_at) FROM production_timer_pauses p
                  WHERE p.timer_id = t.id) AS "firstPausedAt",
                 clock_timestamp() AS now
          FROM production_timers t WHERE id = ${id} FOR UPDATE OF t
        `.pipe(Effect.flatMap(decodeTimerRows), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "ProductionTimer", key: String(id) });
        return row;
      });

      const lockRunning = Effect.fn("TimerService.lockRunning")(function* (id: number) {
        const row = yield* lockTimer(id);
        if (row.stoppedAt !== null) {
          return yield* timerState(id, "the timer has already been stopped");
        }
        return row;
      });

      const requireDowntime = (kind: TimerKind, reason: string | null | undefined) =>
        reason != null && kind !== "down"
          ? Effect.fail(
              new ValidationFailed({ message: "only a downtime timer has a downtime reason" }),
            )
          : Effect.void;

      /** The signed-in account's operator, or the one named when it is linked to none. */
      const resolveOperator = Effect.fn("TimerService.resolveOperator")(function* (
        given: string | undefined,
      ) {
        const mine = yield* accounts.mine;
        if (mine.operatorCode !== null) {
          if (given !== undefined && given !== mine.operatorCode) {
            return yield* new ValidationFailed({
              message: `you are signed in as ${mine.operatorName}; sign in with the operator's own account`,
            });
          }
          return mine.operatorCode;
        }
        if (given === undefined) {
          return yield* new ValidationFailed({
            message: "say who is running the machine: this account is not linked to an operator",
          });
        }
        yield* references.check("operatorCode", "operator", given);
        return given;
      });

      const insertTimer = Effect.fn("TimerService.insertTimer")(function* (timer: {
        readonly machineCode: string;
        readonly operationId: number;
        readonly kind: TimerKind;
        readonly operatorCode: string;
        readonly downtimeReasonCode: string | undefined;
        /** Now, unless it takes over from a timer that stopped earlier. */
        readonly startedAt?: Date;
        /** Its operation is multi-op: other multi-op timers may run beside it. */
        readonly multiOp: boolean;
        /** Who works it with the operator. */
        readonly helperCodes?: ReadonlyArray<string>;
      }) {
        const rows = yield* sql`
          INSERT INTO production_timers ${sql.insert({
            machine_code: timer.machineCode,
            job_operation_id: timer.operationId,
            kind: timer.kind,
            operator_code: timer.operatorCode,
            downtime_reason_code: timer.downtimeReasonCode ?? null,
            multi_op: timer.multiOp,
            helper_codes: [...(timer.helperCodes ?? [])],
            started_by: yield* actorId,
            ...(timer.startedAt ? { started_at: timer.startedAt } : {}),
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return rows[0]!.id;
      });

      /** When a timer stops: now, or earlier when it is said to have stopped then. */
      const stopTime = Effect.fn("TimerService.stopTime")(function* (
        timer: TimerRow,
        given: Date | undefined,
      ) {
        // A tablet a few seconds ahead of the server has not stopped in the future.
        const stoppedAt = given === undefined || given > timer.now ? timer.now : given;
        if (stoppedAt < timer.startedAt) {
          return yield* new ValidationFailed({ message: "the timer stopped before it started" });
        }
        return stoppedAt;
      });

      /** Takes a timer off the machine at `stoppedAt`, ending its pause there if it has one. */
      const close = Effect.fn("TimerService.close")(function* (
        timer: TimerRow,
        stoppedAt: Date,
        options: { readonly held: boolean; readonly key: string | undefined },
      ) {
        const actor = yield* actorId;
        yield* sql`
          UPDATE production_timers
          SET stopped_at = greatest(${stoppedAt}, started_at), stopped_by = ${actor},
              stop_key = ${options.key ?? null}, held = ${options.held}
          WHERE id = ${timer.id}
        `;
        yield* sql`
          UPDATE production_timer_pauses p
          SET ended_at = greatest(p.started_at, t.stopped_at), resumed_by = ${actor}
          FROM production_timers t
          WHERE t.id = p.timer_id AND p.timer_id = ${timer.id} AND p.ended_at IS NULL
        `;
      });

      /** A job on hold is not started, or taken up again, until the office releases it. */
      const requireNotHeld = Effect.fn("TimerService.requireNotHeld")(function* (
        operationId: number,
      ) {
        const [held] = yield* sql<{ woNo: number; reason: string }>`
          SELECT w.wo_no AS "woNo", w.hold_reason AS reason
          FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
          WHERE o.id = ${operationId} AND w.held_at IS NOT NULL
        `;
        if (held === undefined) return;
        return yield* new InvalidState({
          entity: "WorksOrder",
          key: String(held.woNo),
          message: `job is on hold: ${held.reason}`,
        });
      });

      const start = Effect.fn("TimerService.start")(function* (input: StartTimerInput) {
        yield* requireDowntime(input.kind, input.downtimeReasonCode);
        const operatorCode = yield* resolveOperator(input.operatorCode);
        yield* references.check("downtimeReasonCode", "downtime_reason", input.downtimeReasonCode);
        const id = yield* Effect.gen(function* () {
          // A planning line is one machine on the floor (the Jumbo's three sizes). Starts on
          // it queue up on the line's own row, so two tablets cannot both start one.
          const line = yield* floor.line(input.machineCode);
          yield* sql`SELECT code FROM machines WHERE code = ${line.code} FOR NO KEY UPDATE`;
          yield* bookings.requireBookable(input.operationId);
          yield* requireNotHeld(input.operationId);
          const [step] = yield* sql`
            SELECT o.wo_no AS "woNo", o.machine_code AS "machineCode",
                   EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = o.wo_no)
                     AS "kitJob",
                   ${sql.literal(HAND_WORK)} AS "handWork",
                   ${sql.literal(MANUAL_TIME())} AS "manualTime",
                   ${sql.literal(MULTI_OP())} AS "multiOp",
                   o.operation_code AS "operationCode"
            FROM job_operations o WHERE o.id = ${input.operationId}
          `.pipe(Effect.flatMap(decodeSteps), Effect.orDie);
          // Several timers run on a machine only while every one is on a multi-op step.
          const running = yield* floor.runningOn(line);
          const same = running.find((t) => t.operationId === input.operationId);
          const state = (t: ProductionTimer) => (t.pausedAt === null ? "running" : "paused");
          if (same) {
            return yield* timerState(
              same.id,
              `a timer is already ${state(same)} on job ${same.woNo} (${same.operatorName})`,
            );
          }
          const blocking = running.find((t) => !t.multiOp || !step!.multiOp);
          if (blocking) {
            return yield* timerState(
              blocking.id,
              `a timer is already ${state(blocking)} on ${line.code} for job ${blocking.woNo} (${blocking.operatorName})${
                blocking.multiOp && !step!.multiOp
                  ? `; only multi-op steps are timed beside it`
                  : ""
              }`,
            );
          }
          if (!line.machines.some((m) => m.code === step!.machineCode)) {
            return yield* new InvalidState({
              entity: "JobOperation",
              key: String(input.operationId),
              message: `that step runs on ${step!.machineCode}, not ${line.code}`,
            });
          }
          if (step!.kitJob) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(step!.woNo),
              message: "kits are assembled by a crew and booked on the job's page, not timed",
            });
          }
          if (step!.handWork) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(step!.woNo),
              message: "hand work is booked by crew on the job's page, not timed",
            });
          }
          if (step!.manualTime) {
            return yield* new InvalidState({
              entity: "JobOperation",
              key: String(input.operationId),
              message: `time on ${step!.operationCode} operations is entered by hand on the job's page, not timed`,
            });
          }
          // Timed on the step's own machine, so its hours cost at that machine's rates.
          return yield* insertTimer({
            machineCode: step!.machineCode,
            operationId: input.operationId,
            kind: input.kind,
            operatorCode,
            downtimeReasonCode: input.downtimeReasonCode,
            multiOp: step!.multiOp,
          });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(id));
      });

      /** A booking by id, for a retried stop. */
      const bookingOf = (operationId: number, id: number | null) =>
        id === null
          ? Effect.succeed(null)
          : bookings
              .list({ operationId, limit: 500 })
              .pipe(Effect.map((rows) => rows.find((b) => b.id === id) ?? null));

      const stop = Effect.fn("TimerService.stop")(function* (input: StopTimerInput) {
        const done = yield* Effect.gen(function* () {
          const timer = yield* lockTimer(input.timerId);
          if (timer.stoppedAt !== null) {
            if (input.idempotencyKey === undefined || timer.stopKey !== input.idempotencyKey) {
              return yield* timerState(timer.id, "the timer has already been stopped");
            }
            const booking: ProductionBooking | null = yield* bookingOf(
              timer.operationId,
              timer.bookingId,
            );
            const running = yield* floor.runningOn(
              yield* Effect.orDie(floor.line(timer.machineCode)),
            );
            return {
              booking,
              nextId: running.find((t) => t.operationId === timer.operationId)?.id ?? null,
            };
          }

          const scrapQty = input.scrapQty ?? 0;
          if (timer.kind === "run") {
            if (input.goodQty === undefined) {
              return yield* new ValidationFailed({
                message: "enter the good quantity (0 if there is none)",
              });
            }
          } else if ((input.goodQty ?? 0) > 0 || scrapQty > 0) {
            return yield* new ValidationFailed({
              message: "only a run has a good and scrap quantity",
            });
          }
          if (input.next) {
            yield* requireDowntime(input.next.kind, input.next.downtimeReasonCode);
            yield* references.check(
              "downtimeReasonCode",
              "downtime_reason",
              input.next.downtimeReasonCode,
            );
            if (input.completeOperation) {
              return yield* new ValidationFailed({
                message: "finish the job or start another timer on it, not both",
              });
            }
          }
          // Handed over: the next timer is whoever takes the machine on.
          const nextOperator =
            input.next?.operatorCode === undefined
              ? timer.operatorCode
              : yield* resolveOperator(input.next.operatorCode);
          const pressedAt = yield* stopTime(timer, input.stoppedAt);
          // A clock left running stops where it had counted what it really ran.
          const stoppedAt =
            input.workedMinutes === undefined
              ? pressedAt
              : countedUntil(
                  timer.startedAt,
                  yield* sql`
                    SELECT started_at AS "startedAt", ended_at AS "endedAt"
                    FROM production_timer_pauses WHERE timer_id = ${timer.id} ORDER BY started_at, id
                  `.pipe(Effect.flatMap(decodePauses), Effect.orDie),
                  input.workedMinutes * 60,
                  pressedAt,
                );
          const goodQty = input.goodQty ?? 0;
          // Stopped first: completing the job below must not find this timer still running.
          yield* close(timer, stoppedAt, { held: false, key: input.idempotencyKey });
          // Its own time, and what timers stopped for now left on the operation.
          const times = yield* sql`
            SELECT t.id, t.kind, ${sql.literal(netSecondsOf("t"))} AS seconds,
                   t.operator_code AS "operatorCode", t.stopped_at AS "stoppedAt",
                   (t.stopped_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date::text AS "stoppedOn"
            FROM production_timers t
            WHERE t.id = ${timer.id}
               OR (t.job_operation_id = ${timer.operationId} AND t.held AND t.booking_id IS NULL)
            ORDER BY t.id
            FOR UPDATE OF t
          `.pipe(Effect.flatMap(decodeTimes), Effect.orDie);
          const hoursIn = (rows: typeof times, kind: TimerKind) =>
            hoursOf(rows.reduce((sum, t) => (t.kind === kind ? sum + t.seconds : sum), 0));
          // The last shift's time is its own operator's, on the day they ran it.
          const own = times.find((t) => t.id === timer.id)!;
          const shiftOf = (t: (typeof times)[number]) => `${t.operatorCode} ${t.stoppedOn}`;
          const mine = times.filter((t) => shiftOf(t) === shiftOf(own));
          const others = [...new Set(times.map(shiftOf))].filter((key) => key !== shiftOf(own));
          for (const key of others) {
            const shift = times.filter((t) => shiftOf(t) === key);
            const setupHours = hoursIn(shift, "setup");
            const runHours = hoursIn(shift, "run");
            if (setupHours + runHours <= 0) {
              // Too short to book by itself: it goes with this stop, as it always has.
              mine.push(...shift);
              continue;
            }
            const last = shift.at(-1)!;
            const booked = yield* bookings.book({
              operationId: timer.operationId,
              operatorCode: last.operatorCode,
              goodQty: 0,
              setupHours,
              runHours,
              bookedAt: last.stoppedAt,
              completeOperation: false,
              idempotencyKey: `timer:${last.id}`,
              notes: "Stopped for now",
            });
            yield* sql`
              UPDATE production_timers SET booking_id = ${booked.id}
              WHERE id IN ${sql.in(shift.map((t) => t.id))}
            `;
          }
          const hours: Record<TimerKind, number> = {
            setup: hoursIn(mine, "setup"),
            run: hoursIn(mine, "run"),
            down: hoursIn(mine, "down"),
          };
          const hoursFor = (kind: TimerKind, key: string) =>
            timer.kind === kind || hours[kind] > 0 ? { [key]: hours[kind] } : {};
          const nothing =
            hours.setup <= 0 &&
            hours.run <= 0 &&
            hours.down <= 0 &&
            goodQty <= 0 &&
            scrapQty <= 0 &&
            input.completeOperation !== true;
          const booking = nothing
            ? null
            : yield* bookings.book({
                operationId: timer.operationId,
                operatorCode: timer.operatorCode,
                goodQty,
                bookedAt: stoppedAt,
                idempotencyKey: `timer:${timer.id}`,
                ...(scrapQty > 0 ? { scrapQty } : {}),
                ...(input.wasteReasonCode !== undefined
                  ? { wasteReasonCode: input.wasteReasonCode }
                  : {}),
                ...hoursFor("setup", "setupHours"),
                ...hoursFor("run", "runHours"),
                ...hoursFor("down", "downHours"),
                ...(timer.kind === "down" && hours.down > 0 && timer.downtimeReasonCode !== null
                  ? { downtimeReasonCode: timer.downtimeReasonCode }
                  : {}),
                // Carrying on keeps the operation open even if its quantity is made.
                ...(input.next
                  ? { completeOperation: false }
                  : input.completeOperation !== undefined
                    ? { completeOperation: input.completeOperation }
                    : {}),
                ...(input.notes !== undefined ? { notes: input.notes } : {}),
              });
          if (booking !== null) {
            yield* sql`
              UPDATE production_timers SET booking_id = ${booking.id}
              WHERE id IN ${sql.in(mine.map((t) => t.id))}
            `;
          }
          // Read again once its timers point at it: they hold who else worked it.
          const booked =
            booking === null || timer.helperCodes.length === 0
              ? booking
              : yield* bookingOf(timer.operationId, booking.id);
          if (!input.next) return { booking: booked, nextId: null };
          yield* bookings.requireBookable(timer.operationId);
          // A count added to a run, or downtime, carries on what was running before the hold; a
          // setup does not go on to a run.
          if (input.next.kind !== "down" && input.next.kind !== timer.kind) {
            yield* requireNotHeld(timer.operationId);
          }
          const nextId = yield* insertTimer({
            machineCode: timer.machineCode,
            operationId: timer.operationId,
            kind: input.next.kind,
            operatorCode: nextOperator,
            downtimeReasonCode: input.next.downtimeReasonCode,
            startedAt: pressedAt,
            multiOp: timer.multiOp,
            // Whoever takes over is no longer helping; the rest stay on.
            helperCodes: timer.helperCodes.filter((code) => code !== nextOperator),
          });
          return { booking: booked, nextId };
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return new StoppedTimer({
          timer: yield* Effect.orDie(floor.timer(input.timerId)),
          booking: done.booking,
          next: done.nextId === null ? null : yield* Effect.orDie(floor.timer(done.nextId)),
        });
      });

      const update = Effect.fn("TimerService.update")(function* (input: UpdateTimerInput) {
        yield* references.checkAll([
          ["operatorCode", "operator", input.operatorCode],
          ["downtimeReasonCode", "downtime_reason", input.downtimeReasonCode],
        ]);
        yield* Effect.gen(function* () {
          const timer = yield* lockRunning(input.timerId);
          const kind = input.kind ?? timer.kind;
          yield* requireDowntime(kind, input.downtimeReasonCode);
          if (input.startedAt !== undefined && input.startedAt > timer.now) {
            return yield* new ValidationFailed({ message: "a timer cannot start in the future" });
          }
          if (
            input.startedAt !== undefined &&
            timer.firstPausedAt !== null &&
            input.startedAt > timer.firstPausedAt
          ) {
            return yield* new ValidationFailed({
              message: "the timer was paused before then, so it started earlier",
            });
          }
          if (kind === "down" && timer.pausedAt !== null) {
            return yield* timerState(timer.id, "resume the timer before making it downtime");
          }
          const reason =
            kind !== "down"
              ? null
              : input.downtimeReasonCode === undefined
                ? timer.downtimeReasonCode
                : input.downtimeReasonCode;
          yield* sql`
            UPDATE production_timers
            SET kind = ${kind}, operator_code = ${input.operatorCode ?? timer.operatorCode},
                downtime_reason_code = ${reason},
                started_at = ${input.startedAt ?? timer.startedAt}
            WHERE id = ${timer.id}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(input.timerId));
      });

      const setHelpers = Effect.fn("TimerService.setHelpers")(function* (
        input: SetTimerHelpersInput,
      ) {
        const codes = [...new Set(input.operatorCodes)];
        for (const code of codes) yield* references.check("operatorCode", "operator", code);
        yield* Effect.gen(function* () {
          const timer = yield* lockRunning(input.timerId);
          if (codes.some((code) => code === timer.operatorCode)) {
            return yield* new ValidationFailed({ message: "the operator is already on this job" });
          }
          yield* sql`
            UPDATE production_timers SET helper_codes = ${codes} WHERE id = ${timer.id}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(input.timerId));
      });

      const discard = Effect.fn("TimerService.discard")(function* (id: number) {
        yield* Effect.gen(function* () {
          const timer = yield* lockRunning(id);
          yield* close(timer, timer.now, { held: false, key: undefined });
          yield* sql`UPDATE production_timers SET discarded = true WHERE id = ${timer.id}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(id));
      });

      const pause = Effect.fn("TimerService.pause")(function* (input: PauseTimerInput) {
        yield* Effect.gen(function* () {
          const timer = yield* lockRunning(input.timerId);
          if (timer.kind === "down") {
            return yield* timerState(
              timer.id,
              "downtime counts for as long as the machine is down; stop it instead",
            );
          }
          if (timer.pausedAt !== null) {
            return yield* timerState(timer.id, "the timer is already paused");
          }
          yield* sql`
            INSERT INTO production_timer_pauses ${sql.insert({
              timer_id: timer.id,
              started_at: timer.now < timer.startedAt ? timer.startedAt : timer.now,
              reason: input.reason ?? null,
              paused_by: yield* actorId,
            })}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(input.timerId));
      });

      const resume = Effect.fn("TimerService.resume")(function* (id: number) {
        yield* Effect.gen(function* () {
          const timer = yield* lockRunning(id);
          if (timer.pausedAt === null) return yield* timerState(id, "the timer is not paused");
          yield* requireNotHeld(timer.operationId);
          yield* sql`
            UPDATE production_timer_pauses
            SET ended_at = greatest(${timer.now}, started_at), resumed_by = ${yield* actorId}
            WHERE timer_id = ${id} AND ended_at IS NULL
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(id));
      });

      const hold = Effect.fn("TimerService.hold")(function* (input: HoldTimerInput) {
        yield* Effect.gen(function* () {
          const timer = yield* lockTimer(input.timerId);
          if (timer.stoppedAt !== null) {
            // A retry of the same press is told it worked.
            if (
              timer.held &&
              input.idempotencyKey !== undefined &&
              timer.stopKey === input.idempotencyKey
            ) {
              return;
            }
            return yield* timerState(timer.id, "the timer has already been stopped");
          }
          if (timer.kind === "down") {
            return yield* timerState(
              timer.id,
              "downtime is stopped and booked, not kept for later",
            );
          }
          const stoppedAt = yield* stopTime(timer, input.stoppedAt);
          yield* close(timer, stoppedAt, { held: true, key: input.idempotencyKey });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(floor.timer(input.timerId));
      });

      return TimerService.of({ start, stop, update, setHelpers, discard, pause, resume, hold });
    }),
  );
}
