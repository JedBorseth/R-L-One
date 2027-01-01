import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  Code,
  InvalidState,
  IsoDate,
  ListPage,
  NotFound,
  Opened,
  PageRequest,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Complaints: what a customer was unhappy with, against an order or a BOL, why and what was done
 * about it. The return, the redo order or job and the credit note are linked to it, so the whole
 * story is on one record. OrderlineBOX has nothing like it (docs/departures.md, "Complaints are a
 * record of their own"). Linking records nothing on them: a complaint moves no stock or money.
 */

export const ComplaintStatus = Schema.Literals(["open", "closed"]);
export type ComplaintStatus = typeof ComplaintStatus.Type;

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  open: "Open",
  closed: "Closed",
};

/** What a complaint links to: a customer return, a redo order, a redo job or a credit note. */
export const COMPLAINT_LINK_KINDS = ["return", "order", "job", "creditNote"] as const;
export const ComplaintLinkKind = Schema.Literals(COMPLAINT_LINK_KINDS);
export type ComplaintLinkKind = typeof ComplaintLinkKind.Type;

export const COMPLAINT_LINK_LABELS: Record<ComplaintLinkKind, string> = {
  return: "Return",
  order: "Redo order",
  job: "Redo job",
  creditNote: "Credit note",
};

/** The longest notes, and the longest outcome. */
export const COMPLAINT_TEXT_MAX = 4000;
const ComplaintText = Schema.String.pipe(Schema.check(Schema.isMaxLength(COMPLAINT_TEXT_MAX)));

export const ComplaintLink = Schema.Struct({
  /** Null for the credit note of a linked return: it comes and goes with the return. */
  id: Schema.NullOr(RowId),
  kind: ComplaintLinkKind,
  /** The return, order, job or credit note number. */
  no: RowId,
  /** Its own status ("open", "issued"); a return is "recorded" or "cancelled". */
  status: Schema.String,
  /**
   * What the material issued to a redo job, or to a redo order's jobs or a return's, has cost,
   * in Canadian dollars; null for a link with no such job, and without `costs.view`.
   */
  material: Schema.NullOr(Schema.Number),
});
export type ComplaintLink = typeof ComplaintLink.Type;

export const Complaint = Schema.Struct({
  complaintNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** What it is about; both null for a complaint about neither. */
  orderNo: Schema.NullOr(RowId),
  despatchNo: Schema.NullOr(RowId),
  reasonCode: Schema.String,
  /** The reason in words (Setup > Codes, Complaint reasons). */
  reason: Schema.String,
  /** Without `contacts.view`, phone numbers and emails in the notes and outcome are hidden. */
  notes: Schema.String,
  raisedOn: IsoDate,
  status: ComplaintStatus,
  /** What was done about it. */
  outcome: Schema.String,
  closedAt: Schema.NullOr(Schema.Date),
  closedByName: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  /** Returns first, then redo orders, redo jobs and credit notes. */
  links: Schema.Array(ComplaintLink),
});
export type Complaint = typeof Complaint.Type;

export const CreateComplaintInput = Schema.Struct({
  customerCode: AccountCode,
  orderNo: Schema.optionalKey(RowId),
  despatchNo: Schema.optionalKey(RowId),
  reasonCode: Code,
  notes: Schema.optionalKey(ComplaintText),
  /** Default today. */
  raisedOn: Schema.optionalKey(IsoDate),
  /** Links this return from the start; its BOL is the complaint's unless one is given. */
  returnNo: Schema.optionalKey(RowId),
});
export type CreateComplaintInput = typeof CreateComplaintInput.Type;

export const UpdateComplaintInput = Schema.Struct({
  complaintNo: RowId,
  /** Omit a field to keep it; null takes the order or BOL off. */
  orderNo: Schema.optionalKey(Schema.NullOr(RowId)),
  despatchNo: Schema.optionalKey(Schema.NullOr(RowId)),
  reasonCode: Schema.optionalKey(Code),
  notes: Schema.optionalKey(ComplaintText),
  raisedOn: Schema.optionalKey(IsoDate),
  status: Schema.optionalKey(ComplaintStatus),
  outcome: Schema.optionalKey(ComplaintText),
  ...Opened,
});
export type UpdateComplaintInput = typeof UpdateComplaintInput.Type;

export const ListComplaintsInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  /** About this order or a BOL that shipped it, or with it (or a job of it) as the redo. */
  orderNo: Schema.optionalKey(RowId),
  despatchNo: Schema.optionalKey(RowId),
  /** With this return linked. */
  returnNo: Schema.optionalKey(RowId),
  status: Schema.optionalKey(ComplaintStatus),
  reasonCode: Schema.optionalKey(Code),
  raisedFrom: Schema.optionalKey(IsoDate),
  raisedTo: Schema.optionalKey(IsoDate),
});
export type ListComplaintsInput = typeof ListComplaintsInput.Type;

export const LinkComplaintInput = Schema.Struct({
  complaintNo: RowId,
  kind: ComplaintLinkKind,
  no: RowId,
});
export type LinkComplaintInput = typeof LinkComplaintInput.Type;

export class ComplaintRpcs extends RpcGroup.make(
  Rpc.make("createComplaint", {
    payload: CreateComplaintInput,
    success: Complaint,
    /**
     * ValidationFailed: the order, BOL or return is another customer's, the BOL did not ship
     * the order, or the date is in the future. UnknownReference: the reason.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /** Changes what it says, closes it or opens it again. */
  Rpc.make("updateComplaint", {
    payload: UpdateComplaintInput,
    success: Complaint,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /** Newest first, a page at a time. */
  Rpc.make("pageComplaints", {
    payload: { ...ListComplaintsInput.fields, ...PageRequest },
    success: ListPage(Complaint),
  }),
  Rpc.make("getComplaint", {
    payload: { complaintNo: RowId },
    success: Complaint,
    error: NotFound,
  }),
  /** Links a return, redo order, redo job or credit note. Linking it again changes nothing. */
  Rpc.make("linkComplaint", {
    payload: LinkComplaintInput,
    success: Complaint,
    /**
     * ValidationFailed: it is another customer's, the order complained about itself, or an
     * invoice that is not a credit note. InvalidState: it is cancelled or void.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("unlinkComplaint", {
    payload: { complaintNo: RowId, linkId: RowId },
    success: Complaint,
    error: NotFound,
  }),
).middleware(Authentication) {}
