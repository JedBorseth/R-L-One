import type { ProposedDueDateInput } from "@rl-one/domain";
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
export const applyMachineStandardsMutation = RlOneClient.mutation("applyMachineStandards");

/** Every machine, retired ones too: the choices for a machine's planning resource. */
export const allMachinesAtom = RlOneClient.query(
  "listMachines",
  { includeInactive: true },
  { reactivityKeys: [machinesKey] },
);

export const operationCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "operation_code",
});
export const costCentreCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "cost_centre",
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
export const setCalendarDaysMutation = RlOneClient.mutation("setCalendarDays");
export const clearCalendarDaysMutation = RlOneClient.mutation("clearCalendarDays");
export const copyMachineCalendarMutation = RlOneClient.mutation("copyMachineCalendar");

export const setNumberSequenceMutation = RlOneClient.mutation("setNumberSequence");

/** Lead times (PCKs014): they propose due dates on order entry and purchase orders. */
export const leadTimesKey = "leadTimes";
export const leadTimesAtom = RlOneClient.query("getLeadTimes", undefined, {
  reactivityKeys: [leadTimesKey],
});
/** The due date to suggest `days` (or the sales lead time) from a day, past closures and holidays. */
export const proposedDueDateQuery = (input: ProposedDueDateInput) =>
  RlOneClient.query("proposedDueDate", input, { reactivityKeys: [leadTimesKey, calendarKey] });
export const setLeadTimesMutation = RlOneClient.mutation("setLeadTimes");

/** How a new order is filled in: whether its jobs start ticked for Board decisions. */
export const orderEntrySettingsKey = "orderEntrySettings";
export const orderEntrySettingsAtom = RlOneClient.query("getOrderEntrySettings", undefined, {
  reactivityKeys: [orderEntrySettingsKey],
});
export const setOrderEntrySettingsMutation = RlOneClient.mutation("setOrderEntrySettings");

/** Tax by province: the tax code goods delivered to each province take. */
export const provinceTaxKey = "provinceTaxCodes";
export const provinceTaxCodesAtom = RlOneClient.query("listProvinceTaxCodes", undefined, {
  reactivityKeys: [provinceTaxKey],
});
export const saveProvinceTaxCodesMutation = RlOneClient.mutation("saveProvinceTaxCodes");

/** The working week: the company's, and one machine's overrides when `machineCode` is set. */
export const workingWeekQuery = (machineCode: string | undefined) =>
  RlOneClient.query("workingWeek", machineCode ? { machineCode } : {}, {
    reactivityKeys: [calendarKey],
  });
export const setWorkingWeekDayMutation = RlOneClient.mutation("setWorkingWeekDay");
export const clearWorkingWeekDayMutation = RlOneClient.mutation("clearWorkingWeekDay");

/** Planning settings (the buffer before the due date for suggested dates). */
export const planningSettingsKey = "planningSettings";
export const planningSettingsAtom = RlOneClient.query("planningSettings", undefined, {
  reactivityKeys: [planningSettingsKey],
});
export const updatePlanningSettingsMutation = RlOneClient.mutation("updatePlanningSettings");
