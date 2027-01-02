import { expect, type Rpc, test } from "./fixtures.ts";
import { issue, manualInvoice } from "./invoice-helpers.ts";
import { downloadPdf } from "./pdf-text.ts";
import { chooseCustomer } from "./pickers.ts";
import { taxedCustomer } from "./records.ts";
import { contains, press } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/** A customer with one manual invoice, issued and posted. */
async function customerWithInvoice(rpc: Rpc, description: string) {
  const { code } = await taxedCustomer(rpc, "ZZ Reprint");
  const { invoiceNo } = await manualInvoice(rpc, code, [{ description, quantity: 100, price: 2 }]);
  await issue(rpc, invoiceNo);
  await rpc.markInvoicesPosted({ invoiceNos: [invoiceNo], postingRef: "ZZ-E2E" });
  return { code, invoiceNo };
}

/**
 * OrderlineBOX's Reprint Invoices (SOPp043) reprints by invoice number range and/or customer:
 * the range form takes a customer, on its own or to narrow a number range.
 */
test("reprints one customer's invoices, on their own or inside a number range", async ({
  page,
  rpc,
}) => {
  const first = await customerWithInvoice(rpc, "ZZ first cartons");
  const second = await customerWithInvoice(rpc, "ZZ second cartons");
  const low = Math.min(first.invoiceNo, second.invoiceNo);
  const high = Math.max(first.invoiceNo, second.invoiceNo);

  // A customer on its own: every invoice of theirs, marked "Copy".
  await page.goto("/invoices/print");
  await chooseCustomer(page, first.code);
  await page.getByLabel('Reprint: mark every page "Copy"').check();
  await press(page, "Show invoices");
  await expect(page).toHaveURL(new RegExp(`customer=${first.code}`));
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible();
  const doc = (await downloadPdf(page)).text;
  contains(doc, "ZZ first cartons", `INVOICE (COPY)`, `Invoice ${first.invoiceNo} ·`);
  expect(doc).not.toContain("ZZ second cartons");

  // The number range holds both customers' invoices (and anyone else's in between); the
  // customer narrows it to their own.
  await page.goto(`/invoices/print?fromNo=${low}&toNo=${high}&customer=${second.code}`);
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible();
  const narrowed = (await downloadPdf(page)).text;
  expect(narrowed).toContain("ZZ second cartons");
  expect(narrowed).not.toContain("ZZ first cartons");
  // The form shows what was asked, to change and ask again.
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(second.code);
  await expect(page.getByLabel("From invoice no.")).toHaveValue(String(low));

  // A customer with nothing in the range prints nothing, and says whose.
  await page.goto(
    `/invoices/print?fromNo=${first.invoiceNo}&toNo=${first.invoiceNo}&customer=${second.code}`,
  );
  await expect(page.getByText(`No invoices for ${second.code} are in this range.`)).toBeVisible();
});
