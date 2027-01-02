import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { InvalidState, NotFound, RowId, StaffEmail } from "./Common.ts";
import { MachineCode } from "./Estimating.ts";
import { Role } from "./Permissions.ts";

/**
 * Problems reported from the shop floor tablets (Trello card 118; docs/floor-problems.md; help:
 * skills/rl-one/help/production/floor-problems.md). The people set for that kind of problem are
 * alerted on the bell, and the operator sees it go from Sent to Seen to Fixed with the office's
 * short reply. Off until a manager turns it on, planning line by planning line (Setup › Machines).
 */

/** Each kind alerts its own people (Setup › Machines). */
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

/** Under each kind on the tablet, so the operator picks the right one. */
export const FLOOR_PROBLEM_TYPE_HINTS: Record<FloorProblemType, string> = {
  board: "Warped, wet, wrong size or short count",
  die: "Dull or broken rule, cutting off size",
  plate: "Worn, wrong artwork, missing",
  machine: "Jam, breakdown, needs maintenance",
  quality: "Print or glue doesn't look right, OK to run?",
  job_sheet: "Size doesn't match the CAD",
};

/** By the operator, by someone in the office, then Fixed. */
export const FloorProblemStatus = Schema.Literals(["sent", "seen", "fixed"]);
export type FloorProblemStatus = typeof FloorProblemStatus.Type;

export const FLOOR_PROBLEM_STATUS_LABELS: Record<FloorProblemStatus, string> = {
  sent: "Sent",
  seen: "Seen",
  fixed: "Fixed",
};

export const FLOOR_PROBLEM_NOTE_MAX = 500;
export const FLOOR_PROBLEM_REPLY_MAX = 200;

/** Picked with one tap; anything else can be typed. */
export const FLOOR_PROBLEM_QUICK_REPLIES = [
  "OK to run",
  "Stop and wait",
  "On my way",
  "Run the next job",
] as const;

/** The step on a planning line that its tablet says something about. */
export const AT_LINE = {
  /** The planning line's own: the tablet it came from. */
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** On a line of several (the Jumbo's sizes); else the line's. */
  stepMachineCode: Schema.NullOr(Schema.String),
  operationId: Schema.NullOr(RowId),
  woNo: Schema.NullOr(Schema.Int),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
};
/** Whether a line uses a feature of its tablet, and who turned it on. */
export const LINE_SWITCH = {
  machineCode: Schema.String,
  description: Schema.String,
  on: Schema.Boolean,
  turnedOnAt: Schema.NullOr(Schema.Date),
  turnedOnByName: Schema.NullOr(Schema.String),
};

export class FloorProblem extends Schema.Class<FloorProblem>("FloorProblem")({
  id: RowId,
  type: FloorProblemType,
  status: FloorProblemStatus,
  /** The machine; stopped ones are listed first. */
  stopped: Schema.Boolean,
  ...AT_LINE,
  /** Picked on the tablet, when one was. */
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
  /** The board's, for a board problem, as RL One knew it then. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  poNo: Schema.NullOr(Schema.Int),
  /** For a die or plate problem. */
  toolingNumber: Schema.NullOr(Schema.String),
  /** Empty when none. */
  note: Schema.String,
  /** In the job's Documents; null when none was taken. */
  attachmentId: Schema.NullOr(RowId),
  reportedByName: Schema.String,
  reportedAt: Schema.Date,
  seenByName: Schema.NullOr(Schema.String),
  seenAt: Schema.NullOr(Schema.Date),
  fixedByName: Schema.NullOr(Schema.String),
  fixedAt: Schema.NullOr(Schema.Date),
  /** The last one, shown on the tablet; null before any. */
  reply: Schema.NullOr(Schema.String),
  repliedByName: Schema.NullOr(Schema.String),
  /** When it was reported. */
  alerted: Schema.Array(Schema.String),
}) {}

export class MachineFloorProblems extends Schema.Class<MachineFloorProblems>(
  "MachineFloorProblems",
)({
  machineCode: Schema.String,
  /** The line takes problem reports: its tablet shows the Problem button. */
  on: Schema.Boolean,
  /** Not fixed yet, and those fixed today, newest first. */
  problems: Schema.Array(FloorProblem),
}) {}

export class FloorProblemMachine extends Schema.Class<FloorProblemMachine>("FloorProblemMachine")(
  LINE_SWITCH,
) {}

export class FloorProblemPerson extends Schema.Class<FloorProblemPerson>("FloorProblemPerson")({
  email: Schema.String,
  name: Schema.String,
}) {}

/**
 * These people, and everyone holding one of these roles. With nobody set, everyone with the Admin,
 * Manager or Production role.
 */
export class FloorProblemRecipients extends Schema.Class<FloorProblemRecipients>(
  "FloorProblemRecipients",
)({
  type: FloorProblemType,
  people: Schema.Array(FloorProblemPerson),
  roles: Schema.Array(Role),
}) {}

export class FloorProblemSettings extends Schema.Class<FloorProblemSettings>(
  "FloorProblemSettings",
)({
  machines: Schema.Array(FloorProblemMachine),
  /** One per kind, in `FLOOR_PROBLEM_TYPES` order. */
  recipients: Schema.Array(FloorProblemRecipients),
}) {}

export const ReportFloorProblemInput = Schema.Struct({
  /** Any of the line. */
  machineCode: MachineCode,
  operationId: RowId,
  type: FloorProblemType,
  stopped: Schema.Boolean,
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(FLOOR_PROBLEM_NOTE_MAX))),
  /** Already uploaded to the job's Documents. */
  attachmentId: Schema.optionalKey(RowId),
  operatorCode: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20))),
});
export type ReportFloorProblemInput = typeof ReportFloorProblemInput.Type;

