import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { InvalidState, IsoDate, NotFound, RowId } from "./Common.ts";
import { EtaPart } from "./ExpectedDelivery.ts";
import { TimerKind } from "./Floor.ts";
import { JobBoard } from "./JobBoard.ts";

/**
 * Sheet requests and the Forklift screen (Trello card 1mJYpwWj, from Mike): an operator asks the
 * forklift driver for the next load with one tap on the machine's tablet, and the driver sees
 * every request, what each machine is running and what is next, on a tablet on the forklift.
 *
 * Off until a manager turns it on, planning line by planning line (Setup › Machines): while a
 * line is off its tablet shows nothing new. Every time (asked, taken, delivered) is kept, so the
 * wait per machine can be measured.
 *
 * Docs: docs/sheet-requests.md. Help: skills/rl-one/help/production/forklift.md.
 */

const MachineCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

/**
 * What a request is for: `sheets` (board for a job's first step), `work` (what the machine
 * before has made, for a later step), or one of the other trips a machine needs.
 */
export const SheetRequestKind = Schema.Literals([
  "sheets",
  "work",
  "pallet_pickup",
  "empty_pallets",
  "scrap",
]);
export type SheetRequestKind = typeof SheetRequestKind.Type;

export const SHEET_REQUEST_KIND_LABELS: Record<SheetRequestKind, string> = {
  sheets: "Sheets",
  work: "Work from the machine before",
  pallet_pickup: "Pick up finished pallets",
  empty_pallets: "Empty pallets",
  scrap: "Scrap removal",
};

/** Requested, then On the way once a driver has pressed Got it, then Delivered; or Cancelled. */
export const SheetRequestStatus = Schema.Literals([
  "requested",
  "on_the_way",
  "delivered",
  "cancelled",
]);
export type SheetRequestStatus = typeof SheetRequestStatus.Type;

export const SHEET_REQUEST_STATUS_LABELS: Record<SheetRequestStatus, string> = {
  requested: "Requested",
  on_the_way: "On the way",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/** When the machine needs it: now, or in 15 or 30 minutes. */
export const SheetRequestLead = Schema.Literals([0, 15, 30]);
export type SheetRequestLead = typeof SheetRequestLead.Type;

export class SheetRequest extends Schema.Class<SheetRequest>("SheetRequest")({
  id: RowId,
  kind: SheetRequestKind,
  /** The planning line's own machine: the tablet that asked. */
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** The step's own machine, on a line of several (the Jumbo's sizes); else the line's. */
  stepMachineCode: Schema.NullOr(Schema.String),
  operationId: Schema.NullOr(RowId),
  woNo: Schema.NullOr(Schema.Int),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  /** The item's flags (Setup › Item flags). */
  flagIds: Schema.Array(RowId),
  /**
   * Sheets (or, for work, pieces) for what was left to run on the step when it was asked, from
   * the counts booked: a guide. Null for the other trips.
   */
  quantity: Schema.NullOr(Schema.Number),
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** The board grade, e.g. "ECT 32"; empty when none. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** For work: the machine it comes from. */
  fromMachineCode: Schema.NullOr(Schema.String),
  status: SheetRequestStatus,
  requestedByName: Schema.String,
  requestedAt: Schema.Date,
  neededAt: Schema.Date,
  /** The driver who pressed Got it. */
  takenByName: Schema.NullOr(Schema.String),
  takenAt: Schema.NullOr(Schema.Date),
  deliveredByName: Schema.NullOr(Schema.String),
  deliveredAt: Schema.NullOr(Schema.Date),
  cancelledByName: Schema.NullOr(Schema.String),
  cancelledAt: Schema.NullOr(Schema.Date),
}) {}

/** A machine's tablet: whether its line takes requests, and its requests of today. */
export class MachineSheetRequests extends Schema.Class<MachineSheetRequests>(
  "MachineSheetRequests",
)({
  machineCode: Schema.String,
  /** The line takes requests: its tablet shows the Request button. */
  on: Schema.Boolean,
  /** Open requests, and those delivered or cancelled today, newest first. */
  requests: Schema.Array(SheetRequest),
}) {}

/** A planning line and whether its tablet takes requests, for Setup › Machines. */
export class SheetRequestMachine extends Schema.Class<SheetRequestMachine>("SheetRequestMachine")({
  machineCode: Schema.String,
  description: Schema.String,
  on: Schema.Boolean,
  turnedOnAt: Schema.NullOr(Schema.Date),
  turnedOnByName: Schema.NullOr(Schema.String),
}) {}

