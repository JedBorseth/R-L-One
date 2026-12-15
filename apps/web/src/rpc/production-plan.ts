import type { ProductionPlanInput } from "@rl-one/domain";
import { productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * The Production Plan (OrderlineBOX PCKe026): jobs due in a range with their order line,
 * route and board. It refetches after any change to a job or to stock.
 */
export const productionPlanQuery = (payload: ProductionPlanInput) =>
  RlOneClient.query("productionPlan", payload, { reactivityKeys: [productionKey, stockKey] });
