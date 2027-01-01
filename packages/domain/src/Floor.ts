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
import { ItemNo } from "./ItemNumber.ts";
import { JobBoard } from "./JobBoard.ts";
import { JobHold, JobStep, ProductionBooking, WorksOrderStatus } from "./Production.ts";
import { JobSample } from "./Spec.ts";

/**
 * The shop floor: a tablet at each machine shows the machine's jobs for the day and keeps
 * setup, run and downtime timers (go-live questionnaire P2, P3, X3).
 *
 * A timer is a server record, so any tablet opened on the machine shows the one running. One
 * runs on a machine at a time, except that operations whose code is flagged multi-op (WIPm003)
 * are timed together: several run at once while every one of them is multi-op. Stopping it makes an ordinary production booking: its hours
 * go to setup, run or down hours, and stopping a run also takes the good and scrap
 * quantities. Every booking rule applies (docs/departures.md, "Booking rules" and
 * "Shop-floor timers").
 *
 * A setup or run timer can be paused (a break, lunch) and resumed: paused time is not booked.
 * It can also be stopped for now without a booking, which frees the machine and keeps its time
 * for the operation: the next timer stopped on the operation books it with its own.
 *
 * The operator on a timer is the signed-in account's: each Microsoft 365 account can be
 * linked to one `operator` code, by the office or by the operator the first time. An
 * account with no link says who is running the machine each time.
 */

const FloorMachineCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

export const TimerKind = Schema.Literals(["setup", "run", "down"]);
export type TimerKind = typeof TimerKind.Type;

/** Why a timer was paused. Optional. */
export const PauseReason = Schema.Literals(["break", "lunch", "other_job", "waiting", "other"]);
export type PauseReason = typeof PauseReason.Type;

/** Somebody working a run beside its operator. */
export const TimerHelper = Schema.Struct({ code: Schema.String, name: Schema.String });
export type TimerHelper = typeof TimerHelper.Type;

/** The most people who can be put on a run beside its operator. */
export const MAX_TIMER_HELPERS = 6;

/** A timer on a machine: on it while `stoppedAt` is null, and paused while `pausedAt` is set. */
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
  /** The reason in words. */
  downtimeReason: Schema.NullOr(Schema.String),
  startedAt: Schema.Date,
  stoppedAt: Schema.NullOr(Schema.Date),
  /**
   * Seconds on the clock when this was read, by the server's time, less any time paused: what
   * stopping it would book. Screens count on from it while it is not paused, so a tablet whose
   * own clock is wrong still shows the right time.
   */
  elapsedSeconds: Schema.Number,
  /** Seconds it has been paused in all, the pause going on included, when this was read. */
  pausedSeconds: Schema.Number,
  /** When the pause going on began; null when it is not paused. */
  pausedAt: Schema.NullOr(Schema.Date),
  pauseReason: Schema.NullOr(PauseReason),
  /** Stopped for now: its time waits to be booked with the operation's next timer. */
  held: Schema.Boolean,
  /** The booking it became when it stopped; null if it was discarded or too short to book. */
  bookingId: Schema.NullOr(RowId),
  discarded: Schema.Boolean,
  /** Its operation is multi-op (WIPm003): other multi-op timers can run beside it. */
  multiOp: Schema.Boolean,
  /** Who works it with the operator: a record, with no hours or cost of their own. */
  helpers: Schema.Array(TimerHelper),
}) {}

