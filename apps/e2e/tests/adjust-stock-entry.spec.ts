import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * Adjust stock is on every stock screen, not only the stock list and a part's page (Trello
 * card #27: "Is there a spot to do a stock adjustment, other than just to view stock
 * movement?"). Each button opens the same one-pallet adjustment.
 */
test("every stock screen opens Adjust stock", async ({ page }) => {
  test.slow();
  for (const [path, heading] of [
    ["/stock/movements", "Inventory audit"],
    ["/stock/pallets", "Finished stock"],
    ["/stock/locations", "Inventory by location"],
    ["/stock/board", "Board inventory"],
    ["/reports/material-stock", "Material stock list"],
  ] as const) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
      const button = page.getByRole("button", { name: "Adjust stock" });
      const form = page.getByRole("dialog", { name: "Adjust stock", exact: true });
      // The page is server-rendered: retry until the click lands after hydration.
      await expect(async () => {
        await button.click();
        await expect(form).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await expect(form.getByText("Corrects the stock on a pallet.")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(form).toBeHidden();
    });
  }
});
