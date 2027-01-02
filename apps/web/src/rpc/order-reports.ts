import type {
  OrdersDueInput,
  OutstandingOrdersInput,
  PurchaseOrderReportInput,
} from "@rl-one/domain";
import { salesOrdersKey } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";
import { queriesOf } from "@/rpc-client";

/** The order book reports: outstanding sales order lines and purchase order lines. */
export const outstandingOrdersQuery = (input: OutstandingOrdersInput) =>
  queriesOf(salesOrdersKey)("outstandingOrdersReport", input);

export const purchaseOrderReportQuery = (input: PurchaseOrderReportInput) =>
  queriesOf(purchasingKey)("purchaseOrderReport", input);

/** Orders Due Analysis: every delivery still owed, in its due-date column. */
export const ordersDueQuery = (input: OrdersDueInput) =>
  queriesOf(salesOrdersKey)("ordersDueAnalysis", input);
