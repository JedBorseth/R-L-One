import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { issue, pickInvoiceLineItem } from "./invoice-helpers.ts";
import { invoiceFor } from "./office-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { addStock, approvedItem, closeWith, orderItem, taxedCustomer } from "./records.ts";
import { contains, fillIn, isRefused, press, shows } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * A ZZ customer with an approved spec quoting 500 at 2.25 each and one order, which makes
 * the customer's finished part. The spec has no costs, so the part has no cost price.
 */
async function customerWithPart(rpc: Rpc, blank = { blankWidth16ths: 293, blankLength16ths: 736 }) {
  // Zero-rated: an invoice cannot be issued without a tax code.
  const { code } = await taxedCustomer(rpc, "ZZ Parity", { ratePct: 0 });
  const partNo = await approvedItem(rpc, code, "ZZ parity carton", {
    breaks: [{ quantity: 500, priceEach: 2.25 }],
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    ...blank,
  });
  const { line } = await orderItem(rpc, partNo, 1000, { price: 2.5, dueIn: 10 });
  return { code, partNo, partId: line.partId };
}

/** The invoice just made, open over the list, and its number. */
async function invoiceMade(page: Page) {
  const sheet = page.getByRole("dialog");
  const heading = sheet.getByRole("heading", { name: /^Manual invoice \d+/ });
  await expect(heading).toBeVisible();
  const invoiceNo = Number(/(\d+)/.exec((await heading.textContent()) ?? "")?.[1]);
  return { sheet, invoiceNo };
}

test("raises a manual invoice from a part at its item price, then reprints it as a copy", async ({
  page,
  rpc,
}) => {
  const { code, partNo } = await customerWithPart(rpc);
  const dialog = await invoiceFor(page, code);

  // Pick the part, then the quantity: the price comes from the spec's 500 break.
  await pickInvoiceLineItem(page, dialog, partNo);
  await expect(dialog.getByLabel("Description, line 1")).toHaveValue("ZZ parity carton");
  const quantity = dialog.getByLabel("Quantity, line 1");
  await quantity.fill("500");
  await quantity.blur();
  await expect(dialog.getByLabel("Price, line 1")).toHaveValue("2.25");
  await expect(dialog.getByTestId("price-source-0")).toHaveText("Item price");
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("1,125.00");

  // The part has no cost price, so one is asked for before the invoice is raised.
  await expect(dialog.getByText("Enter a cost")).toBeVisible();
  await isRefused(dialog, "Create invoice", "no cost price");
  await dialog.getByLabel("Cost, line 1").fill("1.1");
  await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Freight");
  await closeWith(dialog, "Create invoice");

  const { sheet, invoiceNo } = await invoiceMade(page);
  await expect(sheet.getByText(partNo).first()).toBeVisible();
  await expect(sheet.getByText("ZZ Freight")).toBeVisible();
  await issue(rpc, invoiceNo);

  // Reprint by invoice number range, marked "Copy".
  await page.goto("/invoices/print");
  await fillIn(page, {
    "From invoice no.": String(invoiceNo),
    "To invoice no.": String(invoiceNo),
  });
  await page.getByLabel('Reprint: mark every page "Copy"').check();
  await press(page, "Show invoices");
  await expect(page).toHaveURL(new RegExp(`fromNo=${invoiceNo}.*copy=true`));
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible();
  const copy = (await downloadPdf(page)).text;
  contains(copy, "INVOICE (COPY)", "1,125.00", "ZZ Freight");

  // Without the mark it prints as the original.
  await page.getByLabel("Mark as copy").uncheck();
  await expect(page).not.toHaveURL(/copy=true/);
  const original = (await downloadPdf(page)).text;
  expect(original).not.toContain("COPY");
  expect(original).toContain("ZZ Freight");
});

test("a price per 1,000 ft² is billed by the item's size, not as pieces", async ({ page, rpc }) => {
  // A 48" x 96" blank: 32 ft² each.
  const { code, partNo } = await customerWithPart(rpc, {
    blankWidth16ths: 768,
    blankLength16ths: 1536,
  });
  const dialog = await invoiceFor(page, code);
  const per = dialog.getByRole("combobox", { name: "Price per, line 1" });

  // A line without an item has no size: only the units that count pieces are offered.
  await per.click();
  await expect(page.getByRole("option", { name: "Per 1,000" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Per MSF" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await pickInvoiceLineItem(page, dialog, partNo);
  await expect(dialog.getByLabel("Description, line 1")).toHaveValue("ZZ parity carton");
  await fillIn(dialog, {
    "Quantity, line 1": "1000",
    "Price, line 1": "50",
    "Cost, line 1": "1.1",
  });
  await per.click();
  // The item has no quantity per pallet, so it can't be priced by one.
  await expect(page.getByRole("option", { name: "Per pallet" })).toHaveCount(0);
  await page.getByRole("option", { name: "Per MSF" }).click();
  await expect(dialog.getByTestId("saved-price-0")).toHaveText("$1,600.00 per 1,000");
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("$1,600.00");
  await closeWith(dialog, "Create invoice");
  const [invoice] = await rpc.listInvoices({ customerCode: code });
  expect(invoice?.total).toBe(1600);
});

test("a manual invoice that is not invoice-only issues the part's stock from its pallets", async ({
  page,
  rpc,
}) => {
  const { code, partNo, partId } = await customerWithPart(rpc);
  const pallet = await addStock(rpc, partId, 500);

  const dialog = await invoiceFor(page, code);
  await pickInvoiceLineItem(page, dialog, partNo);
  const quantity = dialog.getByLabel("Quantity, line 1");
  await quantity.fill("500");
  await quantity.blur();
  await expect(dialog.getByLabel("Price, line 1")).toHaveValue("2.25");
  await dialog.getByLabel("Cost, line 1").fill("1.1");

  // Unticked 'Invoice only': the 500 come off the part's free pallet.
  await expect(dialog.getByLabel("Invoice only")).toBeChecked();
  await dialog.getByLabel("Invoice only").uncheck();
  await closeWith(dialog, "Create invoice");

  const { sheet, invoiceNo } = await invoiceMade(page);
  await expect(sheet.getByText(`Pallet ${pallet.id} (500)`)).toBeVisible();

  await page.goto(`/invoices/${invoiceNo}`);
  await shows(page, "No: stock issued from pallets", `(Pallet ${pallet.id} (500))`);
});
