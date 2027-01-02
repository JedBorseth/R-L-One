import {
  CurrentUser,
  type PrintedAddress,
  PurchasablePart,
  PurchaseFollowUp,
  PurchaseOrder,
  PurchaseOrderBookLine,
  PurchaseOrderLine,
  PurchaseOrderLineTooling,
  PurchaseOrderSummary,
  type StaffUser,
  SupplierPartPrice,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { nameOnly, seesContacts } from "../shared/Contacts.ts";

const noLinePrices = { price: null, value: null, localPrice: null, localValue: null };

/** A tooling line's charge is shown against its cost, so it goes with the cost. */
const blankTooling = (tooling: PurchaseOrderLineTooling | null) =>
  tooling === null ? null : new PurchaseOrderLineTooling({ ...tooling, charge: null });

/** Supplier prices and PO values are costs; handlers blank them without `costs.view`. */
export const blankLine = (line: PurchaseOrderLine) =>
  new PurchaseOrderLine({ ...line, ...noLinePrices, tooling: blankTooling(line.tooling) });

export const blankBookLine = (line: PurchaseOrderBookLine) =>
  new PurchaseOrderBookLine({
    ...line,
    ...noLinePrices,
    tooling: blankTooling(line.tooling),
    expectedValue: null,
    receivedValue: null,
    invoicedValue: null,
    creditedValue: null,
    unbilledValue: null,
    billedNotReceivedValue: null,
  });

export const blankSummary = (summary: PurchaseOrderSummary) =>
  new PurchaseOrderSummary({ ...summary, totalValue: null, noPriceLines: null });

export const blankFollowUp = (followUp: PurchaseFollowUp) =>
  new PurchaseFollowUp({ ...followUp, creditValue: null });

export const blankOrder = (order: PurchaseOrder) =>
  new PurchaseOrder({
    ...order,
    totalValue: null,
    charges: order.charges.map((charge) => ({ ...charge, value: null })),
    lines: order.lines.map(blankLine),
    followUps: order.followUps.map(blankFollowUp),
  });

/**
 * A purchase order as its reader may see it: costs blanked without `costs.view`, and the
 * customer's delivery address, now and as sent, down to its name without `contacts.view`
 * (docs/auth.md).
 */
export const orderFor = (user: StaffUser, order: PurchaseOrder): PurchaseOrder => {
  const priced = user.can("costs.view") ? order : blankOrder(order);
  if (seesContacts(user)) return priced;
  const named = (address: PrintedAddress | null) => address && nameOnly(address);
  return new PurchaseOrder({
    ...priced,
    customerDeliveryAddress: named(priced.customerDeliveryAddress),
    supplierHasAddress: named(priced.supplierHasAddress),
  });
};

/** `orderFor` the caller, for a handler's result. */
export const visibleOrder = <E, R>(
  effect: Effect.Effect<PurchaseOrder, E, R>,
): Effect.Effect<PurchaseOrder, E, R | CurrentUser> =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    return orderFor(user, yield* effect);
  });

export const visibleOrders = <E, R>(
  effect: Effect.Effect<ReadonlyArray<PurchaseOrder>, E, R>,
): Effect.Effect<ReadonlyArray<PurchaseOrder>, E, R | CurrentUser> =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    return (yield* effect).map((order) => orderFor(user, order));
  });

export const blankPurchasablePart = (part: PurchasablePart) =>
  new PurchasablePart({ ...part, supplierPrice: null });

export const blankSupplierPartPrice = (price: SupplierPartPrice) =>
  new SupplierPartPrice({ ...price, price: null });
