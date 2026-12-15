import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * A ZZ customer with an approved spec quoting 500 at 2.25 each and one order, which makes
 * the customer's finished part. The spec has no costs, so the part has no cost price.
 */
async function customerWithPart(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  // Zero-rated: an invoice cannot be issued without a tax code.
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Parity ${code}`, taxCode: tax.code });
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ parity carton",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    blankWidth16ths: 293,
    blankLength16ths: 736,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, priceEach: 2.25 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  return { code, partNo: `${spec.specNo}.001` };
}

test("raises a manual invoice from a part at its spec price, then reprints it as a copy", async ({
  page,
}) => {
  const { code, partNo } = await customerWithPart(page.request);

  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await dialog.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option", { name: new RegExp(code) }).click();

  // Pick the part, then the quantity: the price comes from the spec's 500 break.
  await dialog.getByRole("combobox", { name: "Part, line 1" }).click();
  await page.getByPlaceholder("Search part no. or description…").fill(partNo);
  await page.getByRole("option", { name: new RegExp(partNo.replace(".", "\\.")) }).click();
  await expect(dialog.getByLabel("Description, line 1")).toHaveValue("ZZ parity carton");
  await dialog.getByLabel("Quantity, line 1").fill("500");
  await dialog.getByLabel("Quantity, line 1").blur();
  await expect(dialog.getByLabel("Price, line 1")).toHaveValue("2.25");
  await expect(dialog.getByTestId("price-source-0")).toHaveText("Spec price");
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("1,125.00");

  // The part has no cost price, so one is asked for before the invoice is raised.
  await expect(dialog.getByText("Enter a cost")).toBeVisible();
  await dialog.getByRole("button", { name: "Raise invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText("no cost price");
  await dialog.getByLabel("Cost, line 1").fill("1.1");
  await dialog.getByLabel("Haulier").fill("ZZ Freight");
  await dialog.getByRole("button", { name: "Raise invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const sheet = page.getByRole("dialog");
  const heading = sheet.getByRole("heading", { name: /^Manual invoice \d+/ });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText(partNo).first()).toBeVisible();
  await expect(sheet.getByText("ZZ Freight")).toBeVisible();
  const invoiceNo = Number(/(\d+)/.exec((await heading.textContent()) ?? "")?.[1]);
  expect(invoiceNo).toBeGreaterThanOrEqual(700000);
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
  const doc = page.getByRole("article", { name: `Invoice ${invoiceNo}` });
  await expect(doc.getByTestId("copy-mark")).toHaveText("Copy");
  await expect(doc).toContainText("1,125.00");
  await expect(doc).toContainText("ZZ Freight");

  // Without the mark it prints as the original.
  await page.getByLabel("Mark as copy").uncheck();
  await expect(doc.getByTestId("copy-mark")).toHaveCount(0);
});
