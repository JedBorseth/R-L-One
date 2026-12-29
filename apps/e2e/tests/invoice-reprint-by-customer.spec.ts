import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * A made-up ZZ customer with one manual invoice, issued and posted; returns its code and
 * invoice number.
 */
async function customerWithInvoice(request: Parameters<typeof rpc>[0], description: string) {
  const code = testCode();
  // Zero-rated: an invoice cannot be issued without a tax code.
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Reprint ${code}`, taxCode: tax.code });
  const invoice = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    customerPo: `ZZPO-${code}`,
    lines: [{ description, quantity: 100, price: 2 }],
  });
  await rpc(request, "issueInvoices", { invoiceNos: [invoice.invoiceNo] });
  await rpc(request, "markInvoicesPosted", {
    invoiceNos: [invoice.invoiceNo],
    postingRef: "ZZ-E2E",
  });
  return { code, invoiceNo: invoice.invoiceNo };
}

/**
 * OrderlineBOX's Reprint Invoices (SOPp043) reprints by invoice number range and/or customer:
 * the range form takes a customer, on its own or to narrow a number range.
 */
test("reprints one customer's invoices, on their own or inside a number range", async ({
  page,
  request,
}) => {
  const first = await customerWithInvoice(request, "ZZ first cartons");
  const second = await customerWithInvoice(request, "ZZ second cartons");
  const low = Math.min(first.invoiceNo, second.invoiceNo);
  const high = Math.max(first.invoiceNo, second.invoiceNo);

  // A customer on its own: every invoice of theirs, marked "Copy".
  await page.goto("/invoices/print");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(first.code);
  await page.getByRole("option", { name: new RegExp(first.code) }).click();
  await page.getByLabel('Reprint: mark every page "Copy"').check();
  await page.getByRole("button", { name: "Show invoices" }).click();
  await expect(page).toHaveURL(new RegExp(`customer=${first.code}`));
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible({
    timeout: 30_000,
  });
  const doc = page.getByRole("article", { name: `Invoice ${first.invoiceNo}` });
  await expect(doc).toContainText("ZZ first cartons");
  await expect(doc.getByTestId("copy-mark")).toHaveText("Copy");
  await expect(page.getByRole("article", { name: `Invoice ${second.invoiceNo}` })).toHaveCount(0);

  // The number range holds both customers' invoices (and anyone else's in between); the
  // customer narrows it to their own.
  await page.goto(`/invoices/print?fromNo=${low}&toNo=${high}&customer=${second.code}`);
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("article", { name: `Invoice ${second.invoiceNo}` })).toContainText(
    "ZZ second cartons",
  );
  await expect(page.getByRole("article", { name: `Invoice ${first.invoiceNo}` })).toHaveCount(0);
  // The form shows what was asked, to change and ask again.
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(second.code);
  await expect(page.getByLabel("From invoice no.")).toHaveValue(String(low));

  // A customer with nothing in the range prints nothing, and says whose.
  await page.goto(
    `/invoices/print?fromNo=${first.invoiceNo}&toNo=${first.invoiceNo}&customer=${second.code}`,
  );
  await expect(page.getByText(`No invoices for ${second.code} are in this range.`)).toBeVisible({
    timeout: 30_000,
  });
});
