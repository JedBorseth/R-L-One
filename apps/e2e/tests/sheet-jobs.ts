import type { Rpc } from "./fixtures.ts";
import { jobForToday } from "./jobs.ts";
import { sheetOf } from "./office-helpers.ts";
import { testCode } from "./test-codes.ts";

/**
 * A job for 1,000 two up on a 30" x 60" stock sheet, planned for today: 525 sheets, with the 5%
 * more that Issue board issues.
 */
export async function sheetJob(rpc: Rpc) {
  const grade = `${testCode()}G`;
  const material = await rpc.createMaterial({ grade, description: "ZZ e2e forklift board" });
  const { id: sheetPartId } = await sheetOf(rpc, material.id);
  const job = await jobForToday(rpc, { stockBoardPartId: sheetPartId, numberOutDeckle: 2 });
  return { ...job, grade, sheetPartId };
}
