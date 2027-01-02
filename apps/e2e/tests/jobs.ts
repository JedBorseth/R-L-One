import { expect, type Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import type { Rpc } from "./fixtures.ts";
import { addCode, orderedItem } from "./records.ts";

/** Jobs to run, plan and book on. Made-up ZZ data only. */

export const jobOf = (rpc: Rpc, woNo: number) => rpc.getWorksOrder({ woNo });

/** The job's first step. */
export const firstStep = async (rpc: Rpc, woNo: number) => (await jobOf(rpc, woNo)).operations[0]!;

/** An ordered item (`orderedItem`) whose job has one step, on `machineCode`, planned on no day. */
export async function jobOn(
  rpc: Rpc,
  machineCode: string,
  name: string,
  ordered: Parameters<typeof orderedItem>[2] = {},
) {
  const job = await orderedItem(rpc, name, ordered);
  const { id } = await rpc.addJobOperation({ woNo: job.woNo, seq: 10, machineCode });
  return { ...job, machineCode, operationId: id };
}

/** An operator to book with, named after the job's customer. */
export async function operatorFor(rpc: Rpc, customerCode: string) {
  const operatorCode = `ZZOP${customerCode.slice(-4)}`;
  const operator = `ZZ Operator ${customerCode}`;
  await addCode(rpc, "operator", operatorCode, operator);
  return { operatorCode, operator };
}

/** Plans a step on `day`, or the next day its machine works, and returns the day it landed on. */
export async function planStep(rpc: Rpc, operationId: number, day: string, pushLater = true) {
  const steps = await rpc.planOperation({ operationId, plannedOn: day, pushLater });
  const plannedOn = steps.find((step) => step.id === operationId)?.plannedOn;
  if (!plannedOn) throw new Error("the step was not planned");
  return plannedOn;
}

/**
 * Plans a step for today, or the last day before it that its machine worked: on a weekend or a
 * holiday the server moves it on to the next working day, which the tablet lists under its day.
 */
export async function planToday(rpc: Rpc, operationId: number, pushLater = true) {
  for (let back = 0; back < 10; back++) {
    const plannedOn = await planStep(rpc, operationId, businessDaysFromToday(-back), pushLater);
    if (plannedOn <= businessDaysFromToday(0)) return plannedOn;
  }
  throw new Error("the machine has no working day to plan on");
}

/** Opens a job's page and waits until it has loaded: the skeleton has the heading too. */
export async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden();
}
