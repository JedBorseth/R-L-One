import { productionKey } from "@/rpc/production";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { specsKey } from "@/rpc/specs";
import { RlOneClient } from "@/rpc-client";

/** Quoted steps an item's notes say are not on its route (docs/quoting.md). */
export const missingRouteStepsQuery = (specNo: string, versionNo: number) =>
  RlOneClient.query(
    "getMissingRouteSteps",
    { specNo, versionNo },
    { reactivityKeys: [specsKey, productionKey, quotingSetupKey] },
  );

export const addMissingRouteStepsAtom = RlOneClient.mutation("addMissingRouteSteps");
