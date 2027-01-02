import type { ProposeFreightPayload } from "@rl-one/domain";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";

/**
 * Freight (Setup > Freight; docs/transport.md, "Freight"): how it is worked out, the default
 * delivery costs and the post codes mapped to zones.
 */
export const freightKey = "freight";

const query = queriesOf(freightKey);

export const freightSettingsAtom = query("getFreightSettings", undefined);
export const deliveryPostCodesAtom = query("listDeliveryPostCodes", undefined);
export const zoneCodesAtom = codesQuery("zone");
export const unitCodesAtom = codesQuery("unit");

export const updateFreightSettingsMutation = RlOneClient.mutation("updateFreightSettings");
export const saveDeliveryPostCodeMutation = RlOneClient.mutation("saveDeliveryPostCode");
export const deleteDeliveryPostCodeMutation = RlOneClient.mutation("deleteDeliveryPostCode");

/** The zone rate card: what a delivery to each zone costs (empty without `prices.view`). */
export const freightRateCardAtom = query("getFreightRateCard", undefined);
export const saveFreightZoneMutation = RlOneClient.mutation("saveFreightZone");
export const deleteFreightZoneMutation = RlOneClient.mutation("deleteFreightZone");
/** What the rate card gives for a delivery to one of a customer's addresses. */
export const proposeFreightAtom = (payload: ProposeFreightPayload) =>
  query("proposeFreight", payload, { timeToLive: "1 minute" });

/** Change, remove or work out again a despatch's freight line while its invoice is pending. */
export const setDespatchFreightMutation = RlOneClient.mutation("setDespatchFreight");
export const freightDespatchKeys = [despatchKey, freightKey];
