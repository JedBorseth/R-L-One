import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  ListPage,
  NotFound,
  PageRequest,
  Paging,
  Positive,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { InvoiceStatus } from "./Invoice.ts";
import { customerReturnDispositions, customerReturnReasons } from "./literals.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Customer returns (docs/quote-to-invoice-gaps.md 5.10): goods a customer sends back against
 * a despatch (BOL). Each line goes back into stock on a new pallet at what it cost when it was
 * despatched, or is scrapped (a loss at that cost, no stock). The return can reopen the order
 * lines so the quantity ships again, and is credited by a credit note raised from it or linked
 * to it, or marked as needing no credit. One recorded by mistake is cancelled, until it is credited. OrderlineBOX has only the
 * credit note's "Return Goods" tick (PCKt013); see docs/departures.md, "Customer returns are
 * recorded against the despatch".
 */

export const CustomerReturnReason = Schema.Literals(customerReturnReasons);
export type CustomerReturnReason = typeof CustomerReturnReason.Type;

export const CUSTOMER_RETURN_REASON_LABELS: Record<CustomerReturnReason, string> = {
  damaged: "Damaged",
  wrong_item: "Wrong item sent",
  quality: "Quality fault",
  over_delivered: "Delivered too many",
  not_ordered: "Not ordered",
  other: "Other",
};

export const CustomerReturnDisposition = Schema.Literals(customerReturnDispositions);
export type CustomerReturnDisposition = typeof CustomerReturnDisposition.Type;

export const CUSTOMER_RETURN_DISPOSITION_LABELS: Record<CustomerReturnDisposition, string> = {
  restock: "Back to stock",
  scrap: "Scrapped",
};

export const CustomerReturnLine = Schema.Struct({
  id: RowId,
  despatchLineId: RowId,
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  disposition: CustomerReturnDisposition,
  /** The pallet a restocked line came back on; null when scrapped. */
  palletId: Schema.NullOr(RowId),
  /** What one unit cost when despatched; null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  /** `quantity` at `unitCost`: stock value back, or the loss when scrapped. */
  value: Schema.NullOr(Schema.Number),
  /** The job making a scrapped line's goods again, unless cancelled. */
  replacementWoNo: Schema.NullOr(Schema.Int),
  /** How many that job makes: what the order still wanted, which can be fewer than came back. */
  replacementQty: Schema.NullOr(Schema.Number),
  /**
   * How many a job could make again now (`makeReturnReplacements`): the scrapped quantity of a
   * line that is to ship again, up to what its order line still wants. 0 once a job makes them,
   * and for a kit or an item bought in, which no job of ours replaces.
   */
  toReplace: Schema.Number,
});
export type CustomerReturnLine = typeof CustomerReturnLine.Type;

/** Why a return needs no credit, who said so and when. */
export const ReturnNoCredit = Schema.Struct({
  reason: Schema.String,
  at: Schema.Date,
  by: Schema.NullOr(Schema.String),
  /**
   * Nobody had to say so: its goods came off this invoice before it was issued. It waits for a
   * credit again when the invoice bills them after all. Null when somebody said it needs none.
   */
  takenOffInvoiceNo: Schema.NullOr(RowId),
});
export type ReturnNoCredit = typeof ReturnNoCredit.Type;

export const CustomerReturn = Schema.Struct({
  /** The return number. */
  returnNo: RowId,
  despatchNo: RowId,
  /** The despatch's invoice, the one a credit is raised against. */
  invoiceNo: Schema.NullOr(RowId),
  invoiceStatus: Schema.NullOr(InvoiceStatus),
  customerCode: Schema.String,
  customerName: Schema.String,
  returnedOn: IsoDate,
  reason: CustomerReturnReason,
  notes: Schema.String,
  /** Where restocked lines went; null when every line was scrapped. */
  locationCode: Schema.NullOr(Schema.String),
  /** The order lines reopened by what came back, to ship it again. */
  reopenLines: Schema.Boolean,
  /** The credit note for it, raised from it or linked; null while there is none. */
  creditNoteNo: Schema.NullOr(RowId),
  creditNoteStatus: Schema.NullOr(InvoiceStatus),
  /** Accounts said it needs no credit, and why: it is on nobody's list. Null otherwise. */
  noCredit: Schema.NullOr(ReturnNoCredit),
  totalQuantity: Schema.Number,
  /** What the scrapped lines cost; null without `costs.view`. */
  scrappedValue: Schema.NullOr(Schema.Number),
  lines: Schema.Array(CustomerReturnLine),
  /** Set when it was cancelled as recorded by mistake: it counts for nothing. */
  cancelledAt: Schema.NullOr(Schema.Date),
  cancelledByName: Schema.NullOr(Schema.String),
  cancelReason: Schema.String,
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
});
export type CustomerReturn = typeof CustomerReturn.Type;

/** Whether it still waits for a credit note, or for someone to say it needs none. */
export const returnToCredit = (r: CustomerReturn): boolean =>
  r.cancelledAt === null &&
  r.noCredit === null &&
  (r.creditNoteNo === null || r.creditNoteStatus === "void");

export const CustomerReturnLineInput = Schema.Struct({
  despatchLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  disposition: CustomerReturnDisposition,
});
export type CustomerReturnLineInput = typeof CustomerReturnLineInput.Type;

