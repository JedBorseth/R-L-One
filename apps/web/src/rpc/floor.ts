import { productionKey } from "@/rpc/production";
import { keys, RlOneClient } from "@/rpc-client";

/**
 * The shop-floor tablets and the timers they keep. A timer changes the job it times when it
 * stops (it books), so timer mutations also pass `productionKey`.
 */
export const floorKey = "floor";
const operatorAccountsKey = "operatorAccounts";

/** Reactivity keys of every timer mutation. */
export const timerKeys = [floorKey, productionKey];

/** Other tablets and the office change these, so they go stale fast. */
const live = { reactivityKeys: [floorKey, productionKey], staleTime: "5 seconds" } as const;

/** What one machine's tablet shows: its running timer and its jobs for today. */
export const floorMachineQuery = (machineCode: string) =>
  RlOneClient.query("floorMachine", { machineCode }, live);

/** Every timer running now. */
export const runningTimersAtom = RlOneClient.query("runningTimers", undefined, live);

/** The operator the signed-in account is linked to. */
export const floorOperatorAtom = RlOneClient.query("floorOperator", undefined, {
  reactivityKeys: [operatorAccountsKey, keys.referenceCodes],
});

export const operatorAccountsAtom = RlOneClient.query("listOperatorAccounts", undefined, {
  reactivityKeys: [operatorAccountsKey, keys.referenceCodes],
});

export const operatorAccountKeys = [operatorAccountsKey];
export const linkMyOperatorAtom = RlOneClient.mutation("linkMyOperator");
export const setOperatorAccountAtom = RlOneClient.mutation("setOperatorAccount");

/** Looks a scanned job up when the scan arrives. */
export const findFloorJobAtom = RlOneClient.lookup("floorJob");
export const startTimerAtom = RlOneClient.mutation("startTimer");
export const stopTimerAtom = RlOneClient.mutation("stopTimer");
export const updateTimerAtom = RlOneClient.mutation("updateTimer");
export const discardTimerAtom = RlOneClient.mutation("discardTimer");
export const setTimerHelpersAtom = RlOneClient.mutation("setTimerHelpers");
export const pauseTimerAtom = RlOneClient.mutation("pauseTimer");
export const resumeTimerAtom = RlOneClient.mutation("resumeTimer");
export const holdTimerAtom = RlOneClient.mutation("holdTimer");

/** Planning's notices still on the floor, with the tablets that closed each. */
export const floorNoticesAtom = RlOneClient.query("floorNotices", undefined, live);
export const sendFloorNoticeAtom = RlOneClient.mutation("sendFloorNotice");
export const withdrawFloorNoticeAtom = RlOneClient.mutation("withdrawFloorNotice");
export const closeFloorNoticeAtom = RlOneClient.mutation("closeFloorNotice");

/** The operator's own run order for today; the planning board shows it too. */
export const reorderFloorJobsAtom = RlOneClient.mutation("reorderFloorJobs");

/** Notes for next time on an item (Trello card 102). */
export const itemRunNotesKey = "itemRunNotes";
export const itemRunNotesQuery = (specNo: string) =>
  RlOneClient.query("itemRunNotes", { specNo }, { reactivityKeys: [itemRunNotesKey] });
export const addItemRunNoteAtom = RlOneClient.mutation("addItemRunNote");
export const updateItemRunNoteAtom = RlOneClient.mutation("updateItemRunNote");
export const deleteItemRunNoteAtom = RlOneClient.mutation("deleteItemRunNote");
