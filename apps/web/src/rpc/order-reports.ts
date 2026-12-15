import type { OutstandingOrdersInput, PurchaseOrderReportInput } from "@rl-one/domain";
import { salesOrdersKey } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";

/**
 * The order book reports: outstanding sales order lines (Outstanding Orders, by Customer)
 * and purchase order lines (Outstanding P/Orders, P/Orders by Supplier).
 */
export const outstandingOrdersQuery = (input: OutstandingOrdersInput) =>
  RlOneClient.query("outstandingOrdersReport", input, { reactivityKeys: [salesOrdersKey] });

export const purchaseOrderReportQuery = (input: PurchaseOrderReportInput) =>
  RlOneClient.query("purchaseOrderReport", input, { reactivityKeys: [purchasingKey] });
