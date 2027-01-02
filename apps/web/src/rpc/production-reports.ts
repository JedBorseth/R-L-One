import type {
  JobProfitInput,
  ProductionEfficiencyInput,
  ProductionReportInput,
  ProductionValuationInput,
  RedoCostsInput,
} from "@rl-one/domain";
import { productionKey } from "@/rpc/production";
import { codesQuery, queriesOf } from "@/rpc-client";

const query = queriesOf(productionKey);

/**
 * The production reports (Production Report, Production Efficiency, Production Valuation).
 * Bookings refresh them: every production mutation passes `productionKey`.
 */
export const productionReportQuery = (input: ProductionReportInput) =>
  query("productionReport", input);

export const productionEfficiencyQuery = (input: ProductionEfficiencyInput) =>
  query("productionEfficiency", input);

export const productionValuationQuery = (input: ProductionValuationInput) =>
  query("productionValuation", input);

export const jobProfitQuery = (input: JobProfitInput) => query("jobProfit", input);

export const redoCostsQuery = (input: RedoCostsInput) => query("redoCosts", input);

export const productionDowntimeQuery = (input: ProductionReportInput) =>
  query("productionDowntime", input);

export const productionWasteQuery = (input: ProductionReportInput) =>
  query("productionWaste", input);

export const productionOeeQuery = (input: ProductionReportInput) => query("productionOee", input);

/** Cost centres, for the efficiency report's filter. */
export const costCentresAtom = codesQuery("cost_centre");
