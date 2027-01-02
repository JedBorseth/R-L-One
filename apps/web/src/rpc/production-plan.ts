import type { ProductionPlanInput } from "@rl-one/domain";
import { wholeListAtom } from "@/lib/paged-list";
import { productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";

/**
 * The Production Plan (OrderlineBOX PCKe026), every job: the export and the print wait for the last
 * page (`everyRow`).
 */
export const productionPlanQuery = (payload: ProductionPlanInput) =>
  wholeListAtom("pageProductionPlan", payload, {
    reactivityKeys: [productionKey, stockKey],
    rowKey: (job) => job.woNo,
  });
