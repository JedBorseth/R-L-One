import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { InvalidState, NotFound, RowId, StaffEmail } from "./Common.ts";
import { Role } from "./Permissions.ts";

/**
 * Problems reported from the shop floor tablets (Trello card 118, agreed by Mike): an operator
 * taps Problem on the job, picks what kind of problem it is, says whether the machine is still
 * running, and adds a photo if it helps. The people set for that kind are alerted on the bell,
 * the problem and photo stay with the job, and the operator sees it go from Sent to Seen to
 * Fixed with the office's short reply.
 *
 * Off until a manager turns it on, planning line by planning line (Setup › Machines), like the
 * sheet requests: while a line is off its tablet shows nothing new.
 *
 * Docs: docs/floor-problems.md. Help: skills/rl-one/help/production/floor-problems.md.
 */

const MachineCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

/** What kind of problem it is. Each kind alerts its own people (Setup › Machines). */
export const FLOOR_PROBLEM_TYPES = [
  "board",
  "die",
  "plate",
  "machine",
  "quality",
  "job_sheet",
] as const;
export const FloorProblemType = Schema.Literals(FLOOR_PROBLEM_TYPES);
export type FloorProblemType = typeof FloorProblemType.Type;

export const FLOOR_PROBLEM_TYPE_LABELS: Record<FloorProblemType, string> = {
  board: "Board",
  die: "Die",
  plate: "Print plate",
  machine: "Machine",
  quality: "Quality",
  job_sheet: "Job sheet",
};

/** Examples under each kind on the tablet, so the operator picks the right one. */
export const FLOOR_PROBLEM_TYPE_HINTS: Record<FloorProblemType, string> = {
  board: "Warped, wet, wrong size or short count",
  die: "Dull or broken rule, cutting off size",
  plate: "Worn, wrong artwork, missing",
  machine: "Jam, breakdown, needs maintenance",
  quality: "Print or glue doesn't look right, OK to run?",
  job_sheet: "Size doesn't match the CAD",
};

/** Sent by the operator, Seen by someone in the office, then Fixed. */
export const FloorProblemStatus = Schema.Literals(["sent", "seen", "fixed"]);
export type FloorProblemStatus = typeof FloorProblemStatus.Type;

export const FLOOR_PROBLEM_STATUS_LABELS: Record<FloorProblemStatus, string> = {
  sent: "Sent",
  seen: "Seen",
  fixed: "Fixed",
};

/** The longest note an operator adds, and the longest reply. */
export const FLOOR_PROBLEM_NOTE_MAX = 500;
export const FLOOR_PROBLEM_REPLY_MAX = 200;

/** Short replies the office picks from with one tap; anything else can be typed. */
export const FLOOR_PROBLEM_QUICK_REPLIES = [
  "OK to run",
  "Stop and wait",
  "On my way",
  "Run the next job",
] as const;

export class FloorProblem extends Schema.Class<FloorProblem>("FloorProblem")({
  id: RowId,
  type: FloorProblemType,
  status: FloorProblemStatus,
  /** The machine is stopped (true) or still running (false). Stopped ones are listed first. */
  stopped: Schema.Boolean,
  /** The planning line's own machine: the tablet that reported it. */
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** The step's own machine, on a line of several (the Jumbo's sizes); else the line's. */
  stepMachineCode: Schema.NullOr(Schema.String),
  operationId: Schema.NullOr(RowId),
  woNo: Schema.NullOr(Schema.Int),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  /** The operator picked on the tablet, when one was. */
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
  /** What RL One knew when it was reported: the board's supplier and PO, for a board problem. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  poNo: Schema.NullOr(Schema.Int),
  /** The die's or plate's number, for a die or plate problem. */
  toolingNumber: Schema.NullOr(Schema.String),
  /** The operator's note; empty when none. */
  note: Schema.String,
  /** The photo, kept in the job's Documents; null when none was taken. */
  attachmentId: Schema.NullOr(RowId),
  reportedByName: Schema.String,
  reportedAt: Schema.Date,
  seenByName: Schema.NullOr(Schema.String),
  seenAt: Schema.NullOr(Schema.Date),
  fixedByName: Schema.NullOr(Schema.String),
  fixedAt: Schema.NullOr(Schema.Date),
  /** The office's last short reply ("OK to run"), shown on the tablet; null before any. */
  reply: Schema.NullOr(Schema.String),
  repliedByName: Schema.NullOr(Schema.String),
  /** Who was alerted when it was reported. */
  alerted: Schema.Array(Schema.String),
}) {}

/** A machine's tablet: whether its line takes problem reports, and its problems. */
export class MachineFloorProblems extends Schema.Class<MachineFloorProblems>(
  "MachineFloorProblems",
)({
  machineCode: Schema.String,
  /** The line takes problem reports: its tablet shows the Problem button. */
  on: Schema.Boolean,
  /** Problems not fixed yet, and those fixed today, newest first. */
  problems: Schema.Array(FloorProblem),
}) {}

