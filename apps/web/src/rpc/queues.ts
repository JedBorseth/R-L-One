import type { IsoDate } from "@rl-one/domain";
import { boardDecisionsKey } from "@/rpc/board-decisions";
import { collectionTripsKey } from "@/rpc/collection-trips";
import { crmTasksKey } from "@/rpc/customers";
import { despatchKey } from "@/rpc/despatch";
import { emptyPalletKey } from "@/rpc/empty-pallets";
import { inkKey } from "@/rpc/ink";
import { invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey } from "@/rpc/orders";
import { customerRequestsKey } from "@/rpc/portal-requests";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { quoteRequestsKey } from "@/rpc/quote-requests";
import { quotesKey } from "@/rpc/quotes";
import { rollStockKey } from "@/rpc/roll-stock";
import { specSamplesKey, specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";
import { toolingKey } from "@/rpc/tooling";
import { tripsKey } from "@/rpc/trips";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Whose turn it is. Each refetches when anything that moves it changes. */

export const workQueuesQuery = (today: string) =>
  queriesOf(
    customerRequestsKey,
    quoteRequestsKey,
    quotesKey,
    specsKey,
    salesOrdersKey,
    productionKey,
    purchasingKey,
    stockKey,
    despatchKey,
    crmTasksKey,
    specSamplesKey,
    tripsKey,
    collectionTripsKey,
    invoicesKey,
    boardDecisionsKey,
  )("workQueues", { asOf: today as IsoDate });

const query = queriesOf(productionKey, purchasingKey, stockKey);

export const boardStatusesQuery = (today: string) =>
  query("jobBoardStatus", { asOf: today as IsoDate }, { staleTime: "15 seconds" });

export const jobBoardStatusQuery = (today: string, woNo: number) =>
  query("jobBoardStatus", { asOf: today as IsoDate, woNo });

/** Stock bought and not yet in, the jobs it is for and which of them wait for it (planning). */
export const stockOnOrderQuery = (today: string) =>
  query("stockOnOrder", { asOf: today as IsoDate }, { staleTime: "15 seconds" });

export const jobsWithoutRouteAtom = queriesOf(productionKey)("listJobsWithoutRoute", {});

export const boughtInLinesToOrderAtom = queriesOf(purchasingKey, salesOrdersKey)(
  "listBoughtInLinesToOrder",
  {},
);

export const raiseBoughtInPurchaseOrdersAtom = RlOneClient.mutation("raiseBoughtInPurchaseOrders");

/** The "To order" page's tab counts (Trello card 117): anything raised or received moves them. */
export const toOrderCountsAtom = queriesOf(
  purchasingKey,
  stockKey,
  productionKey,
  salesOrdersKey,
  toolingKey,
  inkKey,
  rollStockKey,
  emptyPalletKey,
)("toOrderCounts", {});

export const purchaseOrdersNotSentAtom = queriesOf(purchasingKey)("listPurchaseOrdersNotSent", {});
