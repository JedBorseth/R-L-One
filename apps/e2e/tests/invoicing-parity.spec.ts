import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { chooseInvoiceCustomer, pickInvoiceLineItem } from "./invoice-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * A ZZ customer with an approved spec quoting 500 at 2.25 each and one order, which makes
 * the customer's finished part. The spec has no costs, so the part has no cost price.
 */
async function customerWithPart(
  request: Parameters<typeof rpc>[0],
  blank = { blankWidth16ths: 293, blankLength16ths: 736 },
) {
  const code = testCode();
  // Zero-rated: an invoice cannot be issued without a tax code.
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Parity ${code}`, taxCode: tax.code });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ parity carton",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    ...blank,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, priceEach: 2.25 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  return { code, partNo: spec.specNo, partId: created.line.partId };
}

test("raises a manual invoice from a part at its item price, then reprints it as a copy", async ({
  page,
}) => {
  const { code, partNo } = await customerWithPart(page.request);

  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);

  // Pick the part, then the quantity: the price comes from the spec's 500 break.
  await pickInvoiceLineItem(page, dialog, partNo);
  await expect(dialog.getByLabel("Description, line 1")).toHaveValue("ZZ parity carton");
  await dialog.getByLabel("Quantity, line 1").fill("500");
  await dialog.getByLabel("Quantity, line 1").blur();
  await expect(dialog.getByLabel("Price, line 1")).toHaveValue("2.25");
  await expect(dialog.getByTestId("price-source-0")).toHaveText("Item price");
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("1,125.00");

  // The part has no cost price, so one is asked for before the invoice is raised.
  await expect(dialog.getByText("Enter a cost")).toBeVisible();
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText("no cost price");
  await dialog.getByLabel("Cost, line 1").fill("1.1");
  await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Freight");
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const sheet = page.getByRole("dialog");
  const heading = sheet.getByRole("heading", { name: /^Manual invoice \d+/ });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText(partNo).first()).toBeVisible();
  await expect(sheet.getByText("ZZ Freight")).toBeVisible();
  const invoiceNo = Number(/(\d+)/.exec((await heading.textContent()) ?? "")?.[1]);
  await rpc(page.request, "issueInvoices", { invoiceNos: [invoiceNo] });

  // Reprint by invoice number range, marked "Copy".
  await page.goto("/invoices/print");
  await page.getByLabel("From invoice no.").fill(String(invoiceNo));
  await page.getByLabel("To invoice no.").fill(String(invoiceNo));
  await page.getByLabel('Reprint: mark every page "Copy"').check();
  await page.getByRole("button", { name: "Show invoices" }).click();
  await expect(page).toHaveURL(new RegExp(`fromNo=${invoiceNo}.*copy=true`));
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible({
    timeout: 20_000,
  });
  const copy = (await downloadPdf(page)).text;
  expect(copy).toContain("INVOICE (COPY)");
  expect(copy).toContain("1,125.00");
  expect(copy).toContain("ZZ Freight");

  // Without the mark it prints as the original.
  await page.getByLabel("Mark as copy").uncheck();
  await expect(page).not.toHaveURL(/copy=true/);
  const original = (await downloadPdf(page)).text;
  expect(original).not.toContain("COPY");
  expect(original).toContain("ZZ Freight");
});

test("a price per 1,000 ft² is billed by the item's size, not as pieces", async ({ page }) => {
  // A 48" x 96" blank: 32 ft² each.
  const { code, partNo } = await customerWithPart(page.request, {
    blankWidth16ths: 768,
    blankLength16ths: 1536,
  });
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  const per = dialog.getByRole("combobox", { name: "Price per, line 1" });

  // A line without an item has no size: only the units that count pieces are offered.
  await per.click();
  await expect(page.getByRole("option", { name: "Per thousand" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Per 1000 ft²" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await pickInvoiceLineItem(page, dialog, partNo);
  await expect(dialog.getByLabel("Description, line 1")).toHaveValue("ZZ parity carton");
  await dialog.getByLabel("Quantity, line 1").fill("1000");
  await dialog.getByLabel("Price, line 1").fill("50");
  await dialog.getByLabel("Cost, line 1").fill("1.1");
  await per.click();
  // The item has no quantity per pallet, so it can't be priced by one.
  await expect(page.getByRole("option", { name: "Pallet" })).toHaveCount(0);
  await page.getByRole("option", { name: "Per 1000 ft²" }).click();
  await expect(dialog.getByTestId("saved-price-0")).toHaveText("$1,600.00 per 1,000");
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("$1,600.00");
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const [invoice] = await rpc<ReadonlyArray<{ total: number }>>(page.request, "listInvoices", {
    customerCode: code,
  });
  expect(invoice?.total).toBe(1600);
});

test("a manual invoice that is not invoice-only issues the part's stock from its pallets", async ({
  page,
}) => {
  const { code, partNo, partId } = await customerWithPart(page.request);
  const pallet = await rpc<{ id: number }>(page.request, "adjustStock", {
    partId,
    quantityDelta: 500,
    reasonText: "ZZ e2e stock",
  });

  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  await pickInvoiceLineItem(page, dialog, partNo);
  await dialog.getByLabel("Quantity, line 1").fill("500");
  await dialog.getByLabel("Quantity, line 1").blur();
  await expect(dialog.getByLabel("Price, line 1")).toHaveValue("2.25");
  await dialog.getByLabel("Cost, line 1").fill("1.1");

  // Unticked 'Invoice only': the 500 come off the part's free pallet.
  await expect(dialog.getByLabel("Invoice only")).toBeChecked();
  await dialog.getByLabel("Invoice only").uncheck();
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const sheet = page.getByRole("dialog");
  const heading = sheet.getByRole("heading", { name: /^Manual invoice \d+/ });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText(`Pallet ${pallet.id} (500)`)).toBeVisible();
  const invoiceNo = Number(/(\d+)/.exec((await heading.textContent()) ?? "")?.[1]);

  await page.goto(`/invoices/${invoiceNo}`);
  await expect(page.getByText("No: stock issued from pallets")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(`(Pallet ${pallet.id} (500))`)).toBeVisible();
});
