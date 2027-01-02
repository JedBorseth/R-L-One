import { productionKey } from "@/rpc/production";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { specsKey } from "@/rpc/specs";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Quoted steps an item's notes say are not on its route (docs/quoting.md). */
export const missingRouteStepsQuery = (specNo: string, versionNo: number) =>
  queriesOf(
    specsKey,
    productionKey,
    quotingSetupKey,
  )("getMissingRouteSteps", { specNo, versionNo });

export const addMissingRouteStepsAtom = RlOneClient.mutation("addMissingRouteSteps");
