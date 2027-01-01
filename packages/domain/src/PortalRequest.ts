import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  InvalidState,
  IsoDate,
  ListPage,
  NotFound,
  PageRequest,
  PositiveInt,
  RowId,
  ValidationFailed,
  within,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { portalRequestKinds, portalRequestStatuses } from "./literals.ts";
import { OrderLineRefused } from "./OrderEntry.ts";
import { QuoteTypeId } from "./Quote.ts";
import { StatusLinkInvalid } from "./StatusLink.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Customer quote and order requests (OrderlineBOX PCKt022 and PCKt023; docs/auth.md,
 * "Customer pages"). A customer opens their customer-wide status link and, when staff allowed
 * requests on it, asks for a quote or for a repeat of an item they already buy. Nothing happens
 * by itself: staff see new requests on Customer requests (and the dashboard), then raise the
 * quote or the order under the normal rules, or decline it with a reply. The customer sees each
 * request's outcome on their page; RL One sends no email.
 *
 * Customers are untrusted: every field is capped here and in the database, and every request
 * is read and written through the link's own customer, never a customer code they send.
 */

export const PortalRequestKind = Schema.Literals(portalRequestKinds);
export type PortalRequestKind = typeof PortalRequestKind.Type;

/** `new` waits for staff; `accepted` became a quote or an order; `declined` did not. */
export const PortalRequestStatus = Schema.Literals(portalRequestStatuses);
export type PortalRequestStatus = typeof PortalRequestStatus.Type;

/** Text of at most `max` characters. */
const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
/** Text of 1 to `max` characters. */
const Required = (max: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

/** A quantity a customer may ask for: a whole number up to ten million. */
export const RequestQuantity = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(10_000_000),
);

/** The most requests a customer can have waiting for staff at once. */
export const MAX_OPEN_PORTAL_REQUESTS = 25;

/** Who is asking: on every request. */
const ContactFields = {
  token: Schema.String.check(Schema.isMaxLength(64)),
  contactName: Required(60),
  contactEmail: Schema.optionalKey(Text(100)),
  contactPhone: Schema.optionalKey(Text(35)),
  notes: Schema.optionalKey(Text(2000)),
};

export const RequestQuoteInput = Schema.Struct({
  ...ContactFields,
  /** What it is, in the customer's words. */
  description: Required(200),
  style: Schema.optionalKey(Text(40)),
  boardGrade: Schema.optionalKey(Text(40)),
  /** Free text, such as "12 x 10 x 8 in". */
  dimensions: Schema.optionalKey(Text(40)),
  colours: Schema.optionalKey(Text(60)),
  closure: Schema.optionalKey(Text(40)),
  customerRef: Schema.optionalKey(Text(30)),
  /** One to six quantities to price, as OrderlineBOX's six. */
  quantities: Schema.Array(RequestQuantity).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
});
export type RequestQuoteInput = typeof RequestQuoteInput.Type;

export const RequestOrderInput = Schema.Struct({
  ...ContactFields,
  /** One of the items the page offers: the customer's own, ordered before. */
  specNo: ItemNo.check(Schema.isMaxLength(20)),
  quantity: RequestQuantity,
  customerPo: Schema.optionalKey(Text(30)),
  /** When they want it: today or later. */
  wantedOn: IsoDate,
});
export type RequestOrderInput = typeof RequestOrderInput.Type;

/** An item the customer can ask to repeat. No prices. */
export class PortalItem extends Schema.Class<PortalItem>("PortalItem")({
  specNo: Schema.String,
  description: Schema.String,
  /** The customer's own reference for it; empty without one. */
  customerRef: Schema.String,
  lastOrderedOn: Schema.NullOr(IsoDate),
}) {}

/** A request as its customer sees it. */
export class PortalRequestView extends Schema.Class<PortalRequestView>("PortalRequestView")({
  id: RowId,
  kind: PortalRequestKind,
  status: PortalRequestStatus,
  createdAt: Schema.Date,
  /** A quote request's description, or the item's for an order request. */
  summary: Schema.String,
  /** A quote request's quantities, or an order request's one. */
  quantities: Schema.Array(Schema.Int),
  customerPo: Schema.String,
  wantedOn: Schema.NullOr(IsoDate),
  /** Staff's answer; empty without one. */
  reply: Schema.String,
  /** The quote it became. */
  quoteNo: Schema.NullOr(Schema.Int),
  /** The order it became. */
  orderNo: Schema.NullOr(Schema.Int),
}) {}

export class PortalRequestsView extends Schema.Class<PortalRequestsView>("PortalRequestsView")({
  /** What they can ask to repeat, most recently ordered first. */
  items: Schema.Array(PortalItem),
  /** Their requests, newest first. */
  requests: Schema.Array(PortalRequestView),
}) {}

/**
 * For customers: no `Authentication` middleware. The token of a customer-wide link with
 * requests allowed is the only key; any other token fails as `StatusLinkInvalid`.
 */
