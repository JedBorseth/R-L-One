import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, nextMonday, shownDate } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";

/**
 * A screen left open over midnight goes to the new day by itself. The browser's clock is set to
 * late on a Tuesday evening at the plant and run into Wednesday: both are working days, in one
 * week. All that is saved is a made-up ZZ machine.
 */
test.use({ storageState: STAFF_STATE });

const tuesday = addDays(nextMonday(), 1);
const wednesday = addDays(tuesday, 1);

/** "Tuesday, March 8", as the dashboard has it. */
const spelledOut = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

test.beforeEach(async ({ page }) => {
  test.slow();
  // 11:30 p.m. at the plant, or 10:30 where its time zone is still the old one.
  await page.clock.install({ time: new Date(`${wednesday}T06:30:00Z`) });
});

test("the planning board's today moves on at midnight", async ({ page, request }) => {
  // With no machine to plan on, the board has no days to show.
  const machine = await createTestMachine(request, {
    description: "ZZ press open over midnight",
    isPlanningResource: true,
  });
  await page.goto("/planning?layout=calendar");
  const board = page.locator('[data-scroll-x="planning-board"]');
  await expect(board.locator(`tr[data-machine="${machine}"]`)).toBeVisible({ timeout: 30_000 });
  const today = board.getByRole("columnheader").filter({ hasText: "Today" });
  await expect(today).toContainText(shownDate(tuesday));
  await page.clock.fastForward("02:00:00");
  await expect(today).toContainText(shownDate(wednesday));
  await expect(today).toHaveCount(1);
});

test("the trips board's day moves on at midnight, and not under a plan", async ({ page }) => {
  await page.goto("/trips");
  const day = page.getByLabel("Day", { exact: true });
  await expect(day).toHaveValue(shownDate(tuesday), { timeout: 30_000 });
  await page.getByRole("button", { name: "Plan the day" }).click();
  const plan = page.getByRole("dialog", { name: "Plan the day" });
  await expect(plan).toBeVisible();
  const replanned: Array<string> = [];
  page.on("request", (r) => {
    const body = r.postData() ?? "";
    if (body.includes('"planTrips"')) replanned.push(body);
  });
  await page.clock.fastForward("02:00:00");
  // The page is hidden from roles while the dialog is open, so by its label.
  await expect(day).toHaveValue(shownDate(wednesday));
  expect(replanned.filter((body) => body.includes(wednesday))).toEqual([]);
  await plan.getByRole("button", { name: "Cancel" }).click();
  await expect(plan).toBeHidden();
  await expect(page.getByRole("button", { name: "Today", exact: true })).toHaveCount(0);
});

test("the dashboard's day moves on at midnight", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText(spelledOut(tuesday))).toBeVisible({ timeout: 30_000 });
  await page.clock.fastForward("02:00:00");
  await expect(page.getByText(spelledOut(wednesday))).toBeVisible();
  await expect(page.getByText(spelledOut(tuesday))).toHaveCount(0);
});

test("a page opens cleanly on a device whose date isn't the server's", async ({ page }) => {
  // The server draws these with its own today; the browser says it is some other week.
  const errors: Array<string> = [];
  const note = (text: string) => {
    if (/Hydration failed|#418/.test(text)) errors.push(`${page.url()}: ${text.slice(0, 300)}`);
  };
  page.on("pageerror", (error) => note(error.message));
  page.on("console", (message) => message.type() === "error" && note(message.text()));
  await page.goto("/trips");
  await expect(page.getByLabel("Day", { exact: true })).toHaveValue(shownDate(tuesday), {
    timeout: 30_000,
  });
  await page.goto("/planning/morning");
  await expect(page.getByLabel("Day", { exact: true })).toHaveValue(shownDate(tuesday), {
    timeout: 30_000,
  });
  await page.goto("/planning/work-to");
  await expect(page.getByText(shownDate(tuesday)).first()).toBeVisible({ timeout: 30_000 });
  await page.goto("/stock/valuation");
  await expect(page.getByLabel("As at", { exact: true })).toHaveValue(shownDate(tuesday), {
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});
