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
 * Order-status links (docs/auth.md, "Customer pages"): a read-only page under `/s/<token>` that
 * shows a customer their order without signing in. The token is 32 random bytes in base64url. Only
 * its SHA-256 is stored, so the full link is shown once, when it is created or replaced. Unknown,
 * malformed, revoked and expired tokens all fail the same way (`StatusLinkInvalid`), so the page
 * never says which.
 */

/** `revoked`: turned off by staff. `expired`: past its last day. */
export const StatusLinkState = Schema.Literals(statusLinkStates);

/** A link as staff see it. Never carries the token itself. */
export class StatusLink extends Schema.Class<StatusLink>("StatusLink")({
  id: RowId,
  customerCode: AccountCode,
  /** Null shows every open order of the customer. */
  orderNo: Schema.NullOr(Schema.Int),
  /** Empty without one, or for a customer's link. */
  customerPo: Schema.String,
  /** The token's first characters, to tell links apart. */
  tokenHint: Schema.String,
  /** The last day it works; null never expires. */
  expiresOn: Schema.NullOr(IsoDate),
  state: StatusLinkState,
  createdAt: Schema.Date,
  /** Their name, else email; null if unknown. */
  createdBy: Schema.NullOr(Schema.String),
  revokedAt: Schema.NullOr(Schema.Date),
  revokedBy: Schema.NullOr(Schema.String),
  lastViewedAt: Schema.NullOr(Schema.Date),
  viewCount: Schema.Int,
  /** Quote and order requests (customer-wide links only). */
  allowRequests: Schema.Boolean,
}) {}

/** The only time the token leaves the server. */
export class StatusLinkCreated extends Schema.Class<StatusLinkCreated>("StatusLinkCreated")({
  link: StatusLink,
  /** Put after `/s/` to make the URL to send. */
  token: Schema.String,
}) {}

/**
 * Exactly one: `orderNo` (that order's links) or `customerCode` (its links for all their open
 * orders).
 */
export const StatusLinkScope = Schema.Struct({
  orderNo: Schema.optionalKey(PositiveInt),
  customerCode: Schema.optionalKey(AccountCode),
});
export type StatusLinkScope = typeof StatusLinkScope.Type;

export const CreateStatusLinkInput = Schema.Struct({
  ...StatusLinkScope.fields,
  /** The last day it works (today or later); omit for no expiry. */
  expiresOn: Schema.optionalKey(IsoDate),
  /** Quote and order requests (a customer's link only). */
  allowRequests: Schema.optionalKey(Schema.Boolean),
});
export type CreateStatusLinkInput = typeof CreateStatusLinkInput.Type;

