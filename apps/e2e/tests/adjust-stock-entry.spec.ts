import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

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

test("a part with a long description doesn't widen Adjust stock", async ({ page, request }) => {
  const description =
    "ZZ regular slotted carton, double wall, printed two colours both sides with handholes";
  const { specNo, woNo } = await newJob(request, { description });
  await rpc(request, "bookToStock", { woNo, quantity: 100 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/stock/pallets");
  const form = page.getByRole("dialog", { name: "Adjust stock", exact: true });
  await expect(async () => {
    await page.getByRole("button", { name: "Adjust stock" }).click();
    await expect(form).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await form.getByRole("combobox", { name: "Part" }).click();
  await page.getByPlaceholder("Search part no. or description…").fill(specNo);
  await page.getByRole("option").filter({ hasText: specNo }).first().click();
  // Cut to fit, whole on hover.
  await expect(form.getByTitle(description)).toBeVisible();
  expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // Saved with the date half typed: the note under the box doesn't push Save from under the
  // pointer, so the first press says what is wrong.
  await form.getByLabel("Quantity", { exact: true }).fill("5");
  await form.getByLabel("Reason", { exact: true }).fill("ZZ counted again");
  await form.getByLabel("Date", { exact: true }).click();
  await page.keyboard.type("1/");
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(page.getByText("Check Date first", { exact: true })).toBeVisible();
  await expect(form).toBeVisible();
});
