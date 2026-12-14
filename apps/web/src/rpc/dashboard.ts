import type { IsoDate } from "@rl-one/domain";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Queries behind the dashboard that only it uses. Its figures come from the summaries the
 * order book and the invoice register share (`orderBookSummaryQuery`,
 * `invoiceSummaryAtom`), and the on-stop customers from the customer list.
 */

/** The newest orders dated up to today (orders keyed ahead by mistake are not "recent"). */
export const recentOrdersAtom = (today: string) =>
  RlOneClient.query(
    "listSalesOrders",
    { toDate: today as IsoDate, limit: 8 },
    { reactivityKeys: [salesOrdersKey] },
  );

export const dashboardJobsAtom = RlOneClient.query(
  "listWorksOrders",
  { outstandingOnly: true, limit: 500 },
  { reactivityKeys: [productionKey] },
);

export const dashboardMinimumStockAtom = RlOneClient.query(
  "minimumStockList",
  {},
  { reactivityKeys: [stockKey] },
);
