import type { ListOrderItemsInput, PreviewOrderLineInput } from "@rl-one/domain";
import { customerPricesKey } from "@/rpc/customer-prices";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Order entry: what a customer can order, what a line would cost, and saving the order. */

export const orderItemsQuery = (payload: ListOrderItemsInput) =>
  queriesOf(specsKey, salesOrdersKey, customerPricesKey, stockKey)("listOrderItems", payload);

/**
 * The customer's items that can't be ordered yet, because no version is approved, found by the
 * same text: "Add line" shows them so nobody hunts for one that is only waiting for approval.
 */
export const unapprovedItemsQuery = (customerCode: string, search: string) =>
  queriesOf(specsKey)("pageSpecs", {
    customerCode,
    search,
    statuses: ["pending", "unapproved"],
    limit: 10,
  });

export const orderLinePreviewQuery = (payload: PreviewOrderLineInput) =>
  queriesOf(specsKey, salesOrdersKey, customerPricesKey)("previewOrderLine", payload);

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
  purchasingKey,
];
