import { openPo, openPurchaseOrders, openStock, stockedPart, sundryPo } from "./buying-records.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { openPage, rowWith } from "./screen.ts";

// The lists load several RPCs; a busy dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("read-only staff see purchase orders and stock without edit buttons or costs", async ({
  rpc,
  pageAs,
}) => {
  const { code, name, poNo } = await sundryPo(rpc, [
    {
      description: "ZZ access wrap",
      quantity: 10,
      price: 23.45,
      dueOn: businessDaysFromToday(5),
    },
  ]);
  const { partNo, partId } = await stockedPart(rpc, { quantity: 5, sheetCost: 7.89 });
  const page = await pageAs(["readonly"]);

  const search = await openPurchaseOrders(page);
  await expect(page.getByRole("heading", { level: 1, name: "Purchase orders" })).toBeVisible();
  await expect(page.getByText("Value on order", { exact: true })).toHaveCount(0);
  await search.fill(code);
  const row = rowWith(page, String(poNo));
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("$");

  await openPo(page, poNo);
  await expect(page.getByText("ZZ access wrap")).toBeVisible();
  await expect(page.getByText("Order value")).toHaveCount(0);
  await expect(page.getByText("234.50")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Receive goods" })).toHaveCount(0);

  await page.goto(`/suppliers/${code}`);
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);

  const parts = await openStock(page);
  await expect(page.getByText("Pallets on hand", { exact: true })).toBeVisible();
  await expect(page.getByText("Stock value", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Top parts by value" })).toHaveCount(0);
  for (const name of ["New part", "Adjust stock"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  // Where the button would be, it says who can adjust stock.
  const whoCan =
    "Adjusting stock needs Production / Planning, Purchasing, Warehouse / Shipping, Manager or Admin.";
  await expect(page.getByText(whoCan)).toBeVisible();
  await parts.fill(partNo);
  await rowWith(page, partNo).click();
  const sheet = page.getByRole("dialog", { name: partNo });
  await expect(sheet.getByRole("heading", { name: "Pallets" })).toBeVisible();
  const changes = ["Adjust stock", "Transfer", "Allocate", "Edit part"];
  for (const name of changes) {
    await expect(sheet.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(sheet.getByText("Unit cost")).toHaveCount(0);

  await page.goto(`/stock/${partId}`);
  await expect(page.getByText("ZZ e2e stocked item").first()).toBeVisible();
  await expect(page.getByText("Sheet cost")).toHaveCount(0);
  await expect(page.getByText("7.89")).toHaveCount(0);
  for (const name of changes) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.getByText(whoCan)).toBeVisible();

  await openPage(page, "/stock/movements", "Inventory audit");
  await expect(page.getByText(whoCan)).toBeVisible();
  await expect(page.getByRole("button", { name: "Adjust stock" })).toHaveCount(0);
});
