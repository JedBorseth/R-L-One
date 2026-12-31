import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

/** On an office laptop (1280 px) a list too wide for the screen keeps what it is read for. */
test("wide lists keep the board, and where an order is in production", async ({ page }) => {
  const { code, orderNo } = await newJob(page.request);

  await page.goto(`/specs?q=${code}`);
  await expect(page.getByRole("row").filter({ hasText: code })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("columnheader", { name: "Board" })).toBeVisible();

  await page.goto(`/orders?q=${code}&rep=all`);
  await expect(page.getByRole("row").filter({ hasText: String(orderNo) })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("columnheader", { name: "Production" })).toBeVisible();
});
