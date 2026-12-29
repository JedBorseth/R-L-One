/**
 * Why an order line can't ship: by its order number, as staff know it. Usually someone else has
 * just shipped it. Only a line that isn't there at all is named by the number that was sent.
 */
export const notOpenMessage = (
  line:
    | {
        readonly orderNo: number;
        readonly lineNo: number;
        readonly customerCode: string;
        readonly status: string;
      }
    | undefined,
  requested: { readonly salesOrderLineId: number; readonly customerCode: string },
): string => {
  if (!line || line.customerCode !== requested.customerCode) {
    return `Order line ${requested.salesOrderLineId} is not an open order line of ${requested.customerCode}`;
  }
  const ref = `Order line ${line.orderNo}/${line.lineNo}`;
  return line.status === "complete"
    ? `${ref} has already been shipped`
    : `${ref} is ${line.status}: it can't be shipped`;
};
