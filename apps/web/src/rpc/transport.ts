import { RlOneClient } from "@/rpc-client";

/** Drivers, trucks and trip timings (Setup > Transport; docs/transport.md). */
export const transportKey = "transport";

const keys = { reactivityKeys: [transportKey] };

export const driversAtom = (includeInactive: boolean) =>
  RlOneClient.query("listDrivers", includeInactive ? { includeInactive } : {}, keys);
export const trucksAtom = (includeInactive: boolean) =>
  RlOneClient.query("listTrucks", includeInactive ? { includeInactive } : {}, keys);
export const transportSettingsAtom = RlOneClient.query("getTransportSettings", undefined, keys);

export const saveDriverMutation = RlOneClient.mutation("saveDriver");
export const setDriverActiveMutation = RlOneClient.mutation("setDriverActive");
export const saveTruckMutation = RlOneClient.mutation("saveTruck");
export const setTruckActiveMutation = RlOneClient.mutation("setTruckActive");
export const updateTransportSettingsMutation = RlOneClient.mutation("updateTransportSettings");