export const RecordCustomerReturnPayload = Schema.Struct({
  despatchNo: RowId,
  reason: CustomerReturnReason,
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  /** Default today. */
  returnedOn: Schema.optionalKey(IsoDate),
  /**
   * Take what came back off the order lines' despatched quantity, so it can ship again. A
   * line reopens when less than its quantity is then despatched. Default false: the lines
   * stay as they are, and the customer is credited instead.
   */
  reopenLines: Schema.optionalKey(Schema.Boolean),
  /** Where restocked lines go; defaults to the warehouse (WHSE). */
  locationCode: Schema.optionalKey(Code),
  lines: Schema.Array(CustomerReturnLineInput).check(Schema.isMinLength(1)),
});
export type RecordCustomerReturnPayload = typeof RecordCustomerReturnPayload.Type;

export const ListCustomerReturnsPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  despatchNo: Schema.optionalKey(RowId),
  /** Returns with a line of this sales order. */
  orderNo: Schema.optionalKey(RowId),
  /** Returns credited by this credit note. */
  creditNoteNo: Schema.optionalKey(RowId),
  /**
   * Only returns with a credit note (true), or still waiting for one (false: `returnToCredit`,
   * the "Returns to credit" queue).
   */
  credited: Schema.optionalKey(Schema.Boolean),
  returnedFrom: Schema.optionalKey(IsoDate),
  returnedTo: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListCustomerReturnsPayload = typeof ListCustomerReturnsPayload.Type;

export class CustomerReturnRpcs extends RpcGroup.make(
  Rpc.make("recordCustomerReturn", {
    payload: RecordCustomerReturnPayload,
    success: CustomerReturn,
    /**
     * InvalidState: the despatch is cancelled, a line is more than is left of it to return,
     * or a line to reopen is on a cancelled order line. ValidationFailed: a line is not on the
     * despatch or is listed twice, or a location was given with nothing to restock.
     * UnknownReference: the location.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  /**
   * Raises a job for each scrapped line the customer still wants (`CustomerReturnLine.toReplace`),
   * for its order line and linked to the return, and tells Production. InvalidState when there is
   * nothing to make again.
   */
  Rpc.make("makeReturnReplacements", {
    payload: { returnNo: RowId, dueOn: IsoDate },
    success: CustomerReturn,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listCustomerReturns", {
    payload: ListCustomerReturnsPayload,
    success: Schema.Array(CustomerReturn),
  }),
  /** `listCustomerReturns` a page at a time, with no cap. */
  Rpc.make("pageCustomerReturns", {
    payload: { ...ListCustomerReturnsPayload.fields, ...PageRequest },
    success: ListPage(CustomerReturn),
  }),
  Rpc.make("getCustomerReturn", {
    payload: { returnNo: RowId },
    success: CustomerReturn,
    error: NotFound,
  }),
  Rpc.make("creditCustomerReturn", {
    payload: {
      returnNo: RowId,
      /** Defaults to "Return <n>: <reason>". */
      narrative: Schema.optionalKey(Schema.String),
      /** Defaults to today. */
      creditDate: Schema.optionalKey(IsoDate),
      /** Defaults to "Return <n>". */
      creditRef: Schema.optionalKey(Schema.String),
      /** Charges of the invoice to credit with the goods, such as the pallets they went on. */
      charges: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ invoiceLineId: RowId, quantity: Positive.check(atMost("quantity")) }),
        ),
      ),
    },
    success: CustomerReturn,
    /**
     * Raises a credit note against the despatch's invoice for every line of the return, at
     * the invoiced price, without taking the goods back again (the return did), and for the
     * `charges` asked for. ValidationFailed: one is not a charge on that invoice.
     * InvalidState: the return already has a credit note or came off the invoice before it was
     * issued, the despatch has no invoice, the
     * invoice is not issued (or is void), or more is credited than is left to credit.
     */
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("linkCustomerReturnCredit", {
    payload: {
      returnNo: RowId,
      /** An existing credit note for the same customer; null unlinks it. */
      creditNoteNo: Schema.NullOr(RowId),
    },
    success: CustomerReturn,
    /**
     * ValidationFailed: not a credit note, another customer's, void, or one that took goods
     * back itself ("Return Goods", which would count them twice).
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The return needs no credit, and why (the customer pays for it all the same, or its pending
   * invoice was corrected); null puts it back on the list of returns to credit.
   */
  Rpc.make("setCustomerReturnNoCredit", {
    payload: {
      returnNo: RowId,
      reason: Schema.NullOr(Schema.String.check(Schema.isMaxLength(500))),
    },
    success: CustomerReturn,
    /** InvalidState: cancelled, or a credit note is on it. ValidationFailed: a blank reason. */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Undo a return recorded by mistake: restocked goods come off their pallets again, and order
   * lines it reopened count them as shipped again. It stays listed, cancelled, with the reason.
   */
  Rpc.make("cancelCustomerReturn", {
    payload: {
      returnNo: RowId,
      reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    },
    success: CustomerReturn,
    /**
     * InvalidState: already cancelled, credited (void the credit note first), restocked goods
     * are no longer on their pallet, or a reopened line has shipped again.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