export class StatusLinkRpcs extends RpcGroup.make(
  /** Newest first, revoked and expired ones included. */
  Rpc.make("listStatusLinks", {
    payload: StatusLinkScope,
    success: Schema.Array(StatusLink),
    error: ValidationFailed,
  }),
  /** For an order (not cancelled) or a customer. */
  Rpc.make("createStatusLink", {
    payload: CreateStatusLinkInput,
    success: StatusLinkCreated,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** For good. Revoking it again changes nothing. */
  Rpc.make("revokeStatusLink", {
    payload: { id: RowId },
    success: StatusLink,
    error: NotFound,
  }),
  /**
   * For a lost link: in one step, revokes an active link and creates one with the same scope, last
   * day and requests setting. `InvalidState` when the link is no longer active, or its order is
   * cancelled.
   */
  Rpc.make("replaceStatusLink", {
    payload: { id: RowId },
    success: StatusLinkCreated,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}

// ---------------------------------------------------------------------------------------
// What the customer sees

/** As the customer reads it. On order: goods we buy in, not here yet. */
export const OrderProgress = Schema.Literals(orderProgresses);
export type OrderProgress = typeof OrderProgress.Type;

/** Confirmed despatches only. */
export class OrderStatusShipment extends Schema.Class<OrderStatusShipment>("OrderStatusShipment")({
  /** As on the paper that came with the goods. */
  despatchNo: Schema.Int,
  date: IsoDate,
  quantity: Schema.Number,
  /** By our driver; null until then, for a carrier's, or when refused. */
  deliveredOn: Schema.NullOr(IsoDate),
  /** Null when `deliveredOn` is. */
  receivedBy: Schema.NullOr(Schema.String),
  /**
   * The signed proof can be opened (`getOrderStatusProof`): the customer's copy of what our driver
   * recorded, else the scan staff uploaded and let the customer see.
   */
  hasProof: Schema.Boolean,
  /** The carrier and its PRO (tracking) number; "" unless a carrier took it. */
  carrier: Schema.String,
  proNumber: Schema.String,
}) {}

export class OrderStatusCallOff extends Schema.Class<OrderStatusCallOff>("OrderStatusCallOff")({
  /** 1, 2, 3 ... in date order. */
  seq: PositiveInt,
  dueOn: IsoDate,
  quantity: Schema.Number,
  /** The customer's own; empty if they gave none. */
  reference: Schema.String,
  despatchedQty: Schema.Number,
  progress: OrderProgress,
  /** As the line's `eta`, for this instalment. */
  eta: Schema.NullOr(IsoDate),
}) {}

export class OrderStatusLine extends Schema.Class<OrderStatusLine>("OrderStatusLine")({
  lineNo: Schema.Int,
  description: Schema.String,
  /** The customer's own; empty when we hold none. */
  customerPartNo: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  progress: OrderProgress,
  /**
   * When the next delivery should ship: the day it is due, or later if the job's plan finishes too
   * late for that. Null once it has all shipped, or when that day has passed (to be confirmed).
   */
  eta: Schema.NullOr(IsoDate),
  /** Empty when it ships as one. */
  callOffs: Schema.Array(OrderStatusCallOff),
  shipments: Schema.Array(OrderStatusShipment),
}) {}

/** No prices, costs, notes, account details or staff names. Cancelled lines are left out. */
export class OrderStatusOrder extends Schema.Class<OrderStatusOrder>("OrderStatusOrder")({
  orderNo: Schema.Int,
  customerPo: Schema.String,
  orderDate: IsoDate,
  status: SalesOrderStatus,
  lines: Schema.Array(OrderStatusLine),
}) {}

export class OrderStatusView extends Schema.Class<OrderStatusView>("OrderStatusView")({
  /** `customer`: every open order of the customer. */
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
 * The customer's copy of a signed delivery, or the signed BOL staff uploaded for the customer to
 * see.
 */
export class OrderStatusProof extends Schema.Class<OrderStatusProof>("OrderStatusProof")({
  /** A JPEG as the driver's phone drew it, or what was uploaded. */
  contentType: ProofContentType,
  data: Schema.Uint8ArrayFromBase64,
}) {}

/** For customers: no `Authentication` middleware. The token is the only key. */
export class OrderStatusRpcs extends RpcGroup.make(
  /** Reading it is not a view: the website reads it to write the page's HTML. */
  Rpc.make("getOrderStatus", {
    payload: { token: Schema.String },
    success: OrderStatusView,
    error: StatusLinkInvalid,
  }),
  /**
   * A BOL that isn't on the link's orders, or has no customer's copy, answers as an invalid link
   * does.
   */
  Rpc.make("getOrderStatusProof", {
    payload: { token: Schema.String, despatchNo: PositiveInt },
    success: OrderStatusProof,
    error: StatusLinkInvalid,
  }),
  /**
   * Counts one view, sent by the browser once it shows the page, so email scanners and link
   * previews are not counted. A token that opens nothing counts nothing, and the answer doesn't say
   * so.
   */
  Rpc.make("countOrderStatusView", { payload: { token: Schema.String } }),
) {}
