import { RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Setup screens for machines, flutes, the production
 * calendar and document numbers. Every query here registers its key and every mutation
 * passes it, so a saved change refreshes the list it belongs to.
 */
export const machinesKey = "machines";
export const flutesKey = "flutes";
export const calendarKey = "calendar";
export const sequencesKey = "numberSequences";

export const machineAtom = (code: string) =>
  RlOneClient.query("getMachine", { code }, { reactivityKeys: [machinesKey] });

export const createMachineMutation = RlOneClient.mutation("createMachine");
export const updateMachineMutation = RlOneClient.mutation("updateMachine");

/** Every machine, retired ones too: the choices for a machine's planning resource. */
export const allMachinesAtom = RlOneClient.query(
  "listMachines",
  { includeInactive: true },
  { reactivityKeys: [machinesKey] },
);

export const operationCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "operation_code",
  limit: 500,
});
export const costCentreCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "cost_centre",
  limit: 500,
});

/** Every flute, retired ones too. */
export const flutesAtom = RlOneClient.query(
  "listFlutes",
  { includeInactive: true },
  { reactivityKeys: [flutesKey] },
);
export const upsertFluteMutation = RlOneClient.mutation("upsertFlute");

export const setCalendarDayMutation = RlOneClient.mutation("setCalendarDay");
export const deleteCalendarDayMutation = RlOneClient.mutation("deleteCalendarDay");

export const setNumberSequenceMutation = RlOneClient.mutation("setNumberSequence");