/** A job operation as the machine's tablet shows it. */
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
  /** The sample the job makes; null (or absent) for every other job. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  /** Why the job is on hold, so it can't be started; null (or absent) when it is not. */
  hold: Schema.optionalKey(Schema.NullOr(JobHold)),
  /** The job is rush. */
  rush: Schema.optionalKey(Schema.Boolean),
  /** Its order line has shipped in full (`WorksOrderSummary.shippedInFull`): listed last. */
  shippedInFull: Schema.optionalKey(Schema.Boolean),
  /** With `shippedInFull`: the line was closed before all of it shipped. */
  orderClosedShort: Schema.optionalKey(Schema.Boolean),
  /** The job's earlier operation still to do, if any. */
  previousMachineCode: Schema.NullOr(Schema.String),
  /**
   * Where the job goes after this step: the next step's machine, "outwork" when a supplier
   * does it, null on the last step.
   */
  nextMachineCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The item the job makes (its notes for next time and files hang on it); null for none. */
  specNo: Schema.optionalKey(Schema.NullOr(ItemNo)),
  /** The item's flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
  /** Its place in the job's route, and whether it is the one to run. */
  step: Schema.optionalKey(JobStep),
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** The die the item is cut with; empty when it is not die-cut or names none. */
  dieRef: Schema.String,
  /** The print plate; empty when it names none. */
  printRef: Schema.String,
  /** Its print colours, in print order. */
  colours: Schema.Array(Schema.String),
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /** Finishing it completes the job. */
  lastOperation: Schema.Boolean,
  /** The job's board has not been issued, so nothing can be timed or booked yet. */
  boardMissing: Schema.Boolean,
  /**
   * The job sheet has been printed. Until it is, the tablet warns before a timer is started or
   * stopped, and books anyway (the old system refuses; see docs/departures.md).
   */
  jobSheetPrinted: Schema.Boolean,
  /**
   * The job moved to a corrected item and the sheet on the floor is void until it is printed
   * again ("Job sheet printed 12/18/26 is void: item changed to ZZ100.1"); empty otherwise.
   */
  jobSheetVoidNote: Schema.String,
  /**
   * What has reached the step to run (the old system's loaded quantity). At 0 the tablet warns
   * before a timer is started or stopped, and books anyway.
   */
  loadedQty: Schema.Number,
  /** A kit's assembly: booked as a crew from the job, never timed. */
  kitJob: Schema.Boolean,
  /** The work centre does only hand work: booked by crew from the job, never timed. */
  handWork: Schema.Boolean,
  /** The step's operation code says its time is entered by hand (WIPm003): never timed. */
  manualTime: Schema.Boolean,
  /**
   * The step's operation code is multi-op (WIPm003): it can be timed while other multi-op
   * steps are timed on the machine.
   */
  multiOp: Schema.Boolean,
  /**
   * Setup and run time from timers stopped for now on this step, in seconds: not booked yet,
   * it is booked with the next timer stopped on the step.
   */
  heldSetupSeconds: Schema.Number,
  heldRunSeconds: Schema.Number,
  /** The job's board, its stock and where it is; null when its spec names no board. */
  board: Schema.optionalKey(Schema.NullOr(JobBoard)),
}) {}

/** A note for next time: what the operator wants to remember on the item, up to 1,000 characters. */
export const RunNoteText = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1000));

/**
 * A note an operator left on an item for the next time it runs (Trello card 102): on one
 * machine of the item's route, or on the item as a whole when `machineCode` is null. The
 * floor writes them; who wrote one, or the office (`production.edit`), puts it right or
 * removes it.
 */
export class ItemRunNote extends Schema.Class<ItemRunNote>("ItemRunNote")({
  id: RowId,
  specNo: Schema.String,
  /** The machine it is for; null for every machine. */
  machineCode: Schema.NullOr(Schema.String),
  note: Schema.String,
  /** The job it was written on, if any. */
  woNo: Schema.NullOr(Schema.Int),
  /** The operator picked on the tablet when it was written, if any. */
  operatorName: Schema.NullOr(Schema.String),
  /** The name of the account that wrote it. */
  writtenBy: Schema.String,
  writtenAt: Schema.Date,
  /** The last change, and who made it; null when never changed. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.Date),
  /** The signed-in user may change or remove it: they wrote it, or they are the office. */
  canChange: Schema.Boolean,
}) {}

/** How many days a notice shows on the tablets that have not closed it. */
export const FLOOR_NOTICE_DAYS = 7;

