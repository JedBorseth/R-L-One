import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  atMost,
  Code,
  FlagIds,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  PieceCount,
  PositiveInt,
  RowId,
  StaffEmail,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { MachineCode } from "./Estimating.ts";
import { ItemNo } from "./ItemNumber.ts";
import { JobBoard } from "./JobBoard.ts";
import { JobHold, JobStep, ProductionBooking, WorksOrderStatus } from "./Production.ts";
import { JobSample } from "./Spec.ts";

/**
 * The shop floor: a tablet at each machine shows the day's jobs and keeps setup, run and downtime
 * timers (go-live questionnaire P2, P3, X3). A timer is a server record, so any tablet on the
 * machine shows it. One runs on a machine at a time, except that multi-op operations (WIPm003) are
 * timed together. Stopping it makes an ordinary production booking, under every booking rule
 * (docs/departures.md, "Booking rules" and "Shop-floor timers"). Paused time is not booked. A timer
 * stopped for now frees the machine and keeps its time for the next timer stopped on the operation.
 * The operator is the one the signed-in account is linked to; an account with no link says who is
 * running the machine each time.
 */

export const TimerKind = Schema.Literals(["setup", "run", "down"]);
export type TimerKind = typeof TimerKind.Type;

export const PauseReason = Schema.Literals(["break", "lunch", "other_job", "waiting", "other"]);
export type PauseReason = typeof PauseReason.Type;

export const TimerHelper = Schema.Struct({ code: Schema.String, name: Schema.String });

export const MAX_TIMER_HELPERS = 6;

/** On its machine while `stoppedAt` is null, and paused while `pausedAt` is set. */
export class ProductionTimer extends Schema.Class<ProductionTimer>("ProductionTimer")({
  id: RowId,
  machineCode: Schema.String,
  machineDescription: Schema.String,
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  partNo: Schema.String,
  customerName: Schema.NullOr(Schema.String),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  kind: TimerKind,
  operatorCode: Schema.String,
  operatorName: Schema.String,
  downtimeReasonCode: Schema.NullOr(Schema.String),
  downtimeReason: Schema.NullOr(Schema.String),
  startedAt: Schema.Date,
  stoppedAt: Schema.NullOr(Schema.Date),
  /**
   * By the server's time when this was read, less any time paused: what stopping it would book.
   * Screens count on from it, so a tablet whose own clock is wrong still shows the right time.
   */
  elapsedSeconds: Schema.Number,
  /** In all when this was read, the pause going on included. */
  pausedSeconds: Schema.Number,
  /** Of the pause going on; null when it is not paused. */
  pausedAt: Schema.NullOr(Schema.Date),
  pauseReason: Schema.NullOr(PauseReason),
  /** Stopped for now: its time waits to be booked with the operation's next timer. */
  held: Schema.Boolean,
  /** Null if it was discarded or too short to book. */
  bookingId: Schema.NullOr(RowId),
  discarded: Schema.Boolean,
  /** Other multi-op timers can run beside it (WIPm003). */
  multiOp: Schema.Boolean,
  /** A record only, with no hours or cost of their own. */
  helpers: Schema.Array(TimerHelper),
}) {}

