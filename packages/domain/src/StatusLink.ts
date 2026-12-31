import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  NotFound,
  PositiveInt,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import { ProofContentType } from "./Despatch.ts";
import { orderProgresses, statusLinkStates } from "./literals.ts";
import { SalesOrderStatus } from "./SalesOrder.ts";

/**
 * Order-status links (docs/auth.md, "Customer pages"): a read-only page under `/s/<token>`
 * that shows a customer how their order is getting on, without signing in. Staff create,
 * copy, replace and revoke links (`StatusLinkRpcs`, staff only); the page reads through
 * `OrderStatusRpcs`, which has no `Authentication` middleware.
 *
 * The token is 32 random bytes (256 bits) in base64url: guessing one is pointless. Only its
 * SHA-256 is stored, so the full link is shown once, when it is created (or replaced). Unknown, malformed,
 * revoked and expired tokens all fail the same way (`StatusLinkInvalid`), so the page never
 * says which.
 */

/** `active` works; `revoked` was turned off by staff; `expired` is past its last day. */
export const StatusLinkState = Schema.Literals(statusLinkStates);
export type StatusLinkState = typeof StatusLinkState.Type;

/** A link as staff see it. Never carries the token itself. */
export class StatusLink extends Schema.Class<StatusLink>("StatusLink")({
  id: RowId,
  customerCode: AccountCode,
  /** The order it shows; null shows every open order of the customer. */
  orderNo: Schema.NullOr(Schema.Int),
  /** The customer's PO; empty without one, or for a customer's link. */
  customerPo: Schema.String,
  /** The token's first characters, to tell links apart. */
  tokenHint: Schema.String,
  /** The last day it works; null never expires. */
  expiresOn: Schema.NullOr(IsoDate),
  state: StatusLinkState,
  createdAt: Schema.Date,
  /** Who created it (their name, else email); null if unknown. */
  createdBy: Schema.NullOr(Schema.String),
  revokedAt: Schema.NullOr(Schema.Date),
  revokedBy: Schema.NullOr(Schema.String),
  /** When the page was last opened with it; null if never. */
  lastViewedAt: Schema.NullOr(Schema.Date),
  viewCount: Schema.Int,
  /** The customer may send quote and order requests through it (customer-wide links only). */
  allowRequests: Schema.Boolean,
}) {}

/** A new link and its token: the only time the token leaves the server. */
export class StatusLinkCreated extends Schema.Class<StatusLinkCreated>("StatusLinkCreated")({
  link: StatusLink,
  /** Put after `/s/` to make the URL to send. */
  token: Schema.String,
}) {}

/**
 * Exactly one of `orderNo` (that order's links) and `customerCode` (the customer's links
 * for all their open orders).
 */
export const StatusLinkScope = Schema.Struct({
  orderNo: Schema.optionalKey(PositiveInt),
  customerCode: Schema.optionalKey(AccountCode),
});
export type StatusLinkScope = typeof StatusLinkScope.Type;

export const CreateStatusLinkInput = Schema.Struct({
  ...StatusLinkScope.fields,
  /** The last day the link works (today or later); omit for no expiry. */
  expiresOn: Schema.optionalKey(IsoDate),
  /** Let the customer send quote and order requests through it (a customer's link only). */
  allowRequests: Schema.optionalKey(Schema.Boolean),
});
export type CreateStatusLinkInput = typeof CreateStatusLinkInput.Type;

