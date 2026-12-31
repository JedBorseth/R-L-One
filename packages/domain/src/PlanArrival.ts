/**
 * What a planned step waits for (its board, or work a supplier has) comes in too late for the day
 * it is planned on. The one rule the plan, At risk, Expected deliveries and the notices share:
 * goods due on the day itself are in time, and with either day unknown nobody can say. Days are
 * `yyyy-mm-dd`, which sort as text. The server's SQL has the same comparison (`lateArrivals.ts`).
 */
export const arrivesAfterRun = (
  dueIn: string | null | undefined,
  runsOn: string | null | undefined,
): boolean => dueIn != null && runsOn != null && dueIn > runsOn;
