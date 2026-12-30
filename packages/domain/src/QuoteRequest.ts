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
  StaffEmail,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { QuoteStatus } from "./Quote.ts";
import { QuoteIntake } from "./QuoteIntake.ts";

/**
 * Quote requests: what somebody asked RL Packaging to price, by phone, email or in person, who is
 * to price it and by when. The office kept these on a Trello board (docs/departures.md, "Quote
 * requests are records"). The requests customers send themselves from their status page are
 * another thing (PortalRequest.ts).
 *
 * Where a request stands follows from its quotes, so nobody has to move it along:
 * - `new`: no quote started.
 * - `quoting`: a quote started from it is still a draft.
 * - `quoted`: every quote started from it has gone out.
 * - `closed`: closed by hand, with or without a quote.
 */
export const QuoteRequestStatus = Schema.Literals(["new", "quoting", "quoted", "closed"]);
export type QuoteRequestStatus = typeof QuoteRequestStatus.Type;

export const QUOTE_REQUEST_STATUS_LABELS: Record<QuoteRequestStatus, string> = {
  new: "New",
  quoting: "Quoting",
  quoted: "Quoted",
  closed: "Closed",
};

/** The longest details. */
export const QUOTE_REQUEST_DETAILS_MAX = 8000;
const Text = (max: number) => Schema.String.pipe(Schema.check(Schema.isMaxLength(max)));

/** A quote started from a request. */
export const QuoteRequestQuote = Schema.Struct({
  quoteNo: RowId,
  reference: Schema.String,
  status: QuoteStatus,
});
export type QuoteRequestQuote = typeof QuoteRequestQuote.Type;

export const QuoteRequest = Schema.Struct({
  requestNo: RowId,
  status: QuoteRequestStatus,
  /** The customer or prospect on file; null for somebody who is not on file yet. */
  customerCode: Schema.NullOr(Schema.String),
  /** The customer's name, or the company typed for somebody not on file. */
  company: Schema.String,
  contactId: Schema.NullOr(RowId),
  /** Without `contacts.view` the email and phone are blank. */
  contactName: Schema.String,
  contactEmail: Schema.String,
  contactPhone: Schema.String,
  /** What is wanted, in a line. */
  title: Schema.String,
  /** Sizes, quantities, board, print: whatever they said. */
  details: Schema.String,
  /** What was asked at intake, field by field; empty when nobody asked. */
  intake: QuoteIntake,
  dueOn: Schema.NullOr(IsoDate),
  /** The estimator's work email; null while nobody has it. */
  assignedTo: Schema.NullOr(Schema.String),
  assignedToName: Schema.NullOr(Schema.String),
  closedAt: Schema.NullOr(Schema.Date),
  closedByName: Schema.NullOr(Schema.String),
  closeNote: Schema.String,
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
  quotes: Schema.Array(QuoteRequestQuote),
  /** Files attached. */
  files: Schema.Int,
});
export type QuoteRequest = typeof QuoteRequest.Type;

const QuoteRequestFields = {
  /** Null for somebody not on file: `company` then says who. */
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  company: Schema.optionalKey(Text(120)),
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  contactName: Schema.optionalKey(Text(120)),
  contactEmail: Schema.optionalKey(Text(200)),
  contactPhone: Schema.optionalKey(Text(60)),
  details: Schema.optionalKey(Text(QUOTE_REQUEST_DETAILS_MAX)),
  /** Replaces the whole intake. */
  intake: Schema.optionalKey(QuoteIntake),
  dueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  assignedTo: Schema.optionalKey(Schema.NullOr(StaffEmail)),
};

export const CreateQuoteRequestInput = Schema.Struct({
  title: Text(200).pipe(Schema.check(Schema.isMinLength(1))),
  ...QuoteRequestFields,
});
export type CreateQuoteRequestInput = typeof CreateQuoteRequestInput.Type;

/** What to change; anything left out stays as it is. */
export const UpdateQuoteRequestInput = Schema.Struct({
  requestNo: RowId,
  title: Schema.optionalKey(Text(200).pipe(Schema.check(Schema.isMinLength(1)))),
  ...QuoteRequestFields,
  /** Closes the request, or opens it again. */
  closed: Schema.optionalKey(Schema.Boolean),
  /** Why it was closed. */
  closeNote: Schema.optionalKey(Text(1000)),
});
export type UpdateQuoteRequestInput = typeof UpdateQuoteRequestInput.Type;

export const ListQuoteRequestsInput = Schema.Struct({
  /** `open` is new and quoting: what is still to be priced. */
  status: Schema.optionalKey(Schema.Union([QuoteRequestStatus, Schema.Literal("open")])),
  customerCode: Schema.optionalKey(AccountCode),
  assignedTo: Schema.optionalKey(StaffEmail),
  /** Only those nobody has. */
  unassigned: Schema.optionalKey(Schema.Boolean),
  /** Only those due before this day: with today, the late ones. */
  dueBefore: Schema.optionalKey(IsoDate),
  /** Words of the title, the details, the company or the contact, or a request number. */
  search: Schema.optionalKey(Schema.String),
});
export type ListQuoteRequestsInput = typeof ListQuoteRequestsInput.Type;

export class QuoteRequestRpcs extends RpcGroup.make(
  /**
   * Records a request. Whoever it is assigned to is told, or everyone in Quoting when it is
   * nobody's yet, but never whoever logs it.
   */
  Rpc.make("createQuoteRequest", {
    payload: CreateQuoteRequestInput,
    success: QuoteRequest,
    /** ValidationFailed: nobody named, or the contact is another customer's. */
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  /**
   * Changes what it says or who has it, closes it, or opens it again. Whoever logged it is told
   * when a colleague closes it.
   */
  Rpc.make("updateQuoteRequest", {
    payload: UpdateQuoteRequestInput,
    success: QuoteRequest,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** The queue, a page at a time: soonest due first, then oldest; closed ones newest first. */
  Rpc.make("pageQuoteRequests", {
    payload: { ...ListQuoteRequestsInput.fields, ...PageRequest },
    success: ListPage(QuoteRequest),
  }),
  Rpc.make("getQuoteRequest", {
    payload: { requestNo: RowId },
    success: QuoteRequest,
    error: NotFound,
  }),
).middleware(Authentication) {}
