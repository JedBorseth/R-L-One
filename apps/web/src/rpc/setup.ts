import type { ProposedDueDateInput } from "@rl-one/domain";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Setup screens for machines, flutes, the production
 * calendar and document numbers. Every query here registers its key and every mutation
 * passes it, so a saved change refreshes the list it belongs to.
 */
export const machinesKey = "machines";
export const flutesKey = "flutes";
export const calendarKey = "calendar";
export const sequencesKey = "numberSequences";

export const machineAtom = (code: string) => queriesOf(machinesKey)("getMachine", { code });

export const createMachineMutation = RlOneClient.mutation("createMachine");
export const updateMachineMutation = RlOneClient.mutation("updateMachine");
export const applyMachineStandardsMutation = RlOneClient.mutation("applyMachineStandards");

/** Every machine, retired ones too: the choices for a machine's planning resource. */
export const allMachinesAtom = queriesOf(machinesKey)("listMachines", { includeInactive: true });

export const operationCodesAtom = codesQuery("operation_code");
export const costCentreCodesAtom = codesQuery("cost_centre");

/** Every flute, retired ones too. */
export const flutesAtom = queriesOf(flutesKey)("listFlutes", { includeInactive: true });
export const upsertFluteMutation = RlOneClient.mutation("upsertFlute");

export const setCalendarDayMutation = RlOneClient.mutation("setCalendarDay");
export const deleteCalendarDayMutation = RlOneClient.mutation("deleteCalendarDay");
export const setCalendarDaysMutation = RlOneClient.mutation("setCalendarDays");
export const clearCalendarDaysMutation = RlOneClient.mutation("clearCalendarDays");
export const copyMachineCalendarMutation = RlOneClient.mutation("copyMachineCalendar");

export const setNumberSequenceMutation = RlOneClient.mutation("setNumberSequence");

/** Lead times (PCKs014): they propose due dates on order entry and purchase orders. */
export const leadTimesKey = "leadTimes";
export const leadTimesAtom = queriesOf(leadTimesKey)("getLeadTimes", undefined);
/** The due date to suggest `days` (or the sales lead time) from a day, past closures and holidays. */
export const proposedDueDateQuery = (input: ProposedDueDateInput) =>
  queriesOf(leadTimesKey, calendarKey)("proposedDueDate", input);
export const setLeadTimesMutation = RlOneClient.mutation("setLeadTimes");

/** How a new order is filled in: whether its jobs start ticked for Board decisions. */
export const orderEntrySettingsKey = "orderEntrySettings";
export const orderEntrySettingsAtom = queriesOf(orderEntrySettingsKey)(
  "getOrderEntrySettings",
  undefined,
);
export const setOrderEntrySettingsMutation = RlOneClient.mutation("setOrderEntrySettings");

/** Tax by province: the tax code goods delivered to each province take. */
export const provinceTaxKey = "provinceTaxCodes";
export const provinceTaxCodesAtom = queriesOf(provinceTaxKey)("listProvinceTaxCodes", undefined);
export const saveProvinceTaxCodesMutation = RlOneClient.mutation("saveProvinceTaxCodes");

/** The working week: the company's, and one machine's overrides when `machineCode` is set. */
export const workingWeekQuery = (machineCode: string | undefined) =>
  queriesOf(calendarKey)("workingWeek", machineCode ? { machineCode } : {});
export const setWorkingWeekDayMutation = RlOneClient.mutation("setWorkingWeekDay");
export const clearWorkingWeekDayMutation = RlOneClient.mutation("clearWorkingWeekDay");

/** Planning settings (the buffer before the due date for suggested dates). */
export const planningSettingsKey = "planningSettings";
export const planningSettingsAtom = queriesOf(planningSettingsKey)("planningSettings", undefined);
export const updatePlanningSettingsMutation = RlOneClient.mutation("updatePlanningSettings");