/** A planning line and whether its tablet takes problem reports, for Setup › Machines. */
export class FloorProblemMachine extends Schema.Class<FloorProblemMachine>("FloorProblemMachine")({
  machineCode: Schema.String,
  description: Schema.String,
  on: Schema.Boolean,
  turnedOnAt: Schema.NullOr(Schema.Date),
  turnedOnByName: Schema.NullOr(Schema.String),
}) {}

/** Someone alerted by name. */
export class FloorProblemPerson extends Schema.Class<FloorProblemPerson>("FloorProblemPerson")({
  email: Schema.String,
  name: Schema.String,
}) {}

/**
 * Who is alerted about a kind of problem: these people, and everyone holding one of these
 * roles. With nobody set, everyone with the Admin, Manager or Production role is.
 */
export class FloorProblemRecipients extends Schema.Class<FloorProblemRecipients>(
  "FloorProblemRecipients",
)({
  type: FloorProblemType,
  people: Schema.Array(FloorProblemPerson),
  roles: Schema.Array(Role),
}) {}

/** Setup › Machines: the lines that take problem reports, and who each kind alerts. */
export class FloorProblemSettings extends Schema.Class<FloorProblemSettings>(
  "FloorProblemSettings",
)({
  machines: Schema.Array(FloorProblemMachine),
  /** One entry per kind, in `FLOOR_PROBLEM_TYPES` order. */
  recipients: Schema.Array(FloorProblemRecipients),
}) {}

export const ReportFloorProblemInput = Schema.Struct({
  /** Any machine of the line. */
  machineCode: MachineCode,
  /** The job step open on the tablet. */
  operationId: RowId,
  type: FloorProblemType,
  stopped: Schema.Boolean,
  note: Schema.optionalKey(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(FLOOR_PROBLEM_NOTE_MAX))),
  ),
  /** The photo, already uploaded to the job's Documents. */
  attachmentId: Schema.optionalKey(RowId),
  /** The operator picked on the tablet. */
  operatorCode: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(20)))),
});
export type ReportFloorProblemInput = typeof ReportFloorProblemInput.Type;

export const ListFloorProblemsInput = Schema.Struct({
  /** `open`: not fixed yet. `fixed`: fixed in the last 30 days. Omitted: open. */
  show: Schema.optionalKey(Schema.Literals(["open", "fixed"])),
  /** One job's problems, open and fixed, whenever they were. */
  woNo: Schema.optionalKey(Schema.Int),
});
export type ListFloorProblemsInput = typeof ListFloorProblemsInput.Type;

export const AnswerFloorProblemInput = Schema.Struct({
  problemId: RowId,
  /** Seen (someone has it) or Fixed. */
  status: Schema.Literals(["seen", "fixed"]),
  /** A short reply shown on the tablet ("OK to run"). */
  reply: Schema.optionalKey(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(FLOOR_PROBLEM_REPLY_MAX))),
  ),
});
export type AnswerFloorProblemInput = typeof AnswerFloorProblemInput.Type;

export const SetFloorProblemRecipientsInput = Schema.Struct({
  type: FloorProblemType,
  /** Staff who have signed in, by work email. */
  emails: Schema.Array(StaffEmail),
  roles: Schema.Array(Role),
});
export type SetFloorProblemRecipientsInput = typeof SetFloorProblemRecipientsInput.Type;

export class FloorProblemRpcs extends RpcGroup.make(
  /** A machine's tablet: whether its line takes problem reports, and its problems. */
  Rpc.make("machineFloorProblems", {
    payload: { machineCode: MachineCode },
    success: MachineFloorProblems,
    error: NotFound,
  }),
  /**
   * Report a problem with the job open on the tablet. Fills in the machine, item, and the
   * board's supplier and PO or the die's or plate's number, and alerts the people set for the
   * kind. Refused while the line is off, for a step not on the line, and for a photo that is not
   * on the job.
   */
  Rpc.make("reportFloorProblem", {
    payload: ReportFloorProblemInput,
    success: FloorProblem,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The office list: open problems (stopped first, then the longest waiting), or fixed ones. */
  Rpc.make("listFloorProblems", {
    payload: ListFloorProblemsInput,
    success: Schema.Array(FloorProblem),
  }),
  /** Seen or Fixed, with a short reply the tablet shows. Refused once fixed. */
  Rpc.make("answerFloorProblem", {
    payload: AnswerFloorProblemInput,
    success: FloorProblem,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Setup › Machines: the lines that take problem reports, and who each kind alerts. */
  Rpc.make("floorProblemSettings", { success: FloorProblemSettings }),
  /** Turn problem reports on or off for a line (any of its machines). */
  Rpc.make("setFloorProblemsOn", {
    payload: { machineCode: MachineCode, on: Schema.Boolean },
    success: FloorProblemSettings,
    error: NotFound,
  }),
  /** Who a kind of problem alerts: people and roles. Refused for someone who never signed in. */
  Rpc.make("setFloorProblemRecipients", {
    payload: SetFloorProblemRecipientsInput,
    success: FloorProblemSettings,
    error: InvalidState,
  }),
).middleware(Authentication) {}
