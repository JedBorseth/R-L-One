import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 900 } });
// The pages load several lists; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/** A made-up customer with a delivery address and one part with a default price. */
async function customerWithDepot(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Deliver-to ${code}` });
  const depot = await rpc<{ id: number; number: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ Depot",
    addressLines: ["5 ZZ Dock Road"],
  });
  const partNo = `ZZE2E-${testCode(8)}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ e2e tray",
  });
  await rpc(request, "setCustomerPriceBands", {
    customerCode: code,
    partId: part.id,
    description: "ZZ e2e tray",
    bands: [{ fromQty: 0, priceEach: 2 }],
    reason: "ZZ first prices",
  });
  return { code, partNo, partId: part.id, depot };
}

const listRow = (page: Page, partNo: string, deliverTo: string) =>
  page
    .getByRole("row")
    .filter({ hasText: deliverTo })
    .filter({ has: page.getByRole("button", { name: `Edit prices for ${partNo}` }) });

test("sets a deliver-to price from the price list and edits it from the address", async ({
  page,
  request,
}) => {
  const { code, partNo, depot } = await customerWithDepot(request);
  const depotLabel = `#${depot.number} ZZ Depot`;

  await page.goto(`/prices?customer=${code}`);
  const defaultRow = listRow(page, partNo, "Default");
  await expect(defaultRow).toContainText("$2.000 at any quantity", { timeout: 30_000 });
  await defaultRow.getByRole("button", { name: `Deliver-to price for ${partNo}` }).click();

  const dialog = page.getByRole("dialog", { name: `Deliver-to price for ${partNo}` });
  // It starts from the default bands; an address must be chosen.
  await expect(dialog.getByLabel("Price each, band 1")).toHaveValue("2");
  await dialog.getByLabel("Price each, band 1").fill("2.4");
  await dialog.getByLabel("Reason").fill("ZZ depot delivery");
  await dialog.getByRole("button", { name: "Save prices" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose the delivery address");
  await dialog.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: new RegExp(`^${depotLabel}`) }).click();
  await dialog.getByRole("button", { name: "Save prices" }).click();
  await expect(dialog).toBeHidden();

  const depotRow = listRow(page, partNo, depotLabel);
  await expect(depotRow).toContainText("$2.400 at any quantity");
  await expect(defaultRow).toContainText("$2.000 at any quantity");
  await expect(page.getByRole("row").filter({ hasText: "ZZ depot delivery" })).toContainText(
    `#${depot.number}`,
  );

  // The delivery address card opens the same lists.
  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: `Deliver-to prices for address ${depot.number}` }).click();
  const prices = page.getByRole("dialog", { name: `Deliver-to prices for ${depotLabel}` });
  const row = prices.getByRole("row").filter({ hasText: partNo });
  await expect(row).toContainText("$2.400 at any quantity");
  await row.getByRole("button", { name: `Edit prices for ${partNo}` }).click();
  const edit = page.getByRole("dialog", { name: `Edit prices for ${partNo}` });
  await edit.getByLabel("Price each, band 1").fill("2.35");
  await edit.getByLabel("Reason").fill("ZZ depot review");
  await edit.getByRole("button", { name: "Save prices" }).click();
  await expect(edit).toBeHidden();
  await expect(row).toContainText("$2.350 at any quantity");
});

test("sets and approves a deliver-to price from its margins (PCKt015a)", async ({
  page,
  request,
}) => {
  const { code, partNo, partId, depot } = await customerWithDepot(request);
  await rpc(request, "setCustomerPriceBands", {
    customerCode: code,
    partId,
    deliveryAddressId: depot.id,
    description: "ZZ e2e tray",
    bands: [{ fromQty: 0, priceEach: 2.5 }],
    reason: "ZZ depot prices",
  });
  const depotLabel = `#${depot.number} ZZ Depot`;

  await page.goto(`/prices?customer=${code}`);
  const depotRow = listRow(page, partNo, depotLabel);
  await expect(depotRow).toContainText("$2.500 at any quantity", { timeout: 30_000 });
  await depotRow.getByRole("button", { name: `Margins for ${partNo} ${depotLabel}` }).click();

  const dialog = page.getByRole("dialog", { name: new RegExp(`^Margins for ${partNo}`) });
  const margins = dialog.getByRole("table", { name: "Deliver-to margins" });
  await expect(margins.getByLabel("Price each from 0", { exact: true })).toHaveValue("2.5");
  await margins.getByLabel("Price each from 0", { exact: true }).fill("2.6");
  await dialog.getByRole("button", { name: "Approve prices" }).click();
  await expect(dialog).toBeHidden();
  await expect(depotRow).toContainText("$2.600 at any quantity");

  // The approval is kept with the list.
  await depotRow.getByRole("button", { name: `Margins for ${partNo} ${depotLabel}` }).click();
  await expect(dialog).toContainText(/Approved .+ by /);
});