export class FloorJob extends Schema.Class<FloorJob>("FloorJob")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  /** Null when nobody planned it (a job picked by its number). */
  plannedOn: Schema.NullOr(IsoDate),
  sequenceOnDay: Schema.NullOr(Schema.Int),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  scrappedQty: Schema.Number,
  remainingQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  setupMinutes: Schema.Int,
  /** Blanks per hour. */
  runSpeed: Schema.Number,
  jobStatus: WorksOrderStatus,
  jobDueOn: IsoDate,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  /** Null (or absent) unless the job makes a sample. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  /** It can't be started; null (or absent) when it is not on hold. */
  hold: Schema.optionalKey(Schema.NullOr(JobHold)),
  rush: Schema.optionalKey(Schema.Boolean),
  /** Its order line has (`WorksOrderSummary.shippedInFull`): listed last. */
  shippedInFull: Schema.optionalKey(Schema.Boolean),
  /** The line was closed before all of it shipped. */
  orderClosedShort: Schema.optionalKey(Schema.Boolean),
  /** The job's earlier operation still to do, if any. */
  previousMachineCode: Schema.NullOr(Schema.String),
  /** "outwork" when a supplier does the next step, null on the last. */
  nextMachineCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Its notes for next time and files hang on it; null for none. */
  specNo: Schema.optionalKey(Schema.NullOr(ItemNo)),
  /** Setup > Item flags. */
  flagIds: Schema.optionalKey(FlagIds),
  /** Its place in the job's route, and whether it is the one to run. */
  step: Schema.optionalKey(JobStep),
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** Empty when it is not die-cut or names none. */
  dieRef: Schema.String,
  printRef: Schema.String,
  colours: Schema.Array(Schema.String),
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /** Finishing it completes the job. */
  lastOperation: Schema.Boolean,
  /** Not issued yet, so nothing can be timed or booked. */
  boardMissing: Schema.Boolean,
  /**
   * Until it is, the tablet warns before a timer is started or stopped, and books anyway (the old
   * system refuses; see docs/departures.md).
   */
  jobSheetPrinted: Schema.Boolean,
  /**
   * The job moved to a corrected item, so the sheet is void until it is printed again ("Job sheet
   * printed 12/18/26 is void: item changed to ZZ100.1"); empty otherwise.
   */
  jobSheetVoidNote: Schema.String,
  /**
   * What has reached the step to run (the old system's loaded quantity). At 0 the tablet warns as
   * above.
   */
  loadedQty: Schema.Number,
  /** A kit's assembly: booked by crew from the job, never timed. */
  kitJob: Schema.Boolean,
  /** The work centre does only hand work: as `kitJob`. */
  handWork: Schema.Boolean,
  /** Its operation code says time is entered by hand (WIPm003): never timed. */
  manualTime: Schema.Boolean,
  /** As `ProductionTimer.multiOp`. */
  multiOp: Schema.Boolean,
  /** From timers stopped for now on this step: booked with the next one stopped on it. */
  heldSetupSeconds: Schema.Number,
  heldRunSeconds: Schema.Number,
  /** Null when its spec names no board. */
  board: Schema.optionalKey(Schema.NullOr(JobBoard)),
}) {}

/** What the operator wants to remember on the item. */
export const RunNoteText = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1000));

/**
 * For the next time the item runs (Trello card 102). The floor writes them; who wrote one, or the
 * office (`production.edit`), changes or removes it.
 */
export class ItemRunNote extends Schema.Class<ItemRunNote>("ItemRunNote")({
  id: RowId,
  specNo: Schema.String,
  /** Null for the item as a whole. */
  machineCode: Schema.NullOr(Schema.String),
  note: Schema.String,
  /** The job it was written on, if any. */
  woNo: Schema.NullOr(Schema.Int),
  operatorName: Schema.NullOr(Schema.String),
  /** The account's name. */
  writtenBy: Schema.String,
  writtenAt: Schema.Date,
  /** Null when never changed. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.Date),
  /** They wrote it, or they are the office. */
  canChange: Schema.Boolean,
}) {}

/** On the tablets that have not closed it. */
export const FLOOR_NOTICE_DAYS = 7;

export const FloorNoticeMessage = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(1000),
);

/** From planning. Every machine's tablet shows it until it is closed there by hand. */
export class FloorNotice extends Schema.Class<FloorNotice>("FloorNotice")({
  id: RowId,
  message: Schema.String,
  /** By their line's own machine; null for every tablet. */
  machineCodes: Schema.NullOr(Schema.Array(Schema.String)),
  sentBy: Schema.String,
  sentAt: Schema.Date,
}) {}

export class FloorNoticeRead extends Schema.Class<FloorNoticeRead>("FloorNoticeRead")({
  machineCode: Schema.String,
  readBy: Schema.String,
  /** Picked on the tablet, if any. */
  operatorName: Schema.NullOr(Schema.String),
  readAt: Schema.Date,
}) {}

/** As planning sees it: which tablets have closed it. */
export class FloorNoticeStatus extends Schema.Class<FloorNoticeStatus>("FloorNoticeStatus")({
  ...FloorNotice.fields,
  reads: Schema.Array(FloorNoticeRead),
}) {}

export const FloorLineMachine = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
});
export type FloorLineMachine = typeof FloorLineMachine.Type;

export const FloorOutput = Schema.Struct({
  /** A job with two of its steps here counts once, at the step that made most. */
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  jobs: Schema.Int,
  finished: Schema.Int,
});

/**
 * A tablet looks after a planning line: the machine the planning board shows and the ones it
 * carries (the Jumbo's small, medium and large), whose jobs it lists together and of which one is
 * timed at a time.
 */
