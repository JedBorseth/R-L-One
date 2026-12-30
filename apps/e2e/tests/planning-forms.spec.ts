import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * Planning keeps what people type: the daily tasks sheet with two planners on it, dates typed
 * into the filters, and labels printed only for quantities that can be read. Every record is a
 * made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1400, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

interface Kept {
  readonly sheet: { readonly people: ReadonlyArray<{ readonly operator: string }> } | null;
}
const keptOn = (request: APIRequestContext, day: string) =>
  rpc<Kept>(request, "dailyTasks", { day });

/** A sheet with one person on it, as another planner's screen would save it. */
const sheetFor = (operator: string) => ({
  people: [{ id: "p1", operator, lines: [{ id: "l1", machine: "", order: null, note: "" }] }],
  temp: [],
  track: [],
  reminders: [],
});

test("two planners on one daily tasks sheet don't wipe each other's changes", async ({
  page,
  request,
}) => {
  // A day of its own, far enough out that no other test keeps a sheet for it.
  const day = businessDaysFromToday(200);
  await rpc(request, "clearDailyTasks", { day });
  await rpc(request, "saveDailyTasks", { day, sheet: sheetFor("ZZ First") });
  await page.goto(`/planning/morning?day=${day}`);
  const employee = page.getByRole("combobox", { name: "Employee" }).first();
  await expect(employee).toHaveValue("ZZ First", { timeout: 30_000 });

  // Somebody else's change shows while nothing here waits to be saved.
  await rpc(request, "saveDailyTasks", { day, sheet: sheetFor("ZZ Second") });
  await expect(employee).toHaveValue("ZZ Second", { timeout: 45_000 });

  // Both at once: the save here is refused, and the planner chooses.
  await rpc(request, "saveDailyTasks", { day, sheet: sheetFor("ZZ Theirs") });
  await employee.fill("ZZ Mine");
  const refused = page.getByRole("alert").filter({ hasText: "changed the sheet" });
  await expect(refused).toBeVisible();
  expect((await keptOn(request, day)).sheet?.people[0]?.operator).toBe("ZZ Theirs");
  await refused.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await keptOn(request, day)).sheet?.people[0]?.operator).toBe("ZZ Mine");

  // Start again asks first.
  await page.getByRole("button", { name: "Start again" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect(employee).toHaveValue("ZZ Mine");
  await rpc(request, "clearDailyTasks", { day });
});

test("a whole date can be typed into a report's filter", async ({ page }) => {
  await page.goto("/reports/oee");
  const from = page.getByLabel("From", { exact: true });
  await expect(from).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await from.click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("11152026", { delay: 60 });
  await expect(from).toHaveValue("2026-11-15");
  await expect(page).toHaveURL(/2026-11-15/);
});

test("labels ahead of production are not printed on a guess", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  await page.goto(`/production/${woNo}/labels?ahead=true`);
  const print = page.getByRole("button", { name: /^Print \d+ labels?$/ });
  await expect(print).toBeEnabled({ timeout: 30_000 });
  const each = page.getByLabel("Pallet quantity");
  await each.fill("");
  await expect(page.getByRole("alert")).toContainText("Pallet quantity: a whole number");
  await expect(print).toBeDisabled();
  await each.fill("250");
  // Once the labels are made again.
  await expect(print).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel("Labels", { exact: true }).fill("150");
  await expect(page.getByRole("alert")).toContainText("from 1 to 99");
  await expect(print).toBeDisabled();
});