/** A notice's words: what the floor must know, trimmed, up to 1,000 characters. */
export const FloorNoticeMessage = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(1000),
);

/**
 * A notice from planning to the shop floor. Every machine's tablet shows it until it is
 * closed there by hand.
 */
export class FloorNotice extends Schema.Class<FloorNotice>("FloorNotice")({
  id: RowId,
  message: Schema.String,
  /** The tablets it is for, by their line's own machine; null for every tablet. */
  machineCodes: Schema.NullOr(Schema.Array(Schema.String)),
  /** The name of who sent it. */
  sentBy: Schema.String,
  sentAt: Schema.Date,
}) {}

/** A tablet that closed a notice: its line, and who was at it. */
export class FloorNoticeRead extends Schema.Class<FloorNoticeRead>("FloorNoticeRead")({
  machineCode: Schema.String,
  /** The name of the account signed in on the tablet. */
  readBy: Schema.String,
  /** The operator picked on the tablet, if any. */
  operatorName: Schema.NullOr(Schema.String),
  readAt: Schema.Date,
}) {}

/** A notice as planning sees it: which tablets have closed it. */
export class FloorNoticeStatus extends Schema.Class<FloorNoticeStatus>("FloorNoticeStatus")({
  ...FloorNotice.fields,
  reads: Schema.Array(FloorNoticeRead),
}) {}

/** One of the machines a tablet looks after. */
export const FloorLineMachine = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
});
export type FloorLineMachine = typeof FloorLineMachine.Type;

/** What the machines of a tablet booked today, by every operator and the office. */
export const FloorOutput = Schema.Struct({
  /** Boxes made: a job with two of its steps here counts once, at the step that made most. */
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** Jobs something was booked on. */
  jobs: Schema.Int,
  /** Steps finished. */
  finished: Schema.Int,
});
export type FloorOutput = typeof FloorOutput.Type;

/**
 * What a machine's tablet shows. A tablet looks after a planning line: the machine the
 * planning board shows and the ones it carries (the Jumbo's small, medium and large), whose
 * jobs it lists together and of which one is timed at a time.
 */
export class FloorMachine extends Schema.Class<FloorMachine>("FloorMachine")({
  /** The line's own machine, whichever of its machines was asked for. */
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** Every machine on the line, its own first; just the one for a machine on its own. */
  machines: Schema.Array(FloorLineMachine),
  today: IsoDate,
  /** The timer running on the machine; the one started first when several run. */
  timer: Schema.NullOr(ProductionTimer),
  /** The job it is timing, planned today or not. */
  timedJob: Schema.NullOr(FloorJob),
  /** Every timer running on the machine, oldest first: more than one only on multi-op steps. */
  timers: Schema.Array(ProductionTimer),
  /** The jobs they are timing, in the same order. */
  timedJobs: Schema.Array(FloorJob),
  /**
   * Operations still to do that are planned for today or an earlier day, in the planning
   * board's order: day, then run order.
   */
  jobs: Schema.Array(FloorJob),
  /** The same for the next two weeks, so the machine can look ahead or start early. */
  upcoming: Schema.Array(FloorJob),
  /** What was booked on the line today. */
  output: FloorOutput,
  /** Notices from planning this tablet has still to close, oldest first. */
  notices: Schema.Array(FloorNotice),
}) {}

/** The operator the signed-in account is linked to; nulls when it is linked to none. */
export class FloorOperator extends Schema.Class<FloorOperator>("FloorOperator")({
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
}) {}

/** An operator code linked to a Microsoft 365 account. */
export class OperatorAccount extends Schema.Class<OperatorAccount>("OperatorAccount")({
  operatorCode: Schema.String,
  operatorName: Schema.String,
  email: Schema.String,
  linkedAt: Schema.Date,
}) {}

