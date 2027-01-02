import type { Locator, Page } from "@playwright/test";
import { boughtInItem, newSupplier, openPurchaseOrders, raisedPo } from "./buying-records.ts";
import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { addCode, closeWith } from "./records.ts";
import {
  choose,
  contains,
  fillIn,
  openDialog,
  pickAction,
  press,
  rowWith,
  says,
  shows,
} from "./screen.ts";
import { testCode } from "./test-codes.ts";

/** Opens "New PO" on Purchase orders, for a supplier. Returns the dialog. */
async function newPo(page: Page, supplierName: string, type?: RegExp) {
  await openPurchaseOrders(page);
  const dialog = await openDialog(page, "New PO", "New purchase order", { exact: true });
  if (type) await choose(dialog, "Type", type);
  await choose(dialog, "Supplier", new RegExp(supplierName));
  return dialog;
}

/** Raises the PO typed in, which opens. Returns its number. */
async function raise(page: Page, dialog: Locator) {
  await press(dialog, "Raise PO");
  return raisedPo(page);
}

/** Picks a product by its number in a dialog. */
async function pickProduct(dialog: Locator, partNo: string) {
  await dialog.getByLabel("Product").fill(partNo);
  await press(dialog, new RegExp(partNo.replace(".", "\\.")));
}

test("raises a sundry PO on screen, codes its lines and prices them locally", async ({
  page,
  rpc,
}) => {
  const { code, name } = await newSupplier(rpc, "ZZ Import Sundries", { currencyCode: "USD" });
  await rpc.updateSupplier({ code, defaultNominal: "5100-ZZ" });

  let dialog = await newPo(page, name);
  await dialog.getByLabel(/Exchange rate/).fill("1.25");
  // Keyed after the event: the PO carries the day the order was placed.
  await dialog.getByLabel("Order date").fill("2026-11-02");
  await raise(page, dialog);
  await shows(page, "1.25 CAD per USD", "Ordered 11/02/26");

  dialog = await openDialog(page, "Add line", "Add line");
  await fillIn(dialog, { Description: "ZZ safety gloves", Quantity: "10" });
  // Its two boxes are linked at the PO's rate: typing in either fills in the other.
  const price = dialog.getByLabel(/^Price/);
  const inCad = dialog.getByLabel("The same price in C$");
  await inCad.fill("6.25");
  await expect(price).toHaveValue("5.00");
  await price.fill("4");
  await expect(inCad).toHaveValue("5.00");
  await dialog.getByLabel("Department").fill("PROD");
  await closeWith(dialog, "Add line");
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  // Not its row in the supplier follow-ups, there once it is completed short.
  const row = page
    .getByRole("row")
    .filter({ hasText: "ZZ safety gloves", hasNotText: "Ask supplier to send the rest" });
  // The nominal defaults to the supplier's default nominal code.
  await says(row, "PROD / — / 5100-ZZ", "$40.00 USD ($50.00 CAD)");

  await pickAction(page, "Actions for line 1", "Edit");
  dialog = page.getByRole("dialog", { name: "Edit line 1" });
  await fillIn(dialog, { Quantity: "1,200", "Cost centre": "CC9" });
  await closeWith(dialog, "Save");
  await says(row, "/ 1,200", "PROD / CC9 / 5100-ZZ", "$6,000.00 CAD");

  await pickAction(page, "Actions for line 1", "Complete");
  await press(page.getByRole("dialog"), "Complete line");
  await expect(row).toContainText("Complete");
});

