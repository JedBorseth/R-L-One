import { stockedPart } from "./buying-records.ts";
import { expect, test } from "./fixtures.ts";
import { contains, openPage, rowWith, savedFile } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

test("runs the stock reports, prints and exports CSV", async ({ page, rpc }) => {
  const { partNo } = await stockedPart(rpc, { quantity: 10, minStock: 50, sheetCost: 2 });
  const { partNo: freeNo } = await stockedPart(rpc, { quantity: 7 });

  // What was adjusted, for the period-end journal.
  await page.goto("/stock/valuation");
  const adjusted = rowWith(page.getByTestId("stock-adjustments"), "Adjustment");
  await expect(adjusted.first()).toContainText("$");

  await openPage(page, "/reports/minimum-stock", "Minimum stock list");
  const row = rowWith(page, partNo);
  await expect(row).toBeVisible();
  await expect(row).toContainText("40");
  await expect(page.getByRole("button", { name: "Print" })).toBeVisible();

  const csv = await savedFile(page, "Download CSV");
  expect(csv.name).toMatch(/^minimum-stock-\d{4}-\d{2}-\d{2}\.csv$/);
  contains(
    csv.text,
    "Part,Type,Description,Customer,Unit,Minimum",
    `${partNo},Other,ZZ e2e stocked item`,
  );

  await page.goto(`/reports/material-stock?q=${partNo}`);
  await expect(rowWith(page, partNo)).toContainText("10");

  await page.goto("/reports/material-stock-valuation?detailed=true&kind=other");
  await expect(page.getByRole("columnheader", { name: "Pallet" })).toBeVisible();
  await expect(rowWith(page, partNo)).toContainText("20.00");
  await expect(page.getByText("pallet's own unit cost")).toBeVisible();

  // Only what should have a cost and has none.
  await page.getByLabel("Only stock at no cost").check();
  await expect(rowWith(page, partNo)).toHaveCount(0);
  await expect(rowWith(page, freeNo)).toContainText("No cost");
});
