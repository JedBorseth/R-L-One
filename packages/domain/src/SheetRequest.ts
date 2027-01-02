import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { InvalidState, IsoDate, NotFound, RowId } from "./Common.ts";
import { MachineCode } from "./Estimating.ts";
import { EtaPart } from "./ExpectedDelivery.ts";
import { TimerKind } from "./Floor.ts";
import { JobBoard } from "./JobBoard.ts";

/**
 * Sheet requests and the Forklift screen (Trello card 1mJYpwWj; docs/sheet-requests.md; help:
 * skills/rl-one/help/production/forklift.md): an operator asks the forklift driver for the next
 * load from the machine's tablet. Off until a manager turns it on, planning line by planning line
 * (Setup › Machines). Every time (asked, taken, delivered) is kept, so the wait per machine can be
 * measured.
 */

/**
 * `sheets`: board for a job's first step; `work`: what the machine before has made, for a later
 * step.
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

/** On the way once a driver has pressed Got it. */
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

/** Minutes from now. */
export const SheetRequestLead = Schema.Literals([0, 15, 30]);
export type SheetRequestLead = typeof SheetRequestLead.Type;

export class SheetRequest extends Schema.Class<SheetRequest>("SheetRequest")({
  id: RowId,
  kind: SheetRequestKind,
  /** The planning line's own: the tablet that asked. */
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** On a line of several (the Jumbo's sizes); else the line's. */
  stepMachineCode: Schema.NullOr(Schema.String),
  operationId: Schema.NullOr(RowId),
  woNo: Schema.NullOr(Schema.Int),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  /** Setup › Item flags. */
  flagIds: Schema.Array(RowId),
  /**
   * Sheets (or, for work, pieces) left to run on the step when it was asked, by the counts booked:
   * a guide. Null for the other trips.
   */
  quantity: Schema.NullOr(Schema.Number),
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** e.g. "ECT 32"; empty when none. */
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

/** As the machine's own tablet shows them. */
export class MachineSheetRequests extends Schema.Class<MachineSheetRequests>(
  "MachineSheetRequests",
)({
  machineCode: Schema.String,
  /** The line takes requests: its tablet shows the Request button. */
  on: Schema.Boolean,
  /** Open, and those delivered or cancelled today, newest first. */
  requests: Schema.Array(SheetRequest),
}) {}

export class SheetRequestMachine extends Schema.Class<SheetRequestMachine>("SheetRequestMachine")({
  machineCode: Schema.String,
  description: Schema.String,
  on: Schema.Boolean,
  turnedOnAt: Schema.NullOr(Schema.Date),
  turnedOnByName: Schema.NullOr(Schema.String),
}) {}

/** Purchasing › Expected deliveries. */
export const BoardEta = Schema.Struct({
  etaOn: IsoDate,
  etaPart: Schema.NullOr(EtaPart),
  /** By the supplier. */
  confirmed: Schema.Boolean,
  poNo: RowId,
});

export class ForkliftJob extends Schema.Class<ForkliftJob>("ForkliftJob")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  /** The step's own. */
  machineCode: Schema.String,
  plannedOn: Schema.NullOr(IsoDate),
  sequenceOnDay: Schema.NullOr(Schema.Int),
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  /** By the counts booked: a guide. */
  remainingQty: Schema.Number,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  flagIds: Schema.Array(RowId),
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  /** For what is left to run, from the job's board; null when it has none. */
  sheetsNeeded: Schema.NullOr(Schema.Int),
  /** The step before's in-house machine: this one needs that work. */
  fromMachineCode: Schema.NullOr(Schema.String),
  /** Null when its item names none. */
  board: Schema.NullOr(JobBoard),
  /** Null when none is on order. */
  boardEta: Schema.NullOr(BoardEta),
  /** The last load for this step; null before any. */
  deliveredAt: Schema.NullOr(Schema.Date),
}) {}

/** On a line. */
export const ForkliftRunning = Schema.Struct({
  kind: TimerKind,
  startedAt: Schema.Date,
  paused: Schema.Boolean,
  operatorName: Schema.String,
  job: ForkliftJob,
});
export type ForkliftRunning = typeof ForkliftRunning.Type;

export class ForkliftMachine extends Schema.Class<ForkliftMachine>("ForkliftMachine")({
  machineCode: Schema.String,
  description: Schema.String,
  /** Its tablet takes requests. */
  requestsOn: Schema.Boolean,
  running: Schema.Array(ForkliftRunning),
  /** In the tablet's run order, the running steps left out: up to five, two weeks ahead at most. */
  next: Schema.Array(ForkliftJob),
}) {}

export class ForkliftBoard extends Schema.Class<ForkliftBoard>("ForkliftBoard")({
  today: IsoDate,
  /** Open, and those delivered or cancelled in the last two hours. */
  requests: Schema.Array(SheetRequest),
  /** With something running or planned, or taking requests. */
  machines: Schema.Array(ForkliftMachine),
}) {}

export const RequestSheetsInput = Schema.Struct({
  /** Any of the line. */
  machineCode: MachineCode,
  /**
   * `load`: sheets on the step's first step and the work of the machine before on a later one (the
   * server decides which). The rest need no job.
   */
  what: Schema.Literals(["load", "pallet_pickup", "empty_pallets", "scrap"]),
  /** Required for a load. */
  operationId: Schema.optionalKey(RowId),
  inMinutes: SheetRequestLead,
});
export type RequestSheetsInput = typeof RequestSheetsInput.Type;

export class SheetRequestRpcs extends RpcGroup.make(
  Rpc.make("machineSheetRequests", {
    payload: { machineCode: MachineCode },
    success: MachineSheetRequests,
    error: NotFound,
  }),
  /**
   * Refused while the line is off, for a step not on the line, and while the same thing for the
   * same step is still waiting for a driver (another load can be asked for once it is on the way:
   * part loads).
   */
  Rpc.make("requestSheets", {
    payload: RequestSheetsInput,
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Refused once delivered. */
  Rpc.make("cancelSheetRequest", {
    payload: { requestId: RowId },
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("forkliftBoard", { success: ForkliftBoard }),
  Rpc.make("takeSheetRequest", {
    payload: { requestId: RowId },
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("deliverSheetRequest", {
    payload: { requestId: RowId },
    success: SheetRequest,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("sheetRequestMachines", { success: Schema.Array(SheetRequestMachine) }),
  /** Any of the line's machines. */
  Rpc.make("setSheetRequestsOn", {
    payload: { machineCode: MachineCode, on: Schema.Boolean },
    success: Schema.Array(SheetRequestMachine),
    error: NotFound,
  }),
).middleware(Authentication) {}
