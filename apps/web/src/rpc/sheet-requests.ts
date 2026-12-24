import { floorKey } from "@/rpc/floor";
import { RlOneClient } from "@/rpc-client";

/**
 * Sheet requests and the Forklift screen (docs/sheet-requests.md). The tablets and the forklift
 * change each other's requests, so the screens also listen to the floor's key: a timer started
 * or stopped changes what the forklift sees running.
 */
export const sheetRequestsKey = "sheet-requests";
export const sheetRequestKeys = [sheetRequestsKey, floorKey];

const live = { reactivityKeys: sheetRequestKeys, staleTime: "5 seconds" } as const;

/** A machine's tablet: whether its line takes requests, and its requests of today. */
export const machineSheetRequestsQuery = (machineCode: string) =>
  RlOneClient.query("machineSheetRequests", { machineCode }, live);

export const forkliftBoardAtom = RlOneClient.query("forkliftBoard", undefined, live);

export const sheetRequestMachinesAtom = RlOneClient.query("sheetRequestMachines", undefined, {
  reactivityKeys: [sheetRequestsKey],
});

export const requestSheetsAtom = RlOneClient.mutation("requestSheets");
export const cancelSheetRequestAtom = RlOneClient.mutation("cancelSheetRequest");
export const takeSheetRequestAtom = RlOneClient.mutation("takeSheetRequest");
export const deliverSheetRequestAtom = RlOneClient.mutation("deliverSheetRequest");
export const setSheetRequestsOnAtom = RlOneClient.mutation("setSheetRequestsOn");
