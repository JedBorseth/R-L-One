import type { Locator, Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import type { Rpc } from "./fixtures.ts";
import { jobOn, planStep } from "./jobs.ts";
import { pickAction } from "./screen.ts";

/** The planning board: a lane or a row for each machine, a card for each step planned on it. */

/** How long a screen takes to show a change made elsewhere: without Neon Realtime it asks every ten seconds. */
export const CATCH_UP = { timeout: 30_000 };

/** A machine's lane, and its row in the calendar. */
export const laneOf = (page: Page, machineCode: string) =>
  page.locator(`section[data-lane="${machineCode}"]`);
export const rowOf = (page: Page, machineCode: string) =>
  page.locator(`tr[data-machine="${machineCode}"]`);

/** A job's card in a machine's lane, its row, or one day of it. */
export const cardIn = (part: Locator, machineCode: string, woNo: number) =>
  part.getByRole("button", { name: `Job ${woNo} on ${machineCode}` });

/** A job's card in its machine's lane. */
export const laneCard = (page: Page, machineCode: string, woNo: number) =>
  cardIn(laneOf(page, machineCode), machineCode, woNo);

/** Picks an action from the menu of a card in a lane, which shows once the mouse is over the card. */
export async function pickOnCard(page: Page, machineCode: string, woNo: number, action: string) {
  await laneCard(page, machineCode, woNo).hover();
  await pickAction(laneOf(page, machineCode), `Actions: job ${woNo}`, action);
}

/** The cards in a lane or a cell, top to bottom, as job numbers. */
export const jobsIn = (part: Locator): Promise<ReadonlyArray<string>> =>
  part
    .locator('[data-operation] > [aria-roledescription="draggable"]')
    .evaluateAll((cards) =>
      cards.map((card) => /Job (\d+)/.exec(card.getAttribute("aria-label") ?? "")?.[1] ?? ""),
    );

/** The jobs planned on no day, beside the board. */
export const planDrawer = (page: Page) =>
  page.getByRole("complementary", { name: "Planning drawer" });

/** Looks a job up among them, and returns its card. */
export async function findUnplanned(page: Page, woNo: number) {
  const drawer = planDrawer(page);
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(woNo));
  return drawer.getByRole("button", { name: `Unscheduled job ${woNo}` });
}

/**
 * A job of one step planned on `machineCode` on `day`, or the next day it is open. The day it
 * landed on is read back: count other days from that one, a week apart, so no weekend or holiday
 * brings two of them together.
 */
export async function plannedJob(rpc: Rpc, machineCode: string, day = businessDaysFromToday(3)) {
  const { woNo, operationId } = await jobOn(rpc, machineCode, "ZZ Planned");
  return { woNo, operationId, plannedOn: await planStep(rpc, operationId, day) };
}
