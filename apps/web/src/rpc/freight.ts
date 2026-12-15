import { RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";

/**
 * Freight (Setup > Freight; docs/transport.md, "Freight"): how it is worked out, the default
 * delivery costs and the post codes mapped to zones.
 */
export const freightKey = "freight";

const keys = { reactivityKeys: [freightKey] };

export const freightSettingsAtom = RlOneClient.query("getFreightSettings", undefined, keys);
export const deliveryPostCodesAtom = RlOneClient.query("listDeliveryPostCodes", undefined, keys);
export const zoneCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "zone" },
  { timeToLive: "5 minutes" },
);
export const unitCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "unit" },
  { timeToLive: "5 minutes" },
);

export const updateFreightSettingsMutation = RlOneClient.mutation("updateFreightSettings");
export const saveDeliveryPostCodeMutation = RlOneClient.mutation("saveDeliveryPostCode");
export const deleteDeliveryPostCodeMutation = RlOneClient.mutation("deleteDeliveryPostCode");

/** Change, remove or work out again a despatch's freight line while its invoice is pending. */
export const setDespatchFreightMutation = RlOneClient.mutation("setDespatchFreight");
export const freightDespatchKeys = [despatchKey, freightKey];
