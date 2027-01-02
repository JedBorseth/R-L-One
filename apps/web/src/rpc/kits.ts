import { queriesOf, RlOneClient } from "@/rpc-client";
import { salesOrdersKey } from "./orders";
import { productionKey } from "./production";
import { purchasingKey } from "./purchasing";
import { specsKey } from "./specs";

/** Entering a kit's components refetches specs; assembling it refetches jobs and orders. */
export const kitsKey = "kits";

export const specKitQuery = (specNo: string, versionNo?: number) =>
  queriesOf(specsKey, kitsKey)(
    "getSpecKit",
    versionNo === undefined ? { specNo } : { specNo, versionNo },
  );

export const kitProgressQuery = (woNo: number) =>
  queriesOf(productionKey, purchasingKey, kitsKey)("getKitProgress", { woNo });

export const orderKitsQuery = (orderNo: number) =>
  queriesOf(productionKey, salesOrdersKey, purchasingKey, kitsKey)("listOrderKits", { orderNo });

export const setSpecComponentsAtom = RlOneClient.mutation("setSpecComponents");
export const assembleKitsAtom = RlOneClient.mutation("assembleKits");
