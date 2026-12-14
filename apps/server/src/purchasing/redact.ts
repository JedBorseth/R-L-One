import {
  PurchaseOrder,
  PurchaseOrderBookLine,
  PurchaseOrderLine,
  PurchaseOrderSummary,
} from "@rl-one/domain";

/** Supplier prices and PO values are costs; handlers blank them without `costs.view`. */
export const blankLine = (line: PurchaseOrderLine) =>
  new PurchaseOrderLine({ ...line, price: null, value: null });

export const blankBookLine = (line: PurchaseOrderBookLine) =>
  new PurchaseOrderBookLine({ ...line, price: null, value: null });

export const blankSummary = (summary: PurchaseOrderSummary) =>
  new PurchaseOrderSummary({ ...summary, totalValue: null });

export const blankOrder = (order: PurchaseOrder) =>
  new PurchaseOrder({ ...order, totalValue: null, lines: order.lines.map(blankLine) });
