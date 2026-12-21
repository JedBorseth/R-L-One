import {
  PurchasablePart,
  PurchaseOrder,
  PurchaseOrderBookLine,
  PurchaseOrderLine,
  PurchaseOrderLineTooling,
  PurchaseOrderSummary,
  SupplierPartPrice,
} from "@rl-one/domain";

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
  });

export const blankSummary = (summary: PurchaseOrderSummary) =>
  new PurchaseOrderSummary({ ...summary, totalValue: null });

export const blankOrder = (order: PurchaseOrder) =>
  new PurchaseOrder({ ...order, totalValue: null, lines: order.lines.map(blankLine) });

export const blankPurchasablePart = (part: PurchasablePart) =>
  new PurchasablePart({ ...part, supplierPrice: null });

export const blankSupplierPartPrice = (price: SupplierPartPrice) =>
  new SupplierPartPrice({ ...price, price: null });
