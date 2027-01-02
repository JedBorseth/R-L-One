/**
 * What a planned step waits for comes in too late for the day it is planned on. Goods due on the
 * day itself are in time, and with either day unknown nobody can say. Days are `yyyy-mm-dd`. The
 * server's SQL has the same comparison (`lateArrivals.ts`).
 */
export const arrivesAfterRun = (
  dueIn: string | null | undefined,
  runsOn: string | null | undefined,
): boolean => dueIn != null && runsOn != null && dueIn > runsOn;