export class PortalRequestRpcs extends RpcGroup.make(
  Rpc.make("getPortalRequests", {
    payload: { token: Schema.String.check(Schema.isMaxLength(64)) },
    success: PortalRequestsView,
    error: StatusLinkInvalid,
  }),
  Rpc.make("requestQuote", {
    payload: RequestQuoteInput,
    success: PortalRequestView,
    error: Schema.Union([StatusLinkInvalid, ValidationFailed]),
  }),
  /** `ValidationFailed` for an item that isn't theirs to repeat, or a day that has passed. */
  Rpc.make("requestOrder", {
    payload: RequestOrderInput,
    success: PortalRequestView,
    error: Schema.Union([StatusLinkInvalid, ValidationFailed]),
  }),
) {}

// ---------------------------------------------------------------------------------------
// What staff see

/** A request as staff see it. Contact details are blanked without `contacts.view`. */
export class CustomerRequest extends Schema.Class<CustomerRequest>("CustomerRequest")({
  id: RowId,
  kind: PortalRequestKind,
  status: PortalRequestStatus,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The customer's credit status, so staff see an account on stop before accepting. */
  creditStatus: Schema.String,
  statusLinkHint: Schema.String,
  createdAt: Schema.Date,
  contactName: Schema.String,
  contactEmail: Schema.String,
  contactPhone: Schema.String,
  customerRef: Schema.String,
  notes: Schema.String,
  description: Schema.String,
  style: Schema.String,
  boardGrade: Schema.String,
  dimensions: Schema.String,
  colours: Schema.String,
  closure: Schema.String,
  quantities: Schema.Array(Schema.Int),
  specNo: Schema.NullOr(Schema.String),
  /** The item's description, for an order request. */
  itemDescription: Schema.String,
  customerPo: Schema.String,
  wantedOn: Schema.NullOr(IsoDate),
  reply: Schema.String,
  quoteNo: Schema.NullOr(Schema.Int),
  orderNo: Schema.NullOr(Schema.Int),
  decidedAt: Schema.NullOr(Schema.Date),
  decidedBy: Schema.NullOr(Schema.String),
}) {}

export const CustomerRequestFilter = Schema.Struct({
  kind: Schema.optionalKey(PortalRequestKind),
  status: Schema.optionalKey(PortalRequestStatus),
  customerCode: Schema.optionalKey(AccountCode),
});
export type CustomerRequestFilter = typeof CustomerRequestFilter.Type;

/** What staff tell the customer; shown on the customer's page. */
const Reply = Schema.optionalKey(Text(1000));

export const AcceptQuoteRequestInput = Schema.Struct({
  id: RowId,
  /** The kind of quote to start. */
  quoteType: QuoteTypeId,
  reply: Reply,
});
export type AcceptQuoteRequestInput = typeof AcceptQuoteRequestInput.Type;

/**
 * Raises the order through order entry, so its rules apply (accounts on stop, prospects,
 * approved item versions, minimum order values). Omitted fields take the request's.
 */
export const AcceptOrderRequestInput = Schema.Struct({
  id: RowId,
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  dueOn: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String),
  /** The price staff accepted; omit for the proposed one. */
  price: Schema.optionalKey(
    Schema.Number.check(within("price")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  reply: Reply,
});
export type AcceptOrderRequestInput = typeof AcceptOrderRequestInput.Type;

/**
 * `InvalidState` when the request was already accepted or declined. Declining needs what
 * accepting it would (`estimating.edit` for a quote request, `orders.edit` for an order one).
 */
export class CustomerRequestRpcs extends RpcGroup.make(
  /** Newest first; at most 500. */
  Rpc.make("listCustomerRequests", {
    payload: CustomerRequestFilter,
    success: Schema.Array(CustomerRequest),
  }),
  /** `listCustomerRequests` a page at a time, with no cap. */
  Rpc.make("pageCustomerRequests", {
    payload: { ...CustomerRequestFilter.fields, ...PageRequest },
    success: ListPage(CustomerRequest),
  }),
  Rpc.make("getCustomerRequest", {
    payload: { id: RowId },
    success: CustomerRequest,
    error: NotFound,
  }),
  /** Starts a quote for the customer with the request's details in its notes. */
  Rpc.make("acceptQuoteRequest", {
    payload: AcceptQuoteRequestInput,
    success: CustomerRequest,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("acceptOrderRequest", {
    payload: AcceptOrderRequestInput,
    success: CustomerRequest,
    error: Schema.Union([
      NeedsConfirming,
      Forbidden,
      NotFound,
      InvalidState,
      ValidationFailed,
      OrderLineRefused,
    ]),
  }),
  Rpc.make("declineCustomerRequest", {
    payload: { id: RowId, reply: Text(1000) },
    success: CustomerRequest,
    error: Schema.Union([Forbidden, NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
