import type {
  IsoDate,
  ListOrderAcknowledgementsInput,
  ListOrdersWithPoInput,
  SalesOrderSummary,
} from "@rl-one/domain";
import { firstPageAtom, type PagedPayload, wholeListAtom } from "@/lib/paged-list";
import { despatchableKey, despatchKey } from "@/rpc/despatch";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/** Mutations that change sales orders pass this key so every order query refetches. */
export const salesOrdersKey = "salesOrders";

/** How the order book pages (`useInfiniteList("pageSalesOrders", …)`). */
export const orderBookPaging = {
  reactivityKeys: [salesOrdersKey],
  rowKey: (order: SalesOrderSummary) => order.orderNo,
};

/** The order book's first page, for a hover prefetch. */
export const orderBookFirstPage = (payload: PagedPayload<"pageSalesOrders">) =>
  firstPageAtom("pageSalesOrders", payload, orderBookPaging);

/**
 * Order intake by month and the open book (counts, values, late and overdue), worked out
 * by the server: the order book's tiles and the dashboard. A despatch changes what is
 * outstanding, so it refetches on `despatchKey` too.
 */
export const orderBookSummaryQuery = (asOf: string, months: number) =>
  RlOneClient.query(
    "orderBookSummary",
    { asOf: asOf as IsoDate, months },
    { reactivityKeys: [salesOrdersKey, despatchKey] },
  );

export const salesOrderQuery = (orderNo: number) =>
  RlOneClient.query("getSalesOrder", { orderNo }, { reactivityKeys: [salesOrdersKey] });

export const orderDespatchesQuery = (orderNo: number) =>
  RlOneClient.query(
    "listDespatches",
    { orderNo, limit: 100 },
    { reactivityKeys: [salesOrdersKey] },
  );

/** The newest orders a customer (or anyone) has with this PO or order number in them. */
export const orderSearchQuery = (customerCode: string | null, search: string) =>
  RlOneClient.query(
    "pageSalesOrders",
    {
      ...(customerCode === null ? {} : { customerCode }),
      ...(search === "" ? {} : { search }),
      limit: 20,
    },
    { reactivityKeys: [salesOrdersKey] },
  );

/** The order's open lines with stock that can ship, as Shipping lists them. */
export const orderDespatchableLinesAtom = (orderNo: number) =>
  wholeListAtom(
    "pageDespatchableLines",
    { orderNo },
    { reactivityKeys: [salesOrdersKey, despatchKey, stockKey], rowKey: despatchableKey },
  );

/** Invoices and credit notes raised against the order, or with a line of it. */
export const orderInvoicesQuery = (orderNo: number) =>
  RlOneClient.query(
    "listInvoices",
    { salesOrderNo: orderNo, limit: 500 },
    { reactivityKeys: [salesOrdersKey] },
  );

/** The customer has been told of the date an order line, or its call-off, moved to. */
export const recordCustomerToldAtom = RlOneClient.mutation("recordCustomerTold");
/** What happens next about a line due later than promised, and whose job it is. */
export const setLateOrderStepAtom = RlOneClient.mutation("setLateOrderStep");
export const cancelOrderLineAtom = RlOneClient.mutation("cancelOrderLine");
/** Closes a part shipped line with the rest never to ship, and its job with it. */
export const closeOrderLineShortAtom = RlOneClient.mutation("closeOrderLineShort");

/** Cancels every open line of an order, all or none. */
export const cancelSalesOrderAtom = RlOneClient.mutation("cancelSalesOrder");

/** Moves an order nothing has shipped or been invoiced on to another customer. */
export const changeOrderCustomerAtom = RlOneClient.mutation("changeOrderCustomer");

/** Puts an order on hold for a price dispute, or clears it. */
export const setOrderPriceHoldAtom = RlOneClient.mutation("setOrderPriceHold");

/** A payment made before an order ships, which lets it ship. */
export const recordOrderPaymentAtom = RlOneClient.mutation("recordOrderPayment");
export const removeOrderPaymentAtom = RlOneClient.mutation("removeOrderPayment");

/** The customer's other orders with the same PO: a warning against entering one twice. */
export const ordersWithPoQuery = (input: ListOrdersWithPoInput) =>
  RlOneClient.query("listOrdersWithPo", input, {
    reactivityKeys: [salesOrdersKey],
    staleTime: "5 seconds",
  });

/** Puts an open line (and its unstarted job) on another item or version. */
export const changeOrderLineItemAtom = RlOneClient.mutation("changeOrderLineItem");

export const updateSalesOrderAtom = RlOneClient.mutation("updateSalesOrder");

export const updateOrderLineAtom = RlOneClient.mutation("updateOrderLine");

/** Replaces an order's charges not yet invoiced (invoiced one-off charges are kept). */
export const setOrderChargesAtom = RlOneClient.mutation("setOrderCharges");

/** What the order acknowledgement prints (prices blank without `prices.view`). */
export const orderAcknowledgementQuery = (orderNo: number) =>
  RlOneClient.query("getOrderAcknowledgement", { orderNo }, { reactivityKeys: [salesOrdersKey] });

export const markAcknowledgementSentAtom = RlOneClient.mutation("markOrderAcknowledgementSent");

/** A batch of acknowledgements over a range of orders (Order Acknowledgements, PCKp033). */
export const acknowledgementBatchQuery = (input: ListOrderAcknowledgementsInput) =>
  RlOneClient.query("listOrderAcknowledgements", input, { reactivityKeys: [salesOrdersKey] });

export const markAcknowledgementsSentAtom = RlOneClient.mutation("markOrderAcknowledgementsSent");

/** Puts lines back to their price before the customer increase they carry (an exception). */
export const rollBackOrderLinePricesAtom = RlOneClient.mutation("rollBackOrderLinePrices");

/** Amends a line's quantity, due date or price with the options staff chose. */
export const amendOrderLineAtom = RlOneClient.mutation("amendOrderLine");

/** What amending a line would do: the re-priced price, new cost price and the job's state. */
export const orderLineAmendmentPreviewQuery = (lineId: number, quantity: number, dueOn: IsoDate) =>
  RlOneClient.query(
    "previewOrderLineAmendment",
    { lineId, quantity, dueOn },
    { reactivityKeys: [salesOrdersKey], staleTime: "5 seconds" },
  );

/** What cancelling a line would do: its job, its PO lines and the item's other lines' prices. */
export const orderLineCancelPreviewQuery = (lineId: number) =>
  RlOneClient.query(
    "previewOrderLineAmendment",
    { lineId, cancel: true },
    { reactivityKeys: [salesOrdersKey], staleTime: "5 seconds" },
  );
