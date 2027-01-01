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

/** A price hold without what is in dispute for staff without `prices.view`. */
export const redactHold = (user: StaffUser, hold: PriceHold | null): PriceHold | null =>
  hold === null || user.can("prices.view") ? hold : { ...hold, reason: "" };

/** An order line as `user` may see it: price and value need `prices.view`, cost `costs.view`. */
export const redactOrderLine = (user: StaffUser, line: SalesOrderLine): SalesOrderLine => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return line;
  return new SalesOrderLine({
    ...line,
    price: prices ? line.price : null,
    lineValue: prices ? line.lineValue : null,
    outstandingValue: prices ? line.outstandingValue : null,
    preIncreasePrice: prices ? line.preIncreasePrice : null,
    rolledBackFrom: prices ? line.rolledBackFrom : null,
    belowMinOrderValue: prices ? line.belowMinOrderValue : null,
    palletPrice: prices ? line.palletPrice : null,
    costPrice: costs ? line.costPrice : null,
  });
};

export const redactCharge = (user: StaffUser, charge: SalesOrderCharge): SalesOrderCharge =>
  user.can("prices.view") ? charge : new SalesOrderCharge({ ...charge, value: null });

export const redactOrderSummary = (
  user: StaffUser,
  summary: SalesOrderSummary,
): SalesOrderSummary =>
  user.can("prices.view")
    ? summary
    : new SalesOrderSummary({ ...summary, orderValue: null, outstandingValue: null });

/** A line amendment's prices need `prices.view` and its cost prices `costs.view`. */
export const redactAmendment = (
  user: StaffUser,
  amendment: SalesOrderLineAmendment,
): SalesOrderLineAmendment => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return amendment;
  return new SalesOrderLineAmendment({
    ...amendment,
    oldPrice: prices ? amendment.oldPrice : null,
    newPrice: prices ? amendment.newPrice : null,
    oldCostPrice: costs ? amendment.oldCostPrice : null,
    newCostPrice: costs ? amendment.newCostPrice : null,
  });
};

/** A new item price awaiting approval: its prices need `prices.view`. */
export const redactPriceChange = (
  user: StaffUser,
  change: OrderLinePriceChange,
): OrderLinePriceChange =>
  user.can("prices.view")
    ? user.can("margins.view") || change.approvalWhy === ""
      ? change
      : new OrderLinePriceChange({ ...change, approvalWhy: "" })
    : new OrderLinePriceChange({
        ...change,
        oldPrice: null,
        newPrice: null,
        oldPalletPrice: null,
        newPalletPrice: null,
        reason: "",
        approvalWhy: "",
      });

/** A price cut: its prices and reason (which may name one) need `prices.view`. */
const redactPriceCut = (user: StaffUser, cut: OrderLinePriceCut): OrderLinePriceCut =>
  user.can("prices.view")
    ? cut
    : new OrderLinePriceCut({ ...cut, fromPrice: null, price: null, reason: "" });

const withoutMargin = (priceCut: OrderLinePreview["priceCut"], user: StaffUser) =>
  priceCut === null || priceCut.needsApproval === null || user.can("margins.view")
    ? priceCut
    : { ...priceCut, needsApproval: "it is below the minimum margin" };

/** An item change preview without the prices (`prices.view`) or costs (`costs.view`). */
export const redactItemChangePreview = (
  user: StaffUser,
  preview: OrderLineItemChangePreview,
): OrderLineItemChangePreview => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return preview;
  return new OrderLineItemChangePreview({
    ...preview,
    ...(prices ? {} : { price: null, newPrice: null, palletPrice: null, newPalletPrice: null }),
    ...(costs ? {} : { costPrice: null, newCostPrice: null }),
  });
};

const withoutPrices = (lines: ReadonlyArray<OtherLinePrice>) =>
  lines.map((l) => new OtherLinePrice({ ...l, price: null, newPrice: null }));