/** A timer that was stopped, what it booked, and the one started in its place. */
export class StoppedTimer extends Schema.Class<StoppedTimer>("StoppedTimer")({
  timer: ProductionTimer,
  /** Null when it was too short to book anything. */
  booking: Schema.NullOr(ProductionBooking),
  next: Schema.NullOr(ProductionTimer),
}) {}

// ---------------------------------------------------------------------------------------
// Inputs

export const StartTimerInput = Schema.Struct({
  machineCode: FloorMachineCode,
  /** An operation of an open job on this machine. */
  operationId: RowId,
  kind: TimerKind,
  /** Who is running it. Needed only when the signed-in account is linked to no operator. */
  operatorCode: Schema.optionalKey(Code),
  /** Why the machine stands (`downtime_reason`); downtime only. Optional. */
  downtimeReasonCode: Schema.optionalKey(Code),
});
export type StartTimerInput = typeof StartTimerInput.Type;

/** Everybody working the timer beside its operator; an empty list takes them all off. */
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
  /** Only with a scrap quantity. Optional. */
  wasteReasonCode: Schema.optionalKey(Code),
  /** As on `bookProduction`: omitted, the last operation completes once its quantity is made. */
  completeOperation: Schema.optionalKey(Schema.Boolean),
  /** When it really stopped, if earlier than now. */
  stoppedAt: Schema.optionalKey(Schema.Date),
  /**
   * How long it really ran, for a clock left running: it stops where it had counted this many
   * minutes (pauses left out), which is what is booked. Never more than it counted. A `next`
   * timer still starts at `stoppedAt`, so the time between is nobody's.
   */
  workedMinutes: Schema.optionalKey(NonNegative.check(atMost("minutes"))),
  notes: Schema.optionalKey(Schema.String),
  /**
   * Start another timer on the same operation the moment this one stops: setup to run, run to
   * downtime and back. Keeps the operation open. For the same operator, unless `operatorCode`
   * names who takes over (a shift change): an account linked to an operator can name only itself.
   */
  next: Schema.optionalKey(
    Schema.Struct({
      kind: TimerKind,
      operatorCode: Schema.optionalKey(Code),
      downtimeReasonCode: Schema.optionalKey(Code),
    }),
  ),
  /** A retried request with the same key returns what the first one did. */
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
  /** When it really stopped, if earlier than now. */
  stoppedAt: Schema.optionalKey(Schema.Date),
  /** A retried request with the same key returns what the first one did. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type HoldTimerInput = typeof HoldTimerInput.Type;

/** The `entity` of the refusal a start over time already counted meets: a question, not a no. */
export const BOOKED_TIME = "BookedTime";

/** Put a running timer right; omitted fields keep their value. */
export const UpdateTimerInput = Schema.Struct({
  timerId: RowId,
  kind: Schema.optionalKey(TimerKind),
  operatorCode: Schema.optionalKey(Code),
  /** Cleared by itself when the timer is no longer downtime. */
  downtimeReasonCode: Schema.optionalKey(Schema.NullOr(Code)),
  startedAt: Schema.optionalKey(Schema.Date),
  /**
   * Somebody was told the new start lies over time already counted on the machine, and it is
   * right. Without it such a start is refused (`InvalidState` of `BOOKED_TIME`).
   */
  overBooked: Schema.optionalKey(Schema.Boolean),
});
export type UpdateTimerInput = typeof UpdateTimerInput.Type;

// ---------------------------------------------------------------------------------------
// The group

