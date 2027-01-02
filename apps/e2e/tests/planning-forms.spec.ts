import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";

/**
 * Planning keeps what people type: the daily tasks sheet with two planners on it, and labels printed only for quantities that can be read. Every record is a
 * made-up ZZ one.
 */
test.use({ viewport: { width: 1400, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

interface Kept {
  readonly sheet: { readonly people: ReadonlyArray<{ readonly operator: string }> } | null;
}
const keptOn = (rpc: Rpc, day: string) => rpc.dailyTasks({ day });

/** A sheet with one person on it, as another planner's screen would save it. */
const sheetFor = (operator: string) => ({
  people: [{ id: "p1", operator, lines: [{ id: "l1", machine: "", order: null, note: "" }] }],
  temp: [],
  track: [],
  reminders: [],
});

test("two planners on one daily tasks sheet don't wipe each other's changes", async ({
  page,
  rpc,
}) => {
  // A day of its own, far enough out that no other test keeps a sheet for it.
  const day = businessDaysFromToday(200);
  await rpc.clearDailyTasks({ day });
  await rpc.saveDailyTasks({ day, sheet: sheetFor("ZZ First") });
  await page.goto(`/planning/morning?day=${day}`);
  const employee = page.getByRole("combobox", { name: "Employee" }).first();
  await expect(employee).toHaveValue("ZZ First");

  // Somebody else's change shows while nothing here waits to be saved.
  await rpc.saveDailyTasks({ day, sheet: sheetFor("ZZ Second") });
  await expect(employee).toHaveValue("ZZ Second", { timeout: 45_000 });

  // Both at once: the save here is refused, and the planner chooses.
  await rpc.saveDailyTasks({ day, sheet: sheetFor("ZZ Theirs") });
  await employee.fill("ZZ Mine");
  const refused = page.getByRole("alert").filter({ hasText: "changed the sheet" });
  await expect(refused).toBeVisible();
  expect((await keptOn(rpc, day)).sheet?.people[0]?.operator).toBe("ZZ Theirs");
  await refused.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await keptOn(rpc, day)).sheet?.people[0]?.operator).toBe("ZZ Mine");
  await rpc.clearDailyTasks({ day });
});

test("labels ahead of production are not printed on a guess", async ({ page, rpc }) => {
  const { woNo } = await newJob(rpc);
  await page.goto(`/production/${woNo}/labels?ahead=true`);
  const print = page.getByRole("button", { name: /^Print \d+ labels?$/ });
  await expect(print).toBeEnabled();
  const each = page.getByLabel("Pallet quantity");
  await each.fill("");
  await expect(page.getByRole("alert")).toContainText("Pallet quantity: a whole number");
  await expect(print).toBeDisabled();
  await each.fill("250");
  // Once the labels are made again.
  await expect(print).toBeEnabled();
  await page.getByLabel("Labels", { exact: true }).fill("150");
  await expect(page.getByRole("alert")).toContainText("from 1 to 99");
  await expect(print).toBeDisabled();
});