export class FloorMachine extends Schema.Class<FloorMachine>("FloorMachine")({
  /** The line's own, whichever of its machines was asked for. */
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** Its own first. */
  machines: Schema.Array(FloorLineMachine),
  today: IsoDate,
  /** The one started first when several run. */
  timer: Schema.NullOr(ProductionTimer),
  /** Planned today or not. */
  timedJob: Schema.NullOr(FloorJob),
  /** Oldest first: more than one only on multi-op steps. */
  timers: Schema.Array(ProductionTimer),
  /** In the same order. */
  timedJobs: Schema.Array(FloorJob),
  /** Planned for today or earlier and still to do, in the planning board's order. */
  jobs: Schema.Array(FloorJob),
  /** The same for the next two weeks, to look ahead or start early. */
  upcoming: Schema.Array(FloorJob),
  /** On the line today. */
  output: FloorOutput,
  /** Those this tablet has still to close, oldest first. */
  notices: Schema.Array(FloorNotice),
}) {}

/** Nulls when the signed-in account is linked to none. */
export class FloorOperator extends Schema.Class<FloorOperator>("FloorOperator")({
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
}) {}

/** Linked to a Microsoft 365 account. */
export class OperatorAccount extends Schema.Class<OperatorAccount>("OperatorAccount")({
  operatorCode: Schema.String,
  operatorName: Schema.String,
  email: Schema.String,
  linkedAt: Schema.Date,
}) {}

export class StoppedTimer extends Schema.Class<StoppedTimer>("StoppedTimer")({
  timer: ProductionTimer,
  /** Null when it was too short to book anything. */
  booking: Schema.NullOr(ProductionBooking),
  next: Schema.NullOr(ProductionTimer),
}) {}

export const StartTimerInput = Schema.Struct({
  machineCode: MachineCode,
  /** An operation of an open job on this machine. */
  operationId: RowId,
  kind: TimerKind,
  /** Needed only when the signed-in account is linked to no operator. */
  operatorCode: Schema.optionalKey(Code),
  /** `downtime_reason`; downtime only. */
  downtimeReasonCode: Schema.optionalKey(Code),
});
export type StartTimerInput = typeof StartTimerInput.Type;

/** An empty list takes them all off. */
export const SetTimerHelpersInput = Schema.Struct({
  timerId: RowId,
  operatorCodes: Schema.Array(Code).check(Schema.isMaxLength(MAX_TIMER_HELPERS)),
});
export type SetTimerHelpersInput = typeof SetTimerHelpersInput.Type;

