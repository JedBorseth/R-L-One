import type { ProposeFreightPayload } from "@rl-one/domain";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";

/** Freight (Setup > Freight; docs/transport.md, "Freight"). */
export const freightKey = "freight";

const query = queriesOf(freightKey);

export const freightSettingsAtom = query("getFreightSettings");
export const deliveryPostCodesAtom = query("listDeliveryPostCodes");
export const zoneCodesAtom = codesQuery("zone");
export const unitCodesAtom = codesQuery("unit");

export const updateFreightSettingsMutation = RlOneClient.mutation("updateFreightSettings");
export const saveDeliveryPostCodeMutation = RlOneClient.mutation("saveDeliveryPostCode");
export const deleteDeliveryPostCodeMutation = RlOneClient.mutation("deleteDeliveryPostCode");

/** The zone rate card: what a delivery to each zone costs (empty without `prices.view`). */
export const freightRateCardAtom = query("getFreightRateCard");
export const saveFreightZoneMutation = RlOneClient.mutation("saveFreightZone");
export const deleteFreightZoneMutation = RlOneClient.mutation("deleteFreightZone");
export const proposeFreightAtom = (payload: ProposeFreightPayload) =>
  query("proposeFreight", payload, { timeToLive: "1 minute" });

export const setDespatchFreightMutation = RlOneClient.mutation("setDespatchFreight");
export const freightDespatchKeys = [despatchKey, freightKey];