/** When the job's board on order is expected (Purchasing › Expected deliveries). */
export const BoardEta = Schema.Struct({
  etaOn: IsoDate,
  etaPart: Schema.NullOr(EtaPart),
  /** The supplier has confirmed it. */
  confirmed: Schema.Boolean,
  poNo: RowId,
});
export type BoardEta = typeof BoardEta.Type;

/** A job step as the forklift driver sees it: no prices. */
export class ForkliftJob extends Schema.Class<ForkliftJob>("ForkliftJob")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  /** The step's own machine. */
  machineCode: Schema.String,
  plannedOn: Schema.NullOr(IsoDate),
  sequenceOnDay: Schema.NullOr(Schema.Int),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  /** Left to run on the step by the counts booked: a guide. */
  remainingQty: Schema.Number,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  flagIds: Schema.Array(RowId),
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** Sheets for what is left to run, from the job's board; null when it has none. */
  sheetsNeeded: Schema.NullOr(Schema.Int),
  /** The in-house machine of the step before, when this is a later step: it needs that work. */
  fromMachineCode: Schema.NullOr(Schema.String),
  /** The job's board and where it stands; null when its item names none. */
  board: Schema.NullOr(JobBoard),
  /** When the board still on order is expected; null when none is on order. */
  boardEta: Schema.NullOr(BoardEta),
  /** The last load delivered to the machine for this step; null before any. */
  deliveredAt: Schema.NullOr(Schema.Date),
}) {}

/** A timer running on a line, and the job it is timing. */
export const ForkliftRunning = Schema.Struct({
  kind: TimerKind,
  startedAt: Schema.Date,
  paused: Schema.Boolean,
  operatorName: Schema.String,
  job: ForkliftJob,
});
export type ForkliftRunning = typeof ForkliftRunning.Type;

/** A planning line on the Forklift screen. */
export class ForkliftMachine extends Schema.Class<ForkliftMachine>("ForkliftMachine")({
  machineCode: Schema.String,
  description: Schema.String,
  /** Its tablet takes requests. */
  requestsOn: Schema.Boolean,
  running: Schema.Array(ForkliftRunning),
  /**
   * What runs next, in the tablet's run order (day, then run order), the running steps left
   * out: up to five, two weeks ahead at most.
   */
  next: Schema.Array(ForkliftJob),
}) {}

/** Everything on the Forklift screen. */
export class ForkliftBoard extends Schema.Class<ForkliftBoard>("ForkliftBoard")({
  today: IsoDate,
  /** Open requests, and those delivered or cancelled in the last two hours. */
  requests: Schema.Array(SheetRequest),
  /** Lines with something running or planned, and every line that takes requests. */
  machines: Schema.Array(ForkliftMachine),
}) {}

export const RequestSheetsInput = Schema.Struct({
  /** Any machine of the line. */
  machineCode: MachineCode,
  /**
   * `load`: the next load for the step, sheets on its first step and the work of the machine
   * before on a later one (the server decides which). The rest need no job.
   */
  what: Schema.Literals(["load", "pallet_pickup", "empty_pallets", "scrap"]),
  /** The step it is for; required for a load. */
  operationId: Schema.optionalKey(RowId),
  inMinutes: SheetRequestLead,
});
export type RequestSheetsInput = typeof RequestSheetsInput.Type;

export class SheetRequestRpcs extends RpcGroup.make(
  /** A machine's tablet: whether its line takes requests, and its requests of today. */
  Rpc.make("machineSheetRequests", {
    payload: { machineCode: MachineCode },
    success: MachineSheetRequests,
    error: NotFound,
  }),
  /**
   * Ask the forklift for a load or another trip. Refused while the line is off, for a step that
   * is not on the line, and while the same thing for the same step is still waiting for a
   * driver (another load can be asked for once it is on the way: part loads).
   */
  Rpc.make("requestSheets", {
    payload: RequestSheetsInput,
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The operator calls it off; refused once delivered. */
  Rpc.make("cancelSheetRequest", {
    payload: { requestId: RowId },
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The Forklift screen. */
  Rpc.make("forkliftBoard", { success: ForkliftBoard }),
  /** A driver's Got it: the request is on the way, and shows who took it. */
  Rpc.make("takeSheetRequest", {
    payload: { requestId: RowId },
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Delivered to the machine; the operator's tablet shows it. */
  Rpc.make("deliverSheetRequest", {
    payload: { requestId: RowId },
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Every planning line and whether its tablet takes requests. */
  Rpc.make("sheetRequestMachines", { success: Schema.Array(SheetRequestMachine) }),
  /** Turn requests on or off for a line (any of its machines). */
  Rpc.make("setSheetRequestsOn", {
    payload: { machineCode: MachineCode, on: Schema.Boolean },
    success: Schema.Array(SheetRequestMachine),
    error: NotFound,
  }),
).middleware(Authentication) {}
