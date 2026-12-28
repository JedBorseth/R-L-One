import { attachmentsKey } from "@/rpc/attachments";
import { RlOneClient } from "@/rpc-client";

/**
 * Problems reported from the shop floor tablets (docs/floor-problems.md). The tablets and the
 * office change each other's problems, and a report adds its photo to the job's Documents.
 */
export const floorProblemsKey = "floor-problems";
export const floorProblemKeys = [floorProblemsKey, attachmentsKey];

const live = { reactivityKeys: [floorProblemsKey], staleTime: "5 seconds" } as const;

/** A machine's tablet: whether its line takes problem reports, and its problems. */
export const machineFloorProblemsQuery = (machineCode: string) =>
  RlOneClient.query("machineFloorProblems", { machineCode }, live);

/** The office list: open problems, or those fixed in the last 30 days. */
export const floorProblemsQuery = (show: "open" | "fixed") =>
  RlOneClient.query("listFloorProblems", { show }, live);

/** One job's problems, for its page. */
export const jobFloorProblemsQuery = (woNo: number) =>
  RlOneClient.query("listFloorProblems", { woNo }, live);

export const floorProblemSettingsAtom = RlOneClient.query("floorProblemSettings", undefined, {
  reactivityKeys: [floorProblemsKey],
});

export const reportFloorProblemAtom = RlOneClient.mutation("reportFloorProblem");
export const answerFloorProblemAtom = RlOneClient.mutation("answerFloorProblem");
export const setFloorProblemsOnAtom = RlOneClient.mutation("setFloorProblemsOn");
export const setFloorProblemRecipientsAtom = RlOneClient.mutation("setFloorProblemRecipients");
