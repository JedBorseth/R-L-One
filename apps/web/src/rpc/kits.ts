import { RlOneClient } from "@/rpc-client";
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
  RlOneClient.query("getSpecKit", versionNo === undefined ? { specNo } : { specNo, versionNo }, {
    reactivityKeys: [specsKey, kitsKey],
  });

/** The kit a job belongs to (as the kit job or one of its component jobs), or null. */
export const kitProgressQuery = (woNo: number) =>
  RlOneClient.query(
    "getKitProgress",
    { woNo },
    { reactivityKeys: [productionKey, purchasingKey, kitsKey] },
  );

/** The kits on a sales order. */
export const orderKitsQuery = (orderNo: number) =>
  RlOneClient.query(
    "listOrderKits",
    { orderNo },
    { reactivityKeys: [productionKey, salesOrdersKey, purchasingKey, kitsKey] },
  );

export const setSpecComponentsAtom = RlOneClient.mutation("setSpecComponents");
export const assembleKitsAtom = RlOneClient.mutation("assembleKits");