export class FloorRpcs extends RpcGroup.make(
  /** The operator the signed-in account is linked to. */
  Rpc.make("floorOperator", { success: FloorOperator }),
  /** Link the signed-in account to an operator; the office changes it afterwards. */
  Rpc.make("linkMyOperator", {
    payload: { operatorCode: Code },
    success: FloorOperator,
    error: Schema.Union([InvalidState, UnknownReference]),
  }),
  Rpc.make("listOperatorAccounts", { success: Schema.Array(OperatorAccount) }),
  /** Link an operator to a staff account, or unlink it (`email: null`). */
  Rpc.make("setOperatorAccount", {
    payload: { operatorCode: Code, email: Schema.NullOr(StaffEmail) },
    success: Schema.Array(OperatorAccount),
    error: Schema.Union([InvalidState, UnknownReference]),
  }),
  Rpc.make("floorMachine", {
    payload: { machineCode: FloorMachineCode },
    success: FloorMachine,
    error: NotFound,
  }),
  /** A job by its number (scanned from the job sheet), on this machine. */
  Rpc.make("floorJob", {
    payload: { machineCode: FloorMachineCode, woNo: PositiveInt },
    success: FloorJob,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Every timer on a machine now, paused ones included, for the office screens. */
  Rpc.make("runningTimers", { success: Schema.Array(ProductionTimer) }),
  /** Refused when the machine has a timer running or the job could not be booked. */
  Rpc.make("startTimer", {
    payload: StartTimerInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Stop a timer and book it, with any time held on its operation. Stopping a paused timer
   * ends its pause there. When the booking is refused the timer keeps running.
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
  /** Say who else works a running timer. They stay on when a count or downtime starts its next. */
  Rpc.make("setTimerHelpers", {
    payload: SetTimerHelpersInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /** Pause a setup or run timer: the clock stops counting until it is resumed. */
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
  /**
   * Stop a setup or run timer for now: nothing is booked, the machine is free, and its time
   * (less pauses) is booked with the next timer stopped on the same operation.
   */
  Rpc.make("holdTimer", {
    payload: HoldTimerInput,
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Notices from planning still showing on the floor, newest first. */
  Rpc.make("floorNotices", { success: Schema.Array(FloorNoticeStatus) }),
  /** Send a notice to every machine's tablet, or to the tablets of the machines given. */
  Rpc.make("sendFloorNotice", {
    payload: {
      message: FloorNoticeMessage,
      /** Any machine of each line it is for; omit for every tablet. */
      machineCodes: Schema.optionalKey(
        Schema.Array(FloorMachineCode).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
      ),
    },
    success: FloorNoticeStatus,
    error: NotFound,
  }),
  /** Take a notice off every tablet that has not closed it. */
  Rpc.make("withdrawFloorNotice", {
    payload: { noticeId: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  /** A tablet closes a notice for its line, saying who is running it if anyone said. */
  Rpc.make("closeFloorNotice", {
    payload: {
      noticeId: RowId,
      machineCode: FloorMachineCode,
      operatorCode: Schema.optionalKey(Code),
    },
    success: Schema.Void,
    error: Schema.Union([NotFound, UnknownReference]),
  }),
  /** Stop a timer and throw its time away: nothing is booked. */
  Rpc.make("discardTimer", {
    payload: { timerId: RowId },
    success: ProductionTimer,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * The operator's own run order for today (Trello card 102): the line's operations still to
   * do planned for today or behind, in the order given. Behind ones on the list move to today,
   * since the tablet runs them today. Operations of the day left out keep their order after them; other
   * days are the planner's. The planning board shows the new order.
   */
  Rpc.make("reorderFloorJobs", {
    payload: {
      machineCode: FloorMachineCode,
      operationIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    },
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Notes for next time on an item, this machine's and the whole item's, newest first. */
  Rpc.make("itemRunNotes", {
    payload: { specNo: ItemNo },
    success: Schema.Array(ItemRunNote),
    error: NotFound,
  }),
  Rpc.make("addItemRunNote", {
    payload: {
      specNo: ItemNo,
      /** Omit for a note on the whole item. */
      machineCode: Schema.optionalKey(FloorMachineCode),
      note: RunNoteText,
      woNo: Schema.optionalKey(PositiveInt),
      /** The operator picked on the tablet, when the account is linked to none. */
      operatorCode: Schema.optionalKey(Code),
    },
    success: ItemRunNote,
    error: Schema.Union([NotFound, UnknownReference]),
  }),
  /** Put a note right: who wrote it, or the office. */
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
