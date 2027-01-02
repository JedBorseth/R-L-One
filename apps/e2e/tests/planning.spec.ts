import { nextMonday } from "./dates.ts";
import { dragOnPlan } from "./drag.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { jobOn } from "./jobs.ts";
import { cardIn, findUnplanned, jobsIn, planDrawer, rowOf } from "./plan-board.ts";
import { createTestMachine } from "./print-helpers.ts";
import { addCode } from "./records.ts";
import { openPage, press } from "./screen.ts";
import { testCode } from "./test-codes.ts";

// Wide enough for the whole week and the drawer side by side.
test.use({ viewport: { width: 1800, height: 1000 } });

/** A made-up machine. */
const newMachine = (rpc: Rpc) =>
  createTestMachine(rpc, { description: "ZZ planning press", operators: 2 });

test("plans jobs from the drawer by drag and drop, orders the day and unschedules", async ({
  page,
  rpc,
}) => {
  // Two jobs, five drags and a reload on a dev server.
  test.setTimeout(90_000);
  const machineCode = await newMachine(rpc);
  const { woNo: first } = await jobOn(rpc, machineCode, "ZZ Planning", { dueIn: 14 });
  const { woNo: second } = await jobOn(rpc, machineCode, "ZZ Planning", { dueIn: 14 });

  await openPage(page, `/planning?layout=calendar&week=${nextMonday()}`, "Planning");
  const row = rowOf(page, machineCode);
  await expect(row).toBeVisible();

  // The second working day of next week on this machine.
  const cell = row.locator("td[data-day]").filter({ hasNotText: "Closed" }).nth(1);
  const day = await cell.getAttribute("data-day");
  expect(day).not.toBeNull();

  await dragOnPlan(await findUnplanned(page, first), cell);
  await expect(cardIn(cell, machineCode, first)).toBeVisible();
  await expect(page.getByText(`Job ${first} planned on ${machineCode}`)).toBeVisible();

  // The second job dropped on the first runs before it.
  await dragOnPlan(await findUnplanned(page, second), cardIn(cell, machineCode, first));
  await expect.poll(() => jobsIn(cell)).toEqual([String(second), String(first)]);

  // The plan is saved: it survives a reload.
  await page.reload();
  const saved = rowOf(page, machineCode).locator(`td[data-day="${day}"]`);
  await expect.poll(() => jobsIn(saved)).toEqual([String(second), String(first)]);

  // Back to the drawer.
  await dragOnPlan(cardIn(saved, machineCode, first), page.getByText("Drop here to unschedule"));
  await expect(page.getByText(`Job ${first} is back in the drawer`)).toBeVisible();
  await expect.poll(() => jobsIn(saved)).toEqual([String(second)]);
  await expect(await findUnplanned(page, first)).toBeVisible();
});

test("crews a machine for the week and copies it to the next", async ({ page, rpc }) => {
  const machineCode = await newMachine(rpc);
  await jobOn(rpc, machineCode, "ZZ Planning");
  const operator = testCode();
  await addCode(rpc, "operator", operator, `${operator} Tester`);

  const week = nextMonday();
  await page.goto(`/planning?layout=calendar&week=${week}`);
  const row = rowOf(page, machineCode);
  await press(row, `Crew for ${machineCode}`);
  await page.getByRole("option", { name: new RegExp(`${operator} Tester`) }).click();
  await page.keyboard.press("Escape");
  await expect(row.getByText(operator, { exact: true })).toBeVisible();
  // The machine needs two operators; one is on it.
  await expect(row.getByRole("button", { name: `Crew for ${machineCode}` })).toHaveText("1/2");

  // The week after starts empty; copy this week's crew into it.
  await press(page, "Next week");
  await expect(page).toHaveURL(/week=/);
  const nextRow = rowOf(page, machineCode);
  await expect(nextRow.getByText(operator, { exact: true })).toHaveCount(0);
  const drawer = planDrawer(page);
  await drawer.getByRole("tab", { name: "Crew" }).click();
  await press(drawer, "Copy last week");
  // Another run may have crewed that week already: then it asks before replacing the crew.
  const replace = page.getByRole("alertdialog").getByRole("button", { name: "Replace crew" });
  const copied = nextRow.getByText(operator, { exact: true });
  await expect(replace.or(copied)).toBeVisible();
  if (await replace.isVisible()) await replace.click();
  await expect(copied).toBeVisible();
});
