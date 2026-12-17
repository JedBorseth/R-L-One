import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { defaultLocationFor } from "@/lib/my-defaults";
import { myPreferencesAtom } from "@/rpc/access";
import { locationCodesAtom } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const costCentreCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "cost_centre" },
  { timeToLive: "5 minutes" },
);

/**
 * The stock location to start a location field at (`defaultLocationFor`); undefined until
 * the preferences and codes load, or when neither the user nor the default cost centre has
 * one.
 */
export function useDefaultLocation(): string | undefined {
  const preferences = AsyncResult.getOrElse(useAtomValue(myPreferencesAtom), () => undefined);
  const costCentres = AsyncResult.getOrElse(useAtomValue(costCentreCodesAtom), () => []);
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  return defaultLocationFor(preferences?.defaultLocationCode, costCentres, locations);
}
