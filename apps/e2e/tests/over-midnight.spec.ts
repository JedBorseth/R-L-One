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

test("the dashboard's day moves on at midnight", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText(spelledOut(tuesday))).toBeVisible({ timeout: 30_000 });
  await page.clock.fastForward("02:00:00");
  await expect(page.getByText(spelledOut(wednesday))).toBeVisible();
  await expect(page.getByText(spelledOut(tuesday))).toHaveCount(0);
});
