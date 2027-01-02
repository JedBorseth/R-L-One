import { expect, test } from "./fixtures.ts";
import { closeWith, orderedItem } from "./records.ts";
import { isRefused, openDialog, press, rowWith } from "./screen.ts";

/**
 * The customer's own sheets received on a labour-only job, and the finished stock cover review
 * raising a stock job up to an item's maximum. Made-up ZZ records only.
 */

// Wide enough for every column of the review.
test.use({ viewport: { width: 1920, height: 1080 } });
test.describe.configure({ timeout: 120_000 });

test("receives the customer's own sheets on a labour-only job", async ({ page, rpc }) => {
  // An item that names no board.
  const { woNo } = await orderedItem(rpc, "ZZ Cover", { quantity: 100 });
  await page.goto(`/production/${woNo}`);
  await press(page, "Receive sheets", { timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Receive the customer's sheets" });
  await isRefused(dialog, "Receive sheets", "whole number above 0");
  await dialog.getByLabel("Sheets", { exact: true }).fill("250");
  await dialog.getByLabel("Customer's slip (optional)").fill("ZZ slip 7");
  await closeWith(dialog, "Receive sheets");

  const received = page.getByRole("list", { name: "Customer's sheets received" });
  await expect(received).toContainText("ZZ slip 7");
  await expect(page.getByText("250 sheets in")).toBeVisible();
  await press(received, /^Take off the 250 sheets/);
  await expect(page.getByText("None in yet.")).toBeVisible();
});

test("reviews finished stock against its levels and raises a stock job", async ({ page, rpc }) => {
  const { code, partId, partNo } = await orderedItem(rpc, "ZZ Cover", { quantity: 100 });
  await rpc.updatePart({ id: partId, minStock: 200 });

  // The maximum is set on the part, and can't be under the minimum.
  await page.goto(`/stock/${partId}`);
  const edit = await openDialog(page, "Edit part", undefined, { timeout: 30_000 });
  await edit.getByLabel("Maximum stock").fill("100");
  await press(edit, "Save part");
  await expect(edit).toContainText("must be at least the minimum");
  await edit.getByLabel("Maximum stock").fill("500");
  await closeWith(edit, "Save part");

  await page.goto(`/reports/finished-stock-cover?customer=${code}`);
  const row = rowWith(page, partNo);
  await expect(row).toContainText("Below minimum");
  const job = await openDialog(row, `Raise a stock job for ${partNo}`, "New stock job");
  await expect(job.getByLabel("Quantity")).toHaveValue("500");
  await press(job, "Raise job");
  await expect(page).toHaveURL(/\/production\/\d+/);

  // The stock job covers it: it leaves the review, and shows among every stocked item.
  await page.goto(`/reports/finished-stock-cover?customer=${code}`);
  await expect(page.getByText("Every item with levels is inside them.")).toBeVisible();
  await page.goto(`/reports/finished-stock-cover?customer=${code}&show=all`);
  await expect(row).toContainText("500");
});
