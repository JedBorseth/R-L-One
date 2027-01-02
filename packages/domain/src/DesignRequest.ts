import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  ListPage,
  NotFound,
  PageRequest,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Design requests: drawings we ask the outside designer for (docs/departures.md, "Design requests
 * are records"). They are all that designer sees of RL One, and everything written on one is
 * written to them. `on_hold`: it waits for an answer. `review`: the drawing is in, for us to check.
 * `done`: we accepted it.
 */
export const DESIGN_REQUEST_STATUSES = [
  "new",
  "in_progress",
  "on_hold",
  "review",
  "done",
  "cancelled",
] as const;
export const DesignRequestStatus = Schema.Literals(DESIGN_REQUEST_STATUSES);
export type DesignRequestStatus = typeof DesignRequestStatus.Type;

export const DESIGN_REQUEST_STATUS_LABELS: Record<DesignRequestStatus, string> = {
  new: "New",
  in_progress: "In progress",
  on_hold: "On hold",
  review: "To check",
  done: "Done",
  cancelled: "Cancelled",
};

export const isDesignClosed = (status: DesignRequestStatus): boolean =>
  status === "done" || status === "cancelled";

/**
 * Where the designer may move a request that is not closed. Accepting, cancelling and opening again
 * are ours (`designs.edit`).
 */
export const DESIGNER_MOVES: ReadonlyArray<DesignRequestStatus> = [
  "in_progress",
  "on_hold",
  "review",
];

export const DESIGN_REQUEST_DETAILS_MAX = 8000;
export const DESIGN_REQUEST_NOTE_MAX = 2000;
const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

export const DesignRequest = Schema.Struct({
  requestNo: RowId,
  status: DesignRequestStatus,
  /** What to draw, in a line. */
  title: Schema.String,
  details: Schema.String,
  /** For staff who may open customers; null for others and when none is named. */
  customerCode: Schema.NullOr(Schema.String),
  /** As it goes on the drawing: the account's name, or what was typed. */
  company: Schema.String,
  /** When that is on file. */
  itemNo: Schema.NullOr(Schema.String),
  /** The box: free text, "" when not given. */
  style: Schema.String,
  insideSize: Schema.String,
  board: Schema.String,
  closure: Schema.String,
  sheetSize: Schema.String,
  print: Schema.String,
  sampleNeeded: Schema.Boolean,
  rush: Schema.Boolean,
  /** From us or the designer; "" until it has one. */
  cadNo: Schema.String,
  dueOn: Schema.NullOr(IsoDate),
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  movedAt: Schema.Date,
  movedByName: Schema.NullOr(Schema.String),
  files: Schema.Int,
  comments: Schema.Int,
});
export type DesignRequest = typeof DesignRequest.Type;

const Title = Text(200).check(Schema.isMinLength(1));
const DesignRequestFields = {
  details: Schema.optionalKey(Text(DESIGN_REQUEST_DETAILS_MAX)),
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  /** Used when no account is named. */
  company: Schema.optionalKey(Text(120)),
  /** On file; null or blank for none. */
  itemNo: Schema.optionalKey(Schema.NullOr(Text(40))),
  style: Schema.optionalKey(Text(120)),
  insideSize: Schema.optionalKey(Text(120)),
  board: Schema.optionalKey(Text(120)),
  closure: Schema.optionalKey(Text(120)),
  sheetSize: Schema.optionalKey(Text(120)),
  print: Schema.optionalKey(Text(200)),
  sampleNeeded: Schema.optionalKey(Schema.Boolean),
  rush: Schema.optionalKey(Schema.Boolean),
  cadNo: Schema.optionalKey(Text(120)),
  dueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
};

export const CreateDesignRequestInput = Schema.Struct({ title: Title, ...DesignRequestFields });
export type CreateDesignRequestInput = typeof CreateDesignRequestInput.Type;

/** Anything left out stays as it is. */
export const UpdateDesignRequestInput = Schema.Struct({
  requestNo: RowId,
  title: Schema.optionalKey(Title),
  ...DesignRequestFields,
});
export type UpdateDesignRequestInput = typeof UpdateDesignRequestInput.Type;

export const MoveDesignRequestInput = Schema.Struct({
  requestNo: RowId,
  status: DesignRequestStatus,
  /** Kept as a comment on the request. The designer must give one to put a request on hold. */
  note: Schema.optionalKey(Text(DESIGN_REQUEST_NOTE_MAX)),
  /** Either side may give it as it moves. */
  cadNo: Schema.optionalKey(Text(120)),
});
export type MoveDesignRequestInput = typeof MoveDesignRequestInput.Type;

export const ListDesignRequestsInput = Schema.Struct({
  /** `open`: every request not done or cancelled. */
  status: Schema.optionalKey(Schema.Union([DesignRequestStatus, Schema.Literal("open")])),
  /** Words of the title, details, company, item or CAD number, or a request number. */
  search: Schema.optionalKey(Schema.String),
});
export type ListDesignRequestsInput = typeof ListDesignRequestsInput.Type;

export class DesignRequestRpcs extends RpcGroup.make(
  Rpc.make("createDesignRequest", {
    payload: CreateDesignRequestInput,
    success: DesignRequest,
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  /** Tells the designer. Refused once it is done or cancelled. */
  Rpc.make("updateDesignRequest", {
    payload: UpdateDesignRequestInput,
    success: DesignRequest,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /**
   * Tells the other side. Without `designs.edit`, only to `DESIGNER_MOVES`, and never out of done
   * or cancelled.
   */
  Rpc.make("moveDesignRequest", {
    payload: MoveDesignRequestInput,
    success: DesignRequest,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Open ones first: rush, then soonest due, then oldest. Closed ones the latest first. */
  Rpc.make("pageDesignRequests", {
    payload: { ...ListDesignRequestsInput.fields, ...PageRequest },
    success: ListPage(DesignRequest),
  }),
  Rpc.make("getDesignRequest", {
    payload: { requestNo: RowId },
    success: DesignRequest,
    error: NotFound,
  }),
).middleware(Authentication) {}
