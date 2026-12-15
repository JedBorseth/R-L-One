import type { ListOrderItemsInput, PreviewOrderLineInput } from "@rl-one/domain";
import { customerPricesKey } from "@/rpc/customer-prices";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/** Order entry: what a customer can order, what a line would cost, and saving the order. */

export const orderItemsQuery = (payload: ListOrderItemsInput) =>
  RlOneClient.query("listOrderItems", payload, {
    reactivityKeys: [specsKey, salesOrdersKey, customerPricesKey, stockKey],
  });

export const orderLinePreviewQuery = (payload: PreviewOrderLineInput) =>
  RlOneClient.query("previewOrderLine", payload, {
    reactivityKeys: [specsKey, salesOrdersKey, customerPricesKey],
  });

export const enterSalesOrderAtom = RlOneClient.mutation("enterSalesOrder");
export const addSalesOrderLinesAtom = RlOneClient.mutation("addSalesOrderLines");

/** A line raises a job, holds stock, starts the part's price list and makes its spec live. */
export const orderEntryKeys = [
  salesOrdersKey,
  productionKey,
  despatchKey,
  specsKey,
  customerPricesKey,
  stockKey,
];
