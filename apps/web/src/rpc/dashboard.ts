import type { IsoDate, ListFollowedLinesInput } from "@rl-one/domain";
import { despatchKey } from "@/rpc/despatch";
import { companyKey, invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { quotesKey } from "@/rpc/quotes";
import { stockKey } from "@/rpc/stock";
import { watchesKey } from "@/rpc/watching";
import { RlOneClient } from "@/rpc-client";

/**
 * Queries behind the dashboard that only it uses. The daily figures (late jobs and order
 * lines, orders taken, the open book, jobs in production) come in one `dashboardSummary`
 * call; the charts from the summaries the order book and the invoice register share
 * (`orderBookSummaryQuery`, `invoiceSummaryAtom`), and the on-stop customers from the
 * customer list.
 */

export const dashboardSummaryQuery = (today: string) =>
  RlOneClient.query(
    "dashboardSummary",
    { asOf: today as IsoDate },
    { reactivityKeys: [salesOrdersKey, productionKey, despatchKey] },
  );

/** The newest orders dated up to today (orders keyed ahead by mistake are not "recent"). */
export const recentOrdersAtom = (today: string) =>
  RlOneClient.query(
    "listSalesOrders",
    { toDate: today as IsoDate, limit: 8 },
    { reactivityKeys: [salesOrdersKey] },
  );

export const dashboardMinimumStockAtom = RlOneClient.query(
  "minimumStockList",
  {},
  { reactivityKeys: [stockKey] },
);

/** The owner's morning numbers: despatches, bookings, quotes and invoices move them. */
export const morningNumbersQuery = (today: string) =>
  RlOneClient.query(
    "morningNumbers",
    { asOf: today as IsoDate },
    { reactivityKeys: [productionKey, despatchKey, invoicesKey, quotesKey, companyKey] },
  );

/** Open orders by stage: orders, jobs, board in and on order, stock and despatches move it. */
export const ordersByStageAtom = RlOneClient.query(
  "ordersByStage",
  {},
  { reactivityKeys: [salesOrdersKey, productionKey, purchasingKey, stockKey, despatchKey] },
);

/** How many lines "Orders I'm following" shows before its link to the rest. */
export const FOLLOWED_SHOWN = 10;

/** The order lines the user starred, or those of their customers, from PO to delivery. */
export const followedLinesQuery = (today: string, show: ListFollowedLinesInput["show"]) =>
  RlOneClient.query(
    "listFollowedLines",
    { asOf: today as IsoDate, show, limit: FOLLOWED_SHOWN },
    {
      reactivityKeys: [
        watchesKey,
        salesOrdersKey,
        productionKey,
        purchasingKey,
        stockKey,
        despatchKey,
      ],
    },
  );
