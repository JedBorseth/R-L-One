import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { RpcName } from "./RpcPermissions.ts";
import type { RlOneRpcs } from "./Rpcs.ts";
import { doubtfulDate, doubtfulDue } from "./Surprising.ts";

/**
 * The saves that ask "Is that right?" about a date (docs/surprising-numbers.md), and about which:
 * the date of a document that moves money, when it is far from today, and the day a new order or
 * PO line is due, when it has passed. `AuthenticationLive` asks for every one of them, so an RPC
 * listed here has `NeedsConfirming` among its errors (a test checks).
 */

type PayloadOf<Name extends RpcName> = Rpc.Payload<
  Extract<RpcGroup.Rpcs<typeof RlOneRpcs>, { readonly _tag: Name }>
>;

/** A date a save may leave out. */
type Given = string | null | undefined;
type Doubt = (today: string) => string | null;

const far =
  (what: string, date: Given): Doubt =>
  (today) =>
    date ? doubtfulDate(what, date, today) : null;
const due =
  (date: Given): Doubt =>
  (today) =>
    date ? doubtfulDue(date, today) : null;

interface Due {
  readonly dueOn?: Given;
}
const eachDue = (lines: ReadonlyArray<Due> = []): ReadonlyArray<Doubt> =>
  lines.map((l) => due(l.dueOn));

/** An order line's call-offs each have a day of their own, in place of the line's. */
const orderDue = (
  lines: ReadonlyArray<Due & { readonly callOffs?: ReadonlyArray<Due> | undefined }>,
) => lines.flatMap((l) => eachDue(l.callOffs && l.callOffs.length > 0 ? l.callOffs : [l]));

const ASKED: {
  readonly [Name in RpcName]?: (payload: PayloadOf<Name>) => ReadonlyArray<Doubt>;
} = {
  createDespatch: (p) => [far("ship date", p.despatchDate)],
  createDraftDespatch: (p) => [far("ship date", p.despatchDate)],
  confirmDraftDespatch: (p) => [far("ship date", p.despatchDate)],
  correctDespatch: (p) => [far("ship date", p.despatchDate)],

  issueInvoices: (p) => [far("invoice date", p.invoiceDate)],
  createManualInvoice: (p) => [far("invoice date", p.invoiceDate)],
  createDeposit: (p) => [far("invoice date", p.invoiceDate)],
  amendIssuedInvoice: (p) => [far("invoice date", p.invoiceDate)],
  createCreditNote: (p) => [far("credit date", p.creditDate)],
  createCreditOnAccount: (p) => [far("credit date", p.creditDate)],
  creditCustomerReturn: (p) => [far("credit date", p.creditDate)],

  allocatePurchaseInvoice: (p) => [far("invoice date", p.invoiceDate)],
  updatePurchaseInvoice: (p) => [far("invoice date", p.invoiceDate)],
  recordSupplierCredit: (p) => [far("credit date", p.creditDate)],

  // A day still to come is refused.
  receiveGoods: (p) => [far("date received", p.receivedOn)],
  receiveSupplierDelivery: (p) => [far("date received", p.receivedOn)],
  recordOrderPayment: (p) => [far("date received", p.receivedOn)],

  enterSalesOrder: (p) => orderDue(p.lines),
  addSalesOrderLines: (p) => orderDue(p.lines),
  createOrderFromSpec: (p) => [due(p.dueOn)],
  addOrderLine: (p) => [due(p.dueOn)],
  acceptOrderRequest: (p) => [due(p.dueOn)],
  convertQuote: (p) => [due(p.order?.requiredDate)],

  createPurchaseOrder: (p) => eachDue(p.lines),
  addPurchaseOrderLine: (p) => [due(p.line.dueOn)],
  enterBackToBackOrder: (p) => p.lines.flatMap((l) => [due(l.dueOn), due(l.requiredBy)]),
  raiseRollPurchaseOrder: (p) => [due(p.dueOn)],
  raiseJobBoardPurchaseOrders: (p) => eachDue(p.lines),
  raiseKitPartPurchaseOrders: (p) => eachDue(p.lines),
  raiseStockBoardPurchaseOrders: (p) => eachDue(p.lines),
  raiseBoughtInPurchaseOrders: (p) => eachDue(p.lines),
  raiseRollStockOrder: (p) => [due(p.dueOn)],
  raiseInkOrder: (p) => [due(p.dueOn)],
  raiseEmptyPalletOrder: (p) => [due(p.dueOn)],
  raiseOutworkOrder: (p) => [due(p.dueOn)],
  raiseLineOrder: (p) => [due(p.dueOn)],
  raiseSupplierRequestOrder: (p) => [due(p.dueOn)],
};

/** The saves that may ask about a date. */
export const DATES_ASKED = Object.keys(ASKED) as ReadonlyArray<RpcName>;

/** What is surprising about the dates a save holds, a sentence each. */
export const doubtsAboutDates = (
  name: RpcName,
  payload: unknown,
  today: string,
): ReadonlyArray<string> => {
  const datesOf = ASKED[name] as ((payload: unknown) => ReadonlyArray<Doubt>) | undefined;
  return (datesOf?.(payload) ?? []).map((ask) => ask(today)).filter((doubt) => doubt !== null);
};