test("ties a sundry PO to the sales order it is bought for", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  const { orderNo } = await boughtInItem(rpc);
  const { name } = await newSupplier(rpc, "ZZ Packing Supplies");

  // The old system's Manual Order box: the order is named as the PO is raised.
  const dialog = await newPo(page, name);
  await dialog.getByLabel("Sales order").fill(String(orderNo));
  const poNo = await raise(page, dialog);
  const orderLink = page.locator(`a[href="/orders/${orderNo}"]`);
  await expect(page.getByText("Sales order", { exact: true })).toBeVisible();
  await expect(orderLink.first()).toBeVisible();

  const line = await openDialog(page, "Add line", "Add line");
  await fillIn(line, { Description: "ZZ corner protectors", Quantity: "20" });
  await line.getByLabel(/^Price/).fill("1.5");
  await closeWith(line, "Add line");

  // The order lists what was bought for it.
  await page.goto(`/orders/${orderNo}`);
  await says(page.getByTestId("order-purchase-lines"), `PO ${poNo}`, "ZZ corner protectors");

  // Edit checks the order exists, and blank takes the PO off it.
  await page.goto(`/purchasing/${poNo}`);
  const edit = await openDialog(page, "Edit", `Edit PO ${poNo}`, { exact: true, timeout: 30_000 });
  await expect(edit.getByLabel("Sales order")).toHaveValue(String(orderNo));
  await edit.getByLabel("Sales order").fill("999999999");
  await press(edit, "Save");
  await expect(edit.getByRole("alert")).toContainText("999999999 was not found");
  await edit.getByLabel("Sales order").fill("");
  await closeWith(edit, "Save");
  await expect(page.getByText("Sales order", { exact: true })).toHaveCount(0);
  await expect(orderLink).toHaveCount(0);
});

test("puts standard notes on a new PO and an existing one, and prints them", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { name } = await newSupplier(rpc);
  const pallets = testCode("A");
  const partials = testCode("B");
  await addCode(
    rpc,
    "standard_po_note",
    pallets,
    "ZZ deliver on 48 x 40 pallets\nZZ call before delivery",
  );
  await addCode(rpc, "standard_po_note", partials, "ZZ no partial shipments");
  try {
    const dialog = await newPo(page, name);
    // A standard note goes after what is already typed, on its own line.
    await dialog.getByLabel("Notes").fill("ZZ typed first");
    await pickAction(dialog, "Add standard note", new RegExp(pallets));
    await expect(dialog.getByLabel("Notes")).toHaveValue(
      "ZZ typed first\nZZ deliver on 48 x 40 pallets\nZZ call before delivery",
    );
    const poNo = await raise(page, dialog);

    // Another, on the PO once raised.
    const edit = await openDialog(page, "Edit", `Edit PO ${poNo}`, {
      exact: true,
      timeout: 30_000,
    });
    await pickAction(edit, "Add standard note", new RegExp(partials));
    await expect(edit.getByLabel("Notes")).toHaveValue(
      /ZZ call before delivery\nZZ no partial shipments$/,
    );
    await closeWith(edit, "Save");

    // The PO keeps the text, and prints it.
    await page.goto(`/purchasing/${poNo}/print`);
    contains(
      (await downloadPdf(page)).text,
      "ZZ typed first",
      "ZZ deliver on 48 x 40 pallets",
      "ZZ no partial shipments",
    );
  } finally {
    // Codes are never deleted: retire these, so other tests' menus do not fill with them.
    for (const code of [pallets, partials]) {
      await rpc.setReferenceCodeActive({ kind: "standard_po_note", code, active: false });
    }
  }
});

test("prices a bought-in product for a supplier and orders it on a stocked-product PO", async ({
  page,
  rpc,
}) => {
  const { specNo: partNo } = await boughtInItem(rpc);
  const { code: supplier, name } = await newSupplier(rpc, "ZZ Tray Maker");

  // A price on file for the product, entered on the supplier's page.
  await page.goto(`/suppliers/${supplier}`);
  await page.getByRole("tab", { name: "Product prices" }).click({ timeout: 30_000 });
  let dialog = await openDialog(page, "Add price", "Add product price");
  await pickProduct(dialog, partNo);
  await dialog.getByLabel(/^Price/).fill("0.85");
  await fillIn(dialog, { "Pack size": "25", "Supplier ref": "ZZ-TRAY-1" });
  await closeWith(dialog, "Save price");
  await expect(page.getByRole("cell", { name: "ZZ-TRAY-1", exact: true })).toBeVisible();

  await raise(page, await newPo(page, name, /^Stocked products/));
  dialog = await openDialog(page, "Add line", "Add line");
  await pickProduct(dialog, partNo);
  // Price, pack size and ref come from the price on file.
  await expect(dialog.getByLabel(/^Price/)).toHaveValue("0.85");
  await expect(dialog.getByLabel("Pack size")).toHaveValue("25");
  await expect(dialog.getByLabel("Supplier ref")).toHaveValue("ZZ-TRAY-1");
  await dialog.getByLabel("Quantity").fill("1000");
  await closeWith(dialog, "Add line");
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await says(rowWith(page, partNo), "ZZ-TRAY-1", "Packs of 25", "$850.00");
});