export const StopTimerInput = Schema.Struct({
  timerId: RowId,
  /** Required to stop a run (0 when none); refused on setup and downtime. */
  goodQty: Schema.optionalKey(PieceCount),
  scrapQty: Schema.optionalKey(PieceCount),
  /** Only with a scrap quantity. */
  wasteReasonCode: Schema.optionalKey(Code),
  /** As on `bookProduction`: omitted, the last operation completes once its quantity is made. */
  completeOperation: Schema.optionalKey(Schema.Boolean),
  /** When it really stopped, if earlier than now. */
  stoppedAt: Schema.optionalKey(Schema.Date),
  /**
   * For a clock left running: it stops where it had counted this many minutes, which is what is
   * booked. Never more than it counted. A `next` timer still starts at `stoppedAt`, so the time
   * between is nobody's.
   */
  workedMinutes: Schema.optionalKey(NonNegative.check(atMost("minutes"))),
  notes: Schema.optionalKey(Schema.String),
  /**
   * Starts another timer on the same operation the moment this one stops, and keeps the operation
   * open. `operatorCode` names who takes over (a shift change): an account linked to an operator
   * can name only itself.
   */
  next: Schema.optionalKey(
    Schema.Struct({
      kind: TimerKind,
      operatorCode: Schema.optionalKey(Code),
      downtimeReasonCode: Schema.optionalKey(Code),
    }),
  ),
  /** A retry with the same key returns what the first request did. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type StopTimerInput = typeof StopTimerInput.Type;

export const PauseTimerInput = Schema.Struct({
  timerId: RowId,
  reason: Schema.optionalKey(PauseReason),
});
export type PauseTimerInput = typeof PauseTimerInput.Type;

export const HoldTimerInput = Schema.Struct({
  timerId: RowId,
  /** As `StopTimerInput.stoppedAt`. */
  stoppedAt: Schema.optionalKey(Schema.Date),
  /** As `StopTimerInput.idempotencyKey`. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type HoldTimerInput = typeof HoldTimerInput.Type;

/** The `entity` of the refusal a start over time already counted meets: a question, not a no. */
export const BOOKED_TIME = "BookedTime";

/** Omitted fields keep their value. */
export const UpdateTimerInput = Schema.Struct({
  timerId: RowId,
  kind: Schema.optionalKey(TimerKind),
  operatorCode: Schema.optionalKey(Code),
  /** Cleared by itself when the timer is no longer downtime. */
  downtimeReasonCode: Schema.optionalKey(Schema.NullOr(Code)),
  startedAt: Schema.optionalKey(Schema.Date),
  /**
   * Somebody was told the new start lies over time already counted, and it is right. Without it
   * such a start is refused (`InvalidState` of `BOOKED_TIME`).
   */
  overBooked: Schema.optionalKey(Schema.Boolean),
});
export type UpdateTimerInput = typeof UpdateTimerInput.Type;

export class FloorRpcs extends RpcGroup.make(
  Rpc.make("floorOperator", { success: FloorOperator }),
  /** The office changes it afterwards. */
  Rpc.make("linkMyOperator", {
    payload: { operatorCode: Code },
    success: FloorOperator,
    error: Schema.Union([InvalidState, UnknownReference]),
  }),
  Rpc.make("listOperatorAccounts", { success: Schema.Array(OperatorAccount) }),
  /** `email: null` unlinks it. */
  Rpc.make("setOperatorAccount", {
    payload: { operatorCode: Code, email: Schema.NullOr(StaffEmail) },
    success: Schema.Array(OperatorAccount),
    error: Schema.Union([InvalidState, UnknownReference]),
  }),
  Rpc.make("floorMachine", {
    payload: { machineCode: MachineCode },
    success: FloorMachine,
    error: NotFound,
  }),
  /** By its number, scanned from the job sheet. */
  Rpc.make("floorJob", {
    payload: { machineCode: MachineCode, woNo: PositiveInt },
    success: FloorJob,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Paused ones included, for the office screens. */
  Rpc.make("runningTimers", { success: Schema.Array(ProductionTimer) }),
  /** Refused when the machine has a timer running or the job could not be booked. */
  Rpc.make("startTimer", {
    payload: StartTimerInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Books any time held on its operation too. When the booking is refused the timer keeps running.
   */
  Rpc.make("stopTimer", {
    payload: StopTimerInput,
    success: StoppedTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("updateTimer", {
    payload: UpdateTimerInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /** They stay on when a count or downtime starts its next. */
  Rpc.make("setTimerHelpers", {
    payload: SetTimerHelpersInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("pauseTimer", {
    payload: PauseTimerInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("resumeTimer", {
    payload: { timerId: RowId },
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** For now: nothing is booked and the machine is free. */
  Rpc.make("holdTimer", {
    payload: HoldTimerInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Those still showing on the floor, newest first. */
  Rpc.make("floorNotices", { success: Schema.Array(FloorNoticeStatus) }),
  Rpc.make("sendFloorNotice", {
    payload: {
      message: FloorNoticeMessage,
      /** Any machine of each line it is for; omit for every tablet. */
      machineCodes: Schema.optionalKey(
        Schema.Array(MachineCode).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
      ),
    },
    success: FloorNoticeStatus,
    error: NotFound,
  }),
  /** Only from the tablets that have not closed it. */
  Rpc.make("withdrawFloorNotice", {
    payload: { noticeId: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  /** For its line, saying who is running it if anyone said. */
  Rpc.make("closeFloorNotice", {
    payload: {
      noticeId: RowId,
      machineCode: MachineCode,
      operatorCode: Schema.optionalKey(Code),
    },
    success: Schema.Void,
    error: Schema.Union([NotFound, UnknownReference]),
  }),
  Rpc.make("discardTimer", {
    payload: { timerId: RowId },
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * The operator's own run order for today (Trello card 102), for planned steps due today or
   * behind. Behind ones on the list move to today, since the tablet runs them today. Those of the
   * day left out keep their order after them; other days are the planner's.
   */
  Rpc.make("reorderFloorJobs", {
    payload: {
      machineCode: MachineCode,
      operationIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    },
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** This machine's and the whole item's, newest first. */
  Rpc.make("itemRunNotes", {
    payload: { specNo: ItemNo },
    success: Schema.Array(ItemRunNote),
    error: NotFound,
  }),
  Rpc.make("addItemRunNote", {
    payload: {
      specNo: ItemNo,
      /** Omit for a note on the whole item. */
      machineCode: Schema.optionalKey(MachineCode),
      note: RunNoteText,
      woNo: Schema.optionalKey(PositiveInt),
      /** When the account is linked to none. */
      operatorCode: Schema.optionalKey(Code),
    },
    success: ItemRunNote,
    error: Schema.Union([NotFound, UnknownReference]),
  }),
  /** Only who wrote it, or the office. */
  Rpc.make("updateItemRunNote", {
    payload: { id: RowId, note: RunNoteText },
    success: ItemRunNote,
    error: Schema.Union([NotFound, Forbidden]),
  }),
  Rpc.make("deleteItemRunNote", {
    payload: { id: RowId },
    success: Schema.Void,
    error: Schema.Union([NotFound, Forbidden]),
  }),
).middleware(Authentication) {}
