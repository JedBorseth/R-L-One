import { businessToday } from "./dates.ts";
import type { Rpc } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";

/** Plans an operation for today, or the last day the machine worked (see floor.spec.ts). */
async function planToday(rpc: Rpc, operationId: number) {
  const today = businessToday();
  for (let back = 0; back < 10; back++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - back);
    const operations = await rpc.planOperation({
      operationId,
      plannedOn: day.toISOString().slice(0, 10),
    });
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn <= today) return;
  }
  throw new Error("the machine has no working day to plan on");
}

/**
 * A job for 1,000 two up on a 30" x 60" stock sheet, planned for today: 525 sheets, with the 5%
 * more that Issue board issues.
 */
export async function sheetJob(rpc: Rpc) {
  const grade = `${testCode()}G`;
  const material = await rpc.createMaterial({
    grade,
    description: "ZZ e2e forklift board",
  });
  const sheet = await rpc.createPart({
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const job = await newJob(rpc, { stockBoardPartId: sheet.id, numberOutDeckle: 2 });
  const details = await rpc.getWorksOrder({ woNo: job.woNo });
  const operationId = details.operations.find((o) => o.machineCode === job.machineCode)!.id;
  await planToday(rpc, operationId);
  return { ...job, grade, sheetPartId: sheet.id };
}
