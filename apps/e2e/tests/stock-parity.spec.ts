import type { Page } from "@playwright/test";
import { newLocation, pickPart, startStocktake, stockAt, stockedPart } from "./buying-records.ts";
import { expect, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, openDialog, openPage, press, rowWith, says } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test.describe.configure({ timeout: 120_000 });

/** Wait for a client-rendered list: nothing is busy any more. */
async function settled(page: Page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("sums stock per part per location, and tells finished stock from material", async ({
  page,
  rpc,
}) => {
  const location = await newLocation(rpc);
  const part = await stockedPart(rpc, { quantity: 10 });
  await stockAt(rpc, part.partId, 5, location);
  await stockAt(rpc, part.partId, 3, location);

  await openPage(page, `/stock/locations?q=${part.partNo}`, "Inventory by location");
  const bay = rowWith(page, location);
  await expect(bay).toBeVisible();
  await expect(bay).toContainText("ZZ e2e stocked item");
  await expect(bay.getByRole("cell", { name: "8", exact: true }).first()).toBeVisible();
  await expect(rowWith(page, "WHSE")).toContainText("10");

  // The warehouse bin view keeps the part filter and adds the warehouse and oldest pallet.
  await page.getByRole("radio", { name: "By warehouse bin" }).click();
  await expect(page).toHaveURL(/view=bin/);
  await expect(page.getByRole("combobox", { name: "Warehouse" })).toBeVisible();
  await page.getByRole("radio", { name: "By part" }).click();
  await expect(page).not.toHaveURL(/view=bin/);

  await choose(page, "Stock", "Finished");
  await expect(page.getByText("No stock matches.")).toBeVisible();

  // The pallets themselves carry the part's description and kind.
  await page.goto(`/stock/pallets?part=${part.partId}&stock=material`);
  await settled(page);
  await expect(rowWith(page, location)).toHaveCount(2);
  await says(rowWith(page, location).first(), "ZZ e2e stocked item");
});

test("flags parts to re-order and limits the reports to a part range", async ({ page, rpc }) => {
  const due = await stockedPart(rpc, { quantity: 10, reorderLevel: 20 });
  const other = await stockedPart(rpc, { quantity: 10, minStock: 50 });

  await openPage(page, "/reports/minimum-stock", "Minimum stock list");
  await settled(page);
  await fillIn(page, { "From part": due.partNo.toLowerCase(), "To part": due.partNo });
  const row = rowWith(page, due.partNo);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Re-order");
  await expect(rowWith(page, other.partNo)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`from=${due.partNo}`));
  await expect(page.getByLabel("Style")).toBeVisible();

  // The material list takes the same range.
  await page.goto(`/reports/material-stock?from=${other.partNo}&to=${other.partNo}`);
  await expect(rowWith(page, other.partNo)).toBeVisible();
  await expect(rowWith(page, due.partNo)).toHaveCount(0);
  await expect(page.getByText(`Parts ${other.partNo} to ${other.partNo}`)).toBeVisible();
});

test("splits a count list into numbered count sheets", async ({ page, rpc }) => {
  const location = await newLocation(rpc);
  // Part numbers that sort A, B, C, so the sheets are known.
  for (const prefix of ["SA-", "SB-", "SC-"]) {
    const partNo = testCode(prefix, 14);
    await stockedPart(rpc, { partNo, quantity: 4, locationCode: location });
  }

  const dialog = await startStocktake(page, location);
  await dialog.getByRole("radio", { name: "Material" }).click();
  await dialog.getByLabel("Lines per count sheet").fill("2");
  await press(dialog, "Freeze count list");

  await expect(page.getByRole("heading", { name: /^Stocktake \d+/, level: 1 })).toBeVisible();
  const first = page.getByRole("region", { name: "Count sheet 1" });
  const second = page.getByRole("region", { name: "Count sheet 2" });
  await expect(first.getByRole("heading", { name: /Count sheet 1 of 2/ })).toBeVisible();
  await expect(rowWith(first, "ZZSA-")).toHaveCount(1);
  await expect(rowWith(first, "ZZSB-")).toHaveCount(1);
  await expect(rowWith(second, "ZZSC-")).toHaveCount(1);

  // One sheet at a time, to hand to a counter.
  await choose(page, "Count sheet", "Sheet 2");
  await expect(first).toHaveCount(0);
  await expect(rowWith(second, "ZZSC-")).toHaveCount(1);

  const id = Number(/\/stock\/stocktakes\/(\d+)/.exec(page.url())?.[1]);
  await rpc.cancelStocktake({ id });
});

test("imports counts from a scanner file and says why a row was refused", async ({ page, rpc }) => {
  const location = await newLocation(rpc);
  const part = await stockedPart(rpc, { quantity: 20, locationCode: location });
  const take = await rpc.createStocktake({ scope: "material", locationCode: location });

  await openPage(page, `/stock/stocktakes/${take.id}`, `Stocktake ${take.id}`);
  const dialog = await openDialog(page, "Import counts", "Import counts");
  await dialog
    .getByLabel("Counts", { exact: true })
    .fill(`${part.partNo},15,${location}\nZZNOPART,3\nZZBUNDLES,433 sheets`);
  // Said before importing: every row it can't read, and why.
  await expect(dialog.getByText("2 of 3 rows read.")).toBeVisible();
  await says(rowWith(dialog, "ZZBUNDLES"), "“433 sheets” isn't a plain number");
  await press(dialog, "Import 2 counts");
  // And after: that one, and the one the server refused.
  await expect(dialog.getByRole("alert")).toContainText("1 of 3 rows imported");
  await expect(rowWith(dialog, "ZZBUNDLES")).toBeVisible();
  await says(rowWith(dialog, "ZZNOPART"), "No part or pallet ZZNOPART");
  await dialog.getByRole("button", { name: "Close" }).first().click();

  // The count list (one location: one sheet), not the latest counts below it.
  const sheet = page.getByRole("region", { name: "Count sheet 1" });
  await says(rowWith(sheet, part.partNo), "15", "-5");

  // The same file again: it says so, and counts nothing twice.
  await press(page, "Import counts");
  await dialog.getByLabel("Counts", { exact: true }).fill(`${part.partNo},15,${location}`);
  await press(dialog, "Import 1 count");
  const counted = dialog.getByRole("region", { name: "Already counted" });
  await expect(counted).toContainText("this file was most likely imported before");
  await press(counted, "Leave it out");
  await expect(dialog).toBeHidden();
  const { lines } = await rpc.getStocktake({ id: take.id });
  expect(lines.map((l) => l.countedQty)).toEqual([15]);
  await rpc.cancelStocktake({ id: take.id });
});

test("transfers stock onto a pallet at another location", async ({ page, rpc }) => {
  const location = await newLocation(rpc);
  const from = await stockedPart(rpc, { quantity: 20 });
  const to = await stockedPart(rpc);

  await openPage(page, `/stock/${from.partId}`, from.partNo);
  const form = await openDialog(page, "Transfer", "Transfer stock");
  await form.getByLabel("Quantity").fill("8");
  await pickPart(form, "To part", to.partNo);
  await choose(form, "To location", new RegExp(location));
  await closeWith(form, "Transfer");

  const pallets = await rpc.listPallets({ partId: to.partId });
  expect(pallets.map((p) => [p.locationCode, p.quantity])).toEqual([[location, 8]]);
});
