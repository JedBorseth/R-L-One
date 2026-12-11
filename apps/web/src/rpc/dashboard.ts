import type { IsoDate } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";

/**
 * Queries behind the dashboard. Each is a plain list RPC: the dashboard aggregates in the
 * browser (a year of orders and invoices fits in one 500-row page at RL's volumes).
 */

const asIso = (value: string) => value as IsoDate;

export const dashboardOrdersAtom = (fromDate: string) =>
  RlOneClient.query("listSalesOrders", { fromDate: asIso(fromDate), limit: 500 });

export const dashboardInvoicesAtom = (from: string) =>
  RlOneClient.query("listInvoices", { from: asIso(from), limit: 500 });

export const dashboardJobsAtom = RlOneClient.query("listWorksOrders", {
  outstandingOnly: true,
  limit: 500,
});

export const dashboardMinimumStockAtom = RlOneClient.query("minimumStockList", {});

export const dashboardCustomersAtom = RlOneClient.query("listCustomers", { limit: 500 });
