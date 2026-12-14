import type { IsoDate, ListSalesOrdersInput } from "@rl-one/domain";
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

/** Open lines with quantity still to ship and due on or before `dueTo`. */
export const overdueLinesQuery = (dueTo: IsoDate) =>
  RlOneClient.query(
    "listOrderLines",
    { outstandingOnly: true, status: "open", dueTo, limit: ORDER_PAGE_LIMIT },
    { reactivityKeys: [salesOrdersKey] },
  );

export const salesOrderQuery = (orderNo: number) =>
  RlOneClient.query("getSalesOrder", { orderNo }, { reactivityKeys: [salesOrdersKey] });

export const orderDespatchesQuery = (orderNo: number) =>
  RlOneClient.query(
    "listDespatches",
    { orderNo, limit: 100 },
    { reactivityKeys: [salesOrdersKey] },
  );

/** listInvoices cannot filter by order: fetch the customer's and keep the order's. */
export const customerInvoicesQuery = (customerCode: string) =>
  RlOneClient.query(
    "listInvoices",
    { customerCode, limit: ORDER_PAGE_LIMIT },
    { reactivityKeys: [salesOrdersKey] },
  );

export const cancelOrderLineAtom = RlOneClient.mutation("cancelOrderLine");

export const updateSalesOrderAtom = RlOneClient.mutation("updateSalesOrder");

/** What the order acknowledgement prints (office only: it shows prices). */
export const orderAcknowledgementQuery = (orderNo: number) =>
  RlOneClient.query("getOrderAcknowledgement", { orderNo }, { reactivityKeys: [salesOrdersKey] });

export const markAcknowledgementSentAtom = RlOneClient.mutation("markOrderAcknowledgementSent");
