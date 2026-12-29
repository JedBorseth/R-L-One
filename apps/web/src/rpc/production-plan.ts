import type { ProductionPlanInput } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";

/**
 * The Production Plan (OrderlineBOX PCKe026): jobs due in a range with their order line,
 * route and board. It refetches after any change to a job or to stock.
 * Every job, page by page: the export and the print wait for the last one (`everyRow`).
 */
export const productionPlanQuery = (payload: ProductionPlanInput) =>
  wholeListAtom("pageProductionPlan", payload, {
    reactivityKeys: [productionKey, stockKey],
    rowKey: (job) => job.woNo,
  });