export class StatusLinkRpcs extends RpcGroup.make(
  /** The scope's links, newest first, revoked and expired ones included. */
  Rpc.make("listStatusLinks", {
    payload: StatusLinkScope,
    success: Schema.Array(StatusLink),
    error: ValidationFailed,
  }),
  /** A new link for an order (not cancelled) or a customer; returns its token once. */
  Rpc.make("createStatusLink", {
    payload: CreateStatusLinkInput,
    success: StatusLinkCreated,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Turns a link off for good (now, by the caller). Revoking it again changes nothing. */
  Rpc.make("revokeStatusLink", {
    payload: { id: RowId },
    success: StatusLink,
    error: NotFound,
  }),
  /**
   * For a lost link: in one step, revokes an active link (now, by the caller) and creates a
   * new one with the same scope, last day and requests setting; returns the new token once.
   * Fails with `InvalidState` when the link is no longer active, or its order is cancelled.
   */
  Rpc.make("replaceStatusLink", {
    payload: { id: RowId },
    success: StatusLinkCreated,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}

// ---------------------------------------------------------------------------------------
// What the customer sees

/**
 * A line's progress as the customer reads it: entered and nothing planned yet, on order (goods we
 * buy in, not here yet), waiting for its board, planned but not started, being made, here and
 * waiting to ship, part of it shipped, or all of it shipped.
 */
export const OrderProgress = Schema.Literals(orderProgresses);
export type OrderProgress = typeof OrderProgress.Type;

/** What shipped on one BOL (confirmed despatches only). */
export class OrderStatusShipment extends Schema.Class<OrderStatusShipment>("OrderStatusShipment")({
  /** Our BOL number, as on the paper that came with the goods. */
  despatchNo: Schema.Int,
  date: IsoDate,
  quantity: Schema.Number,
  /** The day our driver delivered it; null until then, for a carrier's, or when refused. */
  deliveredOn: Schema.NullOr(IsoDate),
  /** Who signed for it at the door; null when `deliveredOn` is. */
  receivedBy: Schema.NullOr(Schema.String),
  /**
   * The signed proof can be opened (`getOrderStatusProof`): the customer's copy of what our
   * driver recorded (no photo), else the scan staff uploaded and let the customer see.
   */
  hasProof: Schema.Boolean,
  /** The carrier that took it, and its PRO (tracking) number; "" unless a carrier did. */
  carrier: Schema.String,
  proNumber: Schema.String,
}) {}

/** One call-off of a line delivered in instalments, in date order. */
export class OrderStatusCallOff extends Schema.Class<OrderStatusCallOff>("OrderStatusCallOff")({
  /** 1, 2, 3 ... in date order. */
  seq: PositiveInt,
  dueOn: IsoDate,
  quantity: Schema.Number,
  /** The customer's own call-off reference; empty if they gave none. */
  reference: Schema.String,
  despatchedQty: Schema.Number,
  progress: OrderProgress,
  /** As the line's `eta`, for this instalment. */
  eta: Schema.NullOr(IsoDate),
}) {}

export class OrderStatusLine extends Schema.Class<OrderStatusLine>("OrderStatusLine")({
  lineNo: Schema.Int,
  description: Schema.String,
  /** The customer's own part number for the item; empty when we hold none. */
  customerPartNo: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  progress: OrderProgress,
  /**
   * When the next delivery should ship: the day it is due (the line's due date, or its next
   * call-off's), or later if the job's plan finishes too late for that. Null once it has all
   * shipped, or when that day has passed (to be confirmed).
   */
  eta: Schema.NullOr(IsoDate),
  /** The line's call-offs; empty when it ships as one. */
  callOffs: Schema.Array(OrderStatusCallOff),
  shipments: Schema.Array(OrderStatusShipment),
}) {}

/**
 * One order on the status page: no prices, costs, notes, account details or staff names.
 * Cancelled lines are left out.
 */
export class OrderStatusOrder extends Schema.Class<OrderStatusOrder>("OrderStatusOrder")({
  orderNo: Schema.Int,
  customerPo: Schema.String,
  orderDate: IsoDate,
  status: SalesOrderStatus,
  lines: Schema.Array(OrderStatusLine),
}) {}

export class OrderStatusView extends Schema.Class<OrderStatusView>("OrderStatusView")({
  /** `order`: one order's link; `customer`: every open order of the customer. */
  scope: Schema.Literals(["order", "customer"]),
  orders: Schema.Array(OrderStatusOrder),
  /** The customer may send quote and order requests from the page (`PortalRequestRpcs`). */
  requests: Schema.Boolean,
  /** The business day the ETAs were worked out on. */
  asOf: IsoDate,
}) {}

/** The one answer for a token that doesn't open a page, whatever the reason. */
export class StatusLinkInvalid extends Schema.TaggedError<StatusLinkInvalid>()(
  "StatusLinkInvalid",
  {},
) {}

/**
 * The customer's copy of a signed delivery (BOL number, when, who signed and the signature), or
 * the signed BOL staff uploaded for the customer to see.
 */
export class OrderStatusProof extends Schema.Class<OrderStatusProof>("OrderStatusProof")({
  /** A JPEG as the driver's phone drew it, or what was uploaded. */
  contentType: ProofContentType,
  data: Schema.Uint8ArrayFromBase64,
}) {}

/** For customers: no `Authentication` middleware. The token is the only key. */
export class OrderStatusRpcs extends RpcGroup.make(
  /** The page. Reading it is not a view: the website reads it to write the page's HTML. */
  Rpc.make("getOrderStatus", {
    payload: { token: Schema.String },
    success: OrderStatusView,
    error: StatusLinkInvalid,
  }),
  /**
   * The signed proof of a BOL the page shows (`hasProof`). A BOL that isn't on the link's
   * orders, or has no customer's copy, answers as an invalid link does.
   */
  Rpc.make("getOrderStatusProof", {
    payload: { token: Schema.String, despatchNo: PositiveInt },
    success: OrderStatusProof,
    error: StatusLinkInvalid,
  }),
  /**
   * Counts one view of a link (`viewCount`, `lastViewedAt`), sent by the browser once it shows
   * the page, so email scanners and link previews, which only fetch the HTML, are not counted.
   * A token that opens nothing counts nothing, and the answer doesn't say so.
   */
  Rpc.make("countOrderStatusView", { payload: { token: Schema.String } }),
) {}
