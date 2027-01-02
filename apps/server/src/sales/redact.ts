import {
  AcknowledgementLine,
  isPriceChange,
  OrderAcknowledgement,
  OrderItem,
  OrderItemBreak,
  OrderLineAmendmentPreview,
  OrderLineItemChangePreview,
  OrderLinePreview,
  OrderLinePriceChange,
  OrderLinePriceCut,
  OtherLinePrice,
  type Permission,
  type PriceHold,
  SalesOrder,
  SalesOrderCharge,
  SalesOrderLine,
  SalesOrderLineAmendment,
  SalesOrderLineCreated,
  SalesOrderSummary,
  type StaffUser,
} from "@rl-one/domain";
import { nameOnly, seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { redactLastOrder } from "./lastOrder.ts";

/**
 * A `Row` as a user may see it: each permission they lack puts its fields in place of the row's,
 * in the order given.
 */
const without =
  <A extends object>(
    Row: new (fields: A) => A,
    hidden: Partial<Record<Permission, Partial<A> | ((row: A) => Partial<A>)>>,
  ) =>
  (user: StaffUser, row: A): A => {
    let seen = row;
    for (const [permission, blank] of Object.entries(hidden)) {
      if (user.can(permission as Permission)) continue;
      seen = { ...seen, ...(typeof blank === "function" ? blank(seen) : blank) };
    }
    return seen === row ? row : new Row(seen);
  };

/** A price hold without what is in dispute for staff without `prices.view`. */
export const redactHold = (user: StaffUser, hold: PriceHold | null): PriceHold | null =>
  hold === null || user.can("prices.view") ? hold : { ...hold, reason: "" };

export const redactOrderLine = without(SalesOrderLine, {
  "prices.view": {
    price: null,
    lineValue: null,
    outstandingValue: null,
    preIncreasePrice: null,
    rolledBackFrom: null,
    belowMinOrderValue: null,
    palletPrice: null,
  },
  "costs.view": { costPrice: null },
});

export const redactCharge = without(SalesOrderCharge, { "prices.view": { value: null } });

export const redactOrderSummary = without(SalesOrderSummary, {
  "prices.view": { orderValue: null, outstandingValue: null },
});

const redactAmendment = without(SalesOrderLineAmendment, {
  "prices.view": { oldPrice: null, newPrice: null },
  "costs.view": { oldCostPrice: null, newCostPrice: null },
});

/** Its reasons may name a price, and why it needs approval a margin. */
const redactPriceChange = without(OrderLinePriceChange, {
  "prices.view": {
    oldPrice: null,
    newPrice: null,
    oldPalletPrice: null,
    newPalletPrice: null,
    reason: "",
    approvalWhy: "",
  },
  "margins.view": { approvalWhy: "" },
});

const redactPriceCut = without(OrderLinePriceCut, {
  "prices.view": { fromPrice: null, price: null, reason: "" },
});

export const redactItemChangePreview = without(OrderLineItemChangePreview, {
  "prices.view": { price: null, newPrice: null, palletPrice: null, newPalletPrice: null },
  "costs.view": { costPrice: null, newCostPrice: null },
});

const withoutPrices = (lines: ReadonlyArray<OtherLinePrice>) =>
  lines.map((l) => new OtherLinePrice({ ...l, price: null, newPrice: null }));

export const redactAmendmentPreview = without(OrderLineAmendmentPreview, {
  "prices.view": ({ otherLines }) => ({
    price: null,
    repricedPrice: null,
    repriceSource: null,
    repriceNote: "",
    minimum: null,
    otherLines: withoutPrices(otherLines),
  }),
  "costs.view": { costPrice: null, newCostPrice: null },
});

/** What a customer can order, without break prices and quoted charges. */
export const redactOrderItem = without(OrderItem, {
  "prices.view": ({ breaks }) => ({
    breaks: breaks.map((b) => new OrderItemBreak({ ...b, price: null, minOrderValue: null })),
    quoteCharges: [],
  }),
});

export const redactLinePreview = without(OrderLinePreview, {
  // No phone number or email typed in a job's notes.
  "contacts.view": ({ itemHistory }) => {
    const { lastJobNote } = itemHistory;
    return {
      itemHistory: {
        ...itemHistory,
        lastJobNote: lastJobNote && { ...lastJobNote, note: withoutContacts(lastJobNote.note) },
      },
    };
  },
  "costs.view": { belowCost: null },
  "margins.view": ({ priceCut }) =>
    priceCut === null || priceCut.needsApproval === null
      ? {}
      : { priceCut: { ...priceCut, needsApproval: "it is below the minimum margin" } },
  "prices.view": ({ otherLines, lastOrder }) => ({
    belowCost: null,
    priceCut: null,
    proposed: null,
    options: [],
    price: null,
    lineValue: null,
    orderQuantityValue: null,
    otherLines: withoutPrices(otherLines),
    minimum: null,
    palletPrice: null,
    palletPriceCad: null,
    lastOrder: redactLastOrder(lastOrder),
  }),
});

/**
 * An order as `user` may see it: line and charge money as above, and without `contacts.view`
 * no phone numbers or emails in its instructions and no cash-account flag (a payment term).
 */
export const redactOrder = (user: StaffUser, order: SalesOrder): SalesOrder =>
  new SalesOrder({
    ...order,
    ...(seesContacts(user)
      ? {}
      : {
          customerCashAccount: false,
          specialInstructions: withoutContacts(order.specialInstructions),
          contactId: null,
          contactName: "",
        }),
    priceHold: redactHold(user, order.priceHold),
    prepayment:
      order.prepayment === null || user.can("prices.view")
        ? order.prepayment
        : {
            ...order.prepayment,
            asked: null,
            paid: null,
            payments: order.prepayment.payments.map((p) => ({ ...p, amount: null })),
          },
    lines: order.lines.map((l) => redactOrderLine(user, l)),
    charges: order.charges.map((c) => redactCharge(user, c)),
    amendments: order.amendments.map((a) => redactAmendment(user, a)),
    priceChanges: order.priceChanges.map((c) => redactPriceChange(user, c)),
    priceCuts: order.priceCuts.map((c) => redactPriceCut(user, c)),
  });

export const redactLineCreated = (
  user: StaffUser,
  { order, line }: SalesOrderLineCreated,
): SalesOrderLineCreated =>
  new SalesOrderLineCreated({ order: redactOrder(user, order), line: redactOrderLine(user, line) });

type AckChanges = OrderAcknowledgement["changes"];
/** That something changed, without from what to what. */
const unsaid = (changes: AckChanges, hide: (change: AckChanges[number]) => boolean) =>
  changes.map((c) => (hide(c) ? { ...c, from: null, to: null } : c));

/** Without `contacts.view` the names on its addresses stay. */
export const redactAcknowledgement = without(OrderAcknowledgement, {
  "prices.view": (ack) => ({
    changes: unsaid(ack.changes, isPriceChange),
    lines: ack.lines.map(
      (l) => new AcknowledgementLine({ ...l, price: null, lineValue: null, palletPrice: null }),
    ),
    charges: ack.charges.map((c) => new SalesOrderCharge({ ...c, value: null })),
    total: null,
  }),
  "contacts.view": (ack) => ({
    changes: unsaid(ack.changes, (c) => c.field === "ship_to"),
    lines: ack.lines.map(
      (l) => new AcknowledgementLine({ ...l, shipTo: l.shipTo && nameOnly(l.shipTo) }),
    ),
    invoiceAddress: nameOnly(ack.invoiceAddress),
    deliveryAddress: ack.deliveryAddress && nameOnly(ack.deliveryAddress),
    paymentTerms: "",
    orderedBy: "",
    specialInstructions: withoutContacts(ack.specialInstructions),
  }),
});
