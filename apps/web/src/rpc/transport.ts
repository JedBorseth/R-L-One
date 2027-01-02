import { queriesOf, RlOneClient } from "@/rpc-client";

/** Drivers, trucks and trip timings (Setup > Transport; docs/transport.md). */
export const transportKey = "transport";

const query = queriesOf(transportKey);

export const driversAtom = (includeInactive: boolean) =>
  query("listDrivers", includeInactive ? { includeInactive } : {});
export const trucksAtom = (includeInactive: boolean) =>
  query("listTrucks", includeInactive ? { includeInactive } : {});
export const transportSettingsAtom = query("getTransportSettings", undefined);

export const saveDriverMutation = RlOneClient.mutation("saveDriver");
export const setDriverActiveMutation = RlOneClient.mutation("setDriverActive");
export const saveTruckMutation = RlOneClient.mutation("saveTruck");
export const setTruckActiveMutation = RlOneClient.mutation("setTruckActive");
export const updateTransportSettingsMutation = RlOneClient.mutation("updateTransportSettings");
