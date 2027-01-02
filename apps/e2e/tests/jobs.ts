import { expect, type Locator, type Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import type { Rpc } from "./fixtures.ts";
import { createTestMachine, newJob } from "./print-helpers.ts";
import { addCode, orderedItem, stockSheet } from "./records.ts";
import { press } from "./screen.ts";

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

/**
 * `jobOn` a machine of its own for 100 of an item cut from a stock sheet, a box a sheet, with a
 * pallet of 300 of the sheets in stock and an operator to book with.
 */
export async function boardJob(
  rpc: Rpc,
  name: string,
  item: Parameters<typeof orderedItem>[2] = {},
) {
  const sheet = await stockSheet(rpc);
  const machineCode = await createTestMachine(rpc, { description: "ZZ test press" });
  const job = await jobOn(rpc, machineCode, name, {
    quantity: 100,
    stockBoardPartId: sheet.partId,
    ...item,
  });
  return {
    ...job,
    ...(await operatorFor(rpc, job.code)),
    palletId: sheet.palletId,
    sheetNo: sheet.partNo,
  };
}

/** `newJob` with its step and an operator to book with; `design` is the item's. */
export async function jobToBook(rpc: Rpc, design?: Parameters<typeof newJob>[1]) {
  const job = await newJob(rpc, design);
  const { id: operationId } = await firstStep(rpc, job.woNo);
  return { ...job, operationId, ...(await operatorFor(rpc, job.code)) };
}

/** `jobToBook`, planned for today: the tablet of its machine lists it. */
export async function jobForToday(rpc: Rpc, design?: Parameters<typeof newJob>[1]) {
  const job = await jobToBook(rpc, design);
  await planToday(rpc, job.operationId);
  return job;
}

/**
 * A job for 1,000 on a machine of its own (crew 2, 1,000 an hour, 30 minutes of setup, labour 80
 * an hour), booked once today: 500 good in 0.5 h of setup and 0.6 h of running, and `more`.
 */
export async function bookedJob(
  rpc: Rpc,
  name: string,
  more: Partial<Parameters<Rpc["bookProduction"]>[0]> = {},
) {
  const machineCode = await createTestMachine(rpc, {
    description: `${name} press`,
    operators: 2,
    runSpeed: 1000,
    setupMinutes: 30,
    labourRate: 80,
  });
  const job = await jobOn(rpc, machineCode, name);
  await rpc.bookProduction({
    operationId: job.operationId,
    operatorCode: (await operatorFor(rpc, job.code)).operatorCode,
    goodQty: 500,
    setupHours: 0.5,
    runHours: 0.6,
    ...more,
  });
  return job;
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

/**
 * Presses one of the buttons of a job's page, the first when its panels have the same one, and
 * returns the dialog it opens, headed the same.
 */
export async function openOnJob(
  page: Page,
  button: "Book production" | "Book to stock" | "Issue material",
) {
  await page.getByRole("button", { name: button }).first().click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: button });
  await expect(dialog.getByRole("heading", { name: button })).toBeVisible();
  return dialog;
}

/** The pallets goods go to stock on, line by line: how many, and how many on each. */
export const palletLines = (dialog: Locator) => ({
  pallets: (line: number) =>
    dialog.getByRole("spinbutton", { name: `No. pallets, line ${line}`, exact: true }),
  each: (line: number) =>
    dialog.getByRole("spinbutton", { name: `Qty per pallet, line ${line}`, exact: true }),
});

/**
 * Adds a job to the batch bookings on the screen, and returns the Good box of its `step`. The page
 * is drawn on the server first, and typing is lost until React has it: it is typed on again until
 * the line is there (adding a job twice adds its lines once).
 */
export async function addToBatch(page: Page, woNo: number, step = 10) {
  const good = page.getByRole("textbox", { name: `Good, job ${woNo} step ${step}` });
  await expect(async () => {
    await page.getByLabel("Job no.").fill(String(woNo));
    await press(page, "Add job");
    await expect(good).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  return good;
}

/** A clock of the plant's that runs on a machine, as the office's pages list it. */
export const clockOn = (page: Page, machineCode: string, woNo: number) =>
  page.getByRole("listitem", { name: `${machineCode}, job ${woNo}` });
