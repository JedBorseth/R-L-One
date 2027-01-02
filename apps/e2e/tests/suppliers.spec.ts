import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { addCode, closeWith } from "./records.ts";
import { fillIn, openDialog, openPage, pickAction, press, rowWith, says } from "./screen.ts";
import { testCode } from "./test-codes.ts";

/** Open the supplier list and wait for it to load (it renders only in the browser). */
async function openSuppliers(page: Page) {
  await openPage(page, "/suppliers", "Suppliers");
  await expect(page.getByPlaceholder("Search suppliers…")).toBeVisible();
}

async function fillNewSupplier(page: Page, code: string, name: string) {
  await page.getByRole("button", { name: "New supplier" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New supplier" });
  await expect(dialog).toBeVisible();
  await fillIn(
    dialog,
    { Code: code, Name: name, Phone: "555-0100", Email: "orders@zz-test.example" },
    { exact: true },
  );
  return dialog;
}

test("shows the supplier overview", async ({ page }) => {
  await openSuppliers(page);
  for (const label of ["Active suppliers", "Open purchase orders", "Value on order"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  // Faceted filters sit in the toolbar (popover triggers), not the column headers.
  const filters = page.locator('[data-slot="popover-trigger"]');
  await expect(filters.filter({ hasText: "Type" })).toBeVisible();
  await expect(filters.filter({ hasText: "Status" })).toContainText("Active");
});

test("creates a supplier, opens it and edits it", async ({ page }) => {
  const code = testCode();
  await openSuppliers(page);

  const dialog = await fillNewSupplier(page, code, "ZZ Playwright Board Mill");
  await press(dialog, "Create supplier");

  // Creating a supplier opens its page.
  await expect(page).toHaveURL(new RegExp(`/suppliers/${code}$`));
  await expect(page.getByRole("heading", { name: "ZZ Playwright Board Mill" })).toBeVisible();
  await expect(page.getByText("orders@zz-test.example").first()).toBeVisible();
  await expect(page.getByRole("tab", { name: /Purchase orders/ })).toBeVisible();
  await expect(page.getByText("No purchase orders")).toBeVisible();

  const sheet = await openDialog(page, "Edit", "Edit supplier", { exact: true });
  // The whole supplier is in view on an office screen, first field to last, without scrolling.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(sheet.getByLabel("Name", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByLabel("Notes", { exact: true })).toBeInViewport({ ratio: 1 });
  if (size) await page.setViewportSize(size);
  await fillIn(
    sheet,
    { Name: "ZZ Playwright Board Mill Ltd", Notes: "Delivers Tuesdays" },
    { exact: true },
  );
  await closeWith(sheet, "Save changes");
  await expect(page.getByRole("heading", { name: "ZZ Playwright Board Mill Ltd" })).toBeVisible();
  await page.getByRole("tab", { name: "Notes, 1" }).click();
  await expect(page.getByText("Delivers Tuesdays")).toBeVisible();

  // Back on the list, search finds it.
  await openSuppliers(page);
  await page.getByPlaceholder("Search suppliers…").fill(code);
  await says(rowWith(page, code), "ZZ Playwright Board Mill Ltd");
});

test("rejects a supplier code that is taken", async ({ page, rpc }) => {
  const code = testCode();
  await rpc.createSupplier({ code, name: "ZZ First Supplier" });
  await openSuppliers(page);

  const dialog = await fillNewSupplier(page, code, "ZZ Second Supplier");
  await press(dialog, "Create supplier");
  await says(dialog.getByRole("alert"), `A supplier with code ${code} already exists`);
  await expect(dialog).toBeVisible();
});

test("maintains a supplier's contacts, addresses, buyer and terms on screen", async ({
  page,
  rpc,
}) => {
  const code = testCode();
  const buyer = testCode("", 6);
  await addCode(rpc, "buyer", buyer, "ZZ Test buyer");
  await rpc.createSupplier({ code, name: "ZZ Details Test Co" });
  const other = testCode();
  await rpc.createSupplier({ code: other, name: "ZZ Other Buyer Co" });
  for (const supplierCode of [code, other]) {
    await rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [{ description: `ZZ tape for ${supplierCode}`, quantity: 2, price: 3 }],
    });
  }

  // Room for every column: a narrower screen leaves out the contact's code or fax.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/suppliers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Details Test Co" })).toBeVisible();

  // Contacts: the first one added starts as the main contact.
  await page.getByRole("tab", { name: /Contacts/ }).click();
  let dialog = await openDialog(page, "Add contact", "Add contact");
  await fillIn(dialog, {
    "First name": "Robin",
    "Last name": "Example",
    Fax: "555-0142",
    "Contact code": "ZZRE1",
  });
  await expect(dialog.getByLabel("Main contact")).toBeChecked();
  await closeWith(dialog, "Add contact");
  const contactRow = (name: string) => rowWith(page.getByRole("table", { name: "Contacts" }), name);
  const robin = contactRow("Robin Example");
  await says(robin, "Main", "555-0142", "ZZRE1");

  // A second contact marked main takes the mark.
  dialog = await openDialog(page, "Add contact", "Add contact");
  await fillIn(dialog, { "First name": "Sam", "Last name": "Sample" });
  await dialog.getByLabel("Main contact").check();
  await closeWith(dialog, "Add contact");
  const sam = contactRow("Sam Sample");
  await expect(sam).toContainText("Main");
  await expect(robin).not.toContainText("Main");

  // Edit, then delete.
  await pickAction(page, "Actions for Robin Example", "Edit");
  dialog = page.getByRole("dialog", { name: "Edit contact" });
  await dialog.getByLabel("Job title").fill("Order desk");
  await dialog.getByLabel("Remittances").check();
  await closeWith(dialog, "Save");
  await says(robin, "Order desk", "Remittances");
  await pickAction(page, "Actions for Robin Example", "Delete");
  await press(page.getByRole("dialog"), "Delete");
  await expect(robin).toHaveCount(0);

  // Addresses: add, edit, delete.
  await page.getByRole("tab", { name: /Addresses/ }).click();
  dialog = await openDialog(page, "Add address", "Add address");
  await fillIn(dialog, { Name: "ZZ Collection yard", Address: "1 Test Lane" }, { exact: true });
  // A US state sets the country, which then shows under the address.
  await fillIn(dialog, { City: "ZZ Harbour", Province: "wa" }, { exact: true });
  await expect(dialog.getByLabel("Country", { exact: true })).toHaveValue("US");
  await closeWith(dialog, "Add address");
  await expect(page.getByText("ZZ Collection yard")).toBeVisible();
  await expect(page.locator("address").filter({ hasText: "ZZ Harbour WA" })).toContainText("US");
  await pickAction(page, "Actions for address 1 · ZZ Collection yard", "Edit");
  dialog = page.getByRole("dialog", { name: "Edit address" });
  await dialog.getByLabel("Name", { exact: true }).fill("ZZ Back gate");
  await closeWith(dialog, "Save");
  await expect(page.getByText("ZZ Back gate")).toBeVisible();
  await pickAction(page, "Actions for address 1 · ZZ Back gate", "Delete");
  await press(page.getByRole("dialog"), "Delete");
  await expect(page.getByText("No order or collection addresses")).toBeVisible();

  // Buyer, home/import and default nominal on the edit sheet.
  const sheet = await openDialog(page, "Edit", "Edit supplier", { exact: true });
  await sheet.getByLabel("Buyer").click();
  await page.getByRole("option", { name: new RegExp(`^${buyer}`) }).click();
  await sheet.getByLabel("Home or import").click();
  await page.getByRole("option", { name: "Import" }).click();
  await sheet.getByLabel("Default nominal code").fill("5000-ZZ");
  // Fax and country: in Canada and the US the country follows the state and must agree.
  await fillIn(sheet, { Fax: "555-0143", City: "ZZ Mill Town", Province: "OR" }, { exact: true });
  await expect(sheet.getByLabel("Country", { exact: true })).toHaveValue("US");
  await sheet.getByLabel("Country", { exact: true }).fill("CA");
  const mismatch = sheet.getByText("OR is a US state: the country is US");
  await expect(mismatch).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save changes" })).toBeDisabled();
  // Abroad, a region is kept as typed: MI is Milan's province as well as Michigan.
  await sheet.getByLabel("Country", { exact: true }).fill("IT");
  await expect(mismatch).toBeHidden();
  await sheet.getByLabel("Province", { exact: true }).fill("MI");
  await expect(sheet.getByLabel("Country", { exact: true })).toHaveValue("IT");
  await closeWith(sheet, "Save changes");
  const details = page.locator("dl").first();
  await expect(details).toContainText("555-0143");
  await expect(page.locator("address").filter({ hasText: "ZZ Mill Town MI" })).toContainText("IT");
  await says(details, buyer, "Import", "5000-ZZ", "Sam Sample");

  // The PO order book filters by the supplier's buyer.
  // Wide enough for the description, which a narrower screen may leave out to fit.
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(`/po-lines?buyer=${buyer}`);
  await expect(page.getByText(`ZZ tape for ${code}`)).toBeVisible();
  await expect(page.getByText(`ZZ tape for ${other}`)).toBeHidden();
});

test("says a phone number is incomplete instead of offering to call it", async ({ page, rpc }) => {
  const code = testCode();
  // As the old system kept it: 12 characters of "(604) 555-0142".
  await rpc.createSupplier({ code, name: `ZZ Mill ${code}`, phone: "(604) 555-01" });
  await page.goto(`/suppliers/${code}`);
  await expect(page.getByText("(604) 555-01… incomplete")).toBeVisible();
  await expect(page.getByRole("link", { name: "(604) 555-01" })).toHaveCount(0);
});

test("explains an unknown supplier code", async ({ page }) => {
  await page.goto("/suppliers/ZZNOSUCH1");
  await expect(page.getByText("Supplier ZZNOSUCH1 doesn't exist")).toBeVisible();
});