export const ListFloorProblemsInput = Schema.Struct({
  /** `fixed`: in the last 30 days. Omitted: open. */
  show: Schema.optionalKey(Schema.Literals(["open", "fixed"])),
  /** Open and fixed, whenever they were. */
  woNo: Schema.optionalKey(Schema.Int),
});
export type ListFloorProblemsInput = typeof ListFloorProblemsInput.Type;

export const AnswerFloorProblemInput = Schema.Struct({
  problemId: RowId,
  status: Schema.Literals(["seen", "fixed"]),
  /** Shown on the tablet ("OK to run"). */
  reply: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(FLOOR_PROBLEM_REPLY_MAX))),
});
export type AnswerFloorProblemInput = typeof AnswerFloorProblemInput.Type;

export const SetFloorProblemRecipientsInput = Schema.Struct({
  type: FloorProblemType,
  /** Of staff who have signed in. */
  emails: Schema.Array(StaffEmail),
  roles: Schema.Array(Role),
});
export type SetFloorProblemRecipientsInput = typeof SetFloorProblemRecipientsInput.Type;

export class FloorProblemRpcs extends RpcGroup.make(
  Rpc.make("machineFloorProblems", {
    payload: { machineCode: MachineCode },
    success: MachineFloorProblems,
    error: NotFound,
  }),
  /**
   * Fills in the machine, item, and the board's supplier and PO or the die's or plate's number.
   * Refused while the line is off, for a step not on the line, and for a photo that is not on the
   * job.
   */
  Rpc.make("reportFloorProblem", {
    payload: ReportFloorProblemInput,
    success: FloorProblem,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Open ones (stopped first, then the longest waiting), or fixed ones. */
  Rpc.make("listFloorProblems", {
    payload: ListFloorProblemsInput,
    success: Schema.Array(FloorProblem),
  }),
  /** Refused once fixed. */
  Rpc.make("answerFloorProblem", {
    payload: AnswerFloorProblemInput,
    success: FloorProblem,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("floorProblemSettings", { success: FloorProblemSettings }),
  /** Any of the line's machines. */
  Rpc.make("setFloorProblemsOn", {
    payload: { machineCode: MachineCode, on: Schema.Boolean },
    success: FloorProblemSettings,
    error: NotFound,
  }),
  /** Refused for someone who never signed in. */
  Rpc.make("setFloorProblemRecipients", {
    payload: SetFloorProblemRecipientsInput,
    success: FloorProblemSettings,
    error: InvalidState,
  }),
).middleware(Authentication) {}
