import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { pressUntil } from "./office-helpers.ts";
import { newJob } from "./print-helpers.ts";
import { fillIn, openPage, press } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

const openAdjust = (page: Page) =>
  pressUntil(page, "Adjust stock", page.getByRole("dialog", { name: "Adjust stock", exact: true }));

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
      await openPage(page, path, heading);
      const form = await openAdjust(page);
      await expect(form.getByText("Corrects the stock on a pallet.")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(form).toBeHidden();
    });
  }
});

test("a part with a long description doesn't widen Adjust stock", async ({ page, rpc }) => {
  const description =
    "ZZ regular slotted carton, double wall, printed two colours both sides with handholes";
  const { specNo, woNo } = await newJob(rpc, { description });
  await rpc.bookToStock({ woNo, quantity: 100 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/stock/pallets");
  const form = await openAdjust(page);
  await form.getByRole("combobox", { name: "Part" }).click();
  await page.getByPlaceholder("Search part no. or description…").fill(specNo);
  await page.getByRole("option").filter({ hasText: specNo }).first().click();
  // Cut to fit, whole on hover.
  await expect(form.getByTitle(description)).toBeVisible();
  expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // Saved with the date half typed: the note under the box doesn't push Save from under the
  // pointer, so the first press says what is wrong.
  await fillIn(form, { Quantity: "5", Reason: "ZZ counted again" }, { exact: true });
  await form.getByLabel("Date", { exact: true }).click();
  await page.keyboard.type("1/");
  await press(form, "Save adjustment");
  await expect(page.getByText("Check Date first", { exact: true })).toBeVisible();
  await expect(form).toBeVisible();
});