/** An amendment preview without the prices (`prices.view`) or costs (`costs.view`). */
export const redactAmendmentPreview = (
  user: StaffUser,
  preview: OrderLineAmendmentPreview,
): OrderLineAmendmentPreview => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return preview;
  return new OrderLineAmendmentPreview({
    ...preview,
    ...(prices
      ? {}
      : {
          price: null,
          repricedPrice: null,
          repriceSource: null,
          repriceNote: "",
          minimum: null,
          otherLines: withoutPrices(preview.otherLines),
        }),
    ...(costs ? {} : { costPrice: null, newCostPrice: null }),
  });
};

/** What a customer can order, without break prices and quoted charges (`prices.view`). */
export const redactOrderItem = (user: StaffUser, item: OrderItem): OrderItem =>
  user.can("prices.view")
    ? item
    : new OrderItem({
        ...item,
        breaks: item.breaks.map(
          (b) => new OrderItemBreak({ ...b, price: null, minOrderValue: null }),
        ),
        quoteCharges: [],
      });

/** A line's price preview says nothing without `prices.view`. */
export const redactLinePreview = (user: StaffUser, seen: OrderLinePreview): OrderLinePreview => {
  const { lastJobNote } = seen.itemHistory;
  // No phone number or email typed in a job's notes without `contacts.view`.
  const preview =
    lastJobNote === null || seesContacts(user)
      ? seen
      : new OrderLinePreview({
          ...seen,
          itemHistory: {
            ...seen.itemHistory,
            lastJobNote: { ...lastJobNote, note: withoutContacts(lastJobNote.note) },
          },
        });
  if (user.can("prices.view")) {
    return user.can("costs.view") && user.can("margins.view")
      ? preview
      : new OrderLinePreview({
          ...preview,
          priceCut: withoutMargin(preview.priceCut, user),
          belowCost: user.can("costs.view") ? preview.belowCost : null,
        });
  }
  return new OrderLinePreview({
    ...preview,
    belowCost: null,
    priceCut: null,
    proposed: null,
    options: [],
    price: null,
    lineValue: null,
    orderQuantityValue: null,
    otherLines: withoutPrices(preview.otherLines),
    minimum: null,
    palletPrice: null,
    palletPriceCad: null,
    lastOrder: redactLastOrder(preview.lastOrder),
  });
};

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
  created: SalesOrderLineCreated,
): SalesOrderLineCreated =>
  new SalesOrderLineCreated({
    order: redactOrder(user, created.order),
    line: redactOrderLine(user, created.line),
  });

/**
 * The acknowledgement without its prices, values and total for staff without `prices.view`,
 * and without its addresses (names stay), payment terms and any phone number or email in
 * its instructions for staff without `contacts.view`.
 */
export const redactAcknowledgement = (
  user: StaffUser,
  ack: OrderAcknowledgement,
): OrderAcknowledgement => {
  const prices = user.can("prices.view");
  const contacts = seesContacts(user);
  if (prices && contacts) return ack;
  return new OrderAcknowledgement({
    ...ack,
    changes: ack.changes.map((c) =>
      (isPriceChange(c) && !prices) || (c.field === "ship_to" && !contacts)
        ? { ...c, from: null, to: null }
        : c,
    ),
    lines: ack.lines.map(
      (l) =>
        new AcknowledgementLine({
          ...l,
          ...(prices ? {} : { price: null, lineValue: null, palletPrice: null }),
          ...(contacts ? {} : { shipTo: l.shipTo && nameOnly(l.shipTo) }),
        }),
    ),
    ...(prices
      ? {}
      : {
          charges: ack.charges.map((c) => redactCharge(user, c)),
          total: null,
        }),
    ...(contacts
      ? {}
      : {
          invoiceAddress: nameOnly(ack.invoiceAddress),
          deliveryAddress: ack.deliveryAddress && nameOnly(ack.deliveryAddress),
          paymentTerms: "",
          orderedBy: "",
          specialInstructions: withoutContacts(ack.specialInstructions),
        }),
  });
};
