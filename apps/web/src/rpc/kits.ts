import { queriesOf, RlOneClient } from "@/rpc-client";
import { salesOrdersKey } from "./orders";
import { productionKey } from "./production";
import { purchasingKey } from "./purchasing";
import { specsKey } from "./specs";

/**
 * Kit atoms: a spec's components and costing, and the progress and assembly of kit jobs.
 * Entering components refetches specs; assembling refetches jobs and orders.
 */
export const kitsKey = "kits";

export const specKitQuery = (specNo: string, versionNo?: number) =>
  queriesOf(specsKey, kitsKey)(
    "getSpecKit",
    versionNo === undefined ? { specNo } : { specNo, versionNo },
  );

/** The kit a job belongs to (as the kit job or one of its component jobs), or null. */
export const kitProgressQuery = (woNo: number) =>
  queriesOf(productionKey, purchasingKey, kitsKey)("getKitProgress", { woNo });

/** The kits on a sales order. */
export const orderKitsQuery = (orderNo: number) =>
  queriesOf(productionKey, salesOrdersKey, purchasingKey, kitsKey)("listOrderKits", { orderNo });

export const setSpecComponentsAtom = RlOneClient.mutation("setSpecComponents");
export const assembleKitsAtom = RlOneClient.mutation("assembleKits");
