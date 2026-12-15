import type { IsoDate, ListOrderAcknowledgementsInput, ListSalesOrdersInput } from "@rl-one/domain";
import { despatchKey } from "@/rpc/despatch";
import { RlOneClient } from "@/rpc-client";

/** Mutations that change sales orders pass this key so every order query refetches. */
export const salesOrdersKey = "salesOrders";

/** The server caps a list page at 500 rows. */
export const ORDER_PAGE_LIMIT = 500;

export const salesOrdersQuery = (payload: ListSalesOrdersInput) =>
  RlOneClient.query(
    "listSalesOrders",
    { limit: ORDER_PAGE_LIMIT, ...payload },
    { reactivityKeys: [salesOrdersKey] },
  );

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

/** Invoices and credit notes raised against the order, or with a line of it. */
export const orderInvoicesQuery = (orderNo: number) =>
  RlOneClient.query(
    "listInvoices",
    { salesOrderNo: orderNo, limit: ORDER_PAGE_LIMIT },
    { reactivityKeys: [salesOrdersKey] },
  );

export const cancelOrderLineAtom = RlOneClient.mutation("cancelOrderLine");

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
