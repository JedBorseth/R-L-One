/** What names a sales order, or one of its lines: the customer's PO, then RL Packaging's number. */
export interface OrderRefParts {
  /** The customer's purchase order number; empty without one. */
  readonly customerPo: string;
  readonly orderNo: number;
  readonly lineNo?: number | null;
}

/** RL Packaging's own number for an order or a line: "100123" or "100123/1". */
export const orderNumber = ({ orderNo, lineNo }: Omit<OrderRefParts, "customerPo">): string =>
  lineNo === null || lineNo === undefined ? String(orderNo) : `${orderNo}/${lineNo}`;

/** An order in a sentence: "PO 4521 (order 100123/1)", or "order 100123/1" without a PO. */
export const orderText = (order: OrderRefParts): string =>
  order.customerPo
    ? `PO ${order.customerPo} (order ${orderNumber(order)})`
    : `order ${orderNumber(order)}`;
