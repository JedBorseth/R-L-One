import type {
  JobProfitInput,
  ProductionEfficiencyInput,
  ProductionReportInput,
  ProductionValuationInput,
  RedoCostsInput,
} from "@rl-one/domain";
import { productionKey } from "@/rpc/production";
import { RlOneClient } from "@/rpc-client";

/**
 * The production reports (Production Report, Production Efficiency, Production Valuation).
 * Bookings refresh them: every production mutation passes `productionKey`.
 */
export const productionReportQuery = (input: ProductionReportInput) =>
  RlOneClient.query("productionReport", input, { reactivityKeys: [productionKey] });

export const productionEfficiencyQuery = (input: ProductionEfficiencyInput) =>
  RlOneClient.query("productionEfficiency", input, { reactivityKeys: [productionKey] });

export const productionValuationQuery = (input: ProductionValuationInput) =>
  RlOneClient.query("productionValuation", input, { reactivityKeys: [productionKey] });

export const jobProfitQuery = (input: JobProfitInput) =>
  RlOneClient.query("jobProfit", input, { reactivityKeys: [productionKey] });

export const redoCostsQuery = (input: RedoCostsInput) =>
  RlOneClient.query("redoCosts", input, { reactivityKeys: [productionKey] });

export const productionDowntimeQuery = (input: ProductionReportInput) =>
  RlOneClient.query("productionDowntime", input, { reactivityKeys: [productionKey] });

export const productionWasteQuery = (input: ProductionReportInput) =>
  RlOneClient.query("productionWaste", input, { reactivityKeys: [productionKey] });

export const productionOeeQuery = (input: ProductionReportInput) =>
  RlOneClient.query("productionOee", input, { reactivityKeys: [productionKey] });

/** Cost centres, for the efficiency report's filter. */
export const costCentresAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "cost_centre" },
  { timeToLive: "5 minutes" },
);
