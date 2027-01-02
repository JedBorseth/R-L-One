import { expect, test } from "./fixtures.ts";
import { manualInvoice } from "./invoice-helpers.ts";
import { holdCalls } from "./lost-answer.ts";
import { invoiceFor } from "./office-helpers.ts";
import { downloadPdf, textBeyond } from "./pdf-text.ts";
import { addStock, approvedItem, closeWith, orderItem, taxedCustomer } from "./records.ts";
import { choose, contains, fillIn, isRefused, openDialog, press, says } from "./screen.ts";

test.describe.configure({ timeout: 90_000 });

/** Small things that go wrong on the invoicing screens. Every record is a made-up ZZ one. */

test("a print range reads a number with a comma, and says when it can't read one", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms");
  const first = await manualInvoice(rpc, code);
  const second = await manualInvoice(rpc, code);
  await manualInvoice(rpc, code);

  // The customer's three invoices; the range takes the first two.
  await page.goto(`/invoices/print?customer=${code}`);
  await expect(page.getByRole("heading", { name: "3 documents to print" })).toBeVisible();
  await fillIn(page, {
    "From invoice no.": String(first.invoiceNo),
    "To invoice no.": `${second.invoiceNo}l`,
  });
  await isRefused(page, "Show invoices", `"${second.invoiceNo}l" isn't an invoice number.`);
  await page.getByLabel("To invoice no.").fill(second.invoiceNo.toLocaleString("en-CA"));
  await press(page, "Show invoices");
  await expect(page.getByRole("heading", { name: "2 documents to print" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`toNo=${second.invoiceNo}`));
});

test("a print range keeps what is typed while its invoices are still loading", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms");
  await manualInvoice(rpc, code);
  // The list of matching invoices waits until something has been typed.
  const held = await holdCalls(page, "listInvoices");
  await page.goto(`/invoices/print?customer=${code}`);
  const to = page.getByLabel("To invoice no.");
  await to.fill("12x");
  await expect(page.getByRole("heading", { name: "Print invoices" })).toBeVisible();
  held.release();
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible();
  await expect(to).toHaveValue("12x");
});

test("a manual invoice shows the total it will be saved with", async ({ page, rpc }) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms", { ratePct: 12 });
  const dialog = await invoiceFor(page, code);
  // Prices are entered to 3 decimals: 100,000 at 0.123, plus 12%.
  await fillIn(dialog, {
    "Description, line 1": "ZZ labels",
    "Quantity, line 1": "100000",
    "Price, line 1": "0.12345",
  });
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("$13,776.00");
  await closeWith(dialog, "Create invoice");
  const [invoice] = await rpc.listInvoices({ customerCode: code });
  expect(invoice?.total).toBe(13776);
});

test("a manual invoice reads $1,234.50, and refuses a fraction instead of running it together", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms");
  const dialog = await invoiceFor(page, code);
  const quantity = dialog.getByLabel("Quantity, line 1");
  const total = dialog.getByTestId("manual-invoice-total");
  await fillIn(dialog, { "Description, line 1": "ZZ design work", "Price, line 1": "$1,234.50" });
  await quantity.pressSequentially("1 1/2");
  await quantity.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "type 1.5" })).toBeVisible();
  await expect(quantity).toHaveValue("1 1/2");
  await expect(quantity).toBeFocused();
  await quantity.fill("1.5");
  await expect(total).toContainText("$1,851.75");
  await closeWith(dialog, "Create invoice");
});

test("a manual invoice for a US dollar order says US dollars, whatever the account is on now", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms", { currencyCode: "USD" });
  const specNo = await approvedItem(rpc, code, "ZZ export carton");
  const { orderNo } = await orderItem(rpc, specNo, 100, { price: 5 });
  await rpc.updateCustomer({ code, currencyCode: "CAD" });

  const dialog = await invoiceFor(page, code);
  const total = dialog.getByTestId("manual-invoice-total");
  await expect(total).toContainText("CAD");
  await choose(dialog, "Our order no.", new RegExp(`^${orderNo}`));
  await says(total, "$500.00", "USD");
  await press(dialog, "Create invoice");
  await expect(page.getByText(/\$500\.00 USD \(\$[\d.]+ CAD\) for ZZ Forms/)).toBeVisible();
});

test("a long PO, haulier and description stay on the printed invoice", async ({ page, rpc }) => {
  const { code } = await taxedCustomer(rpc, "ZZ Forms");
  const dialog = await invoiceFor(page, code);
  // Typed: a PO stops at the 60 characters an order or an amended invoice takes.
  const po = dialog.getByLabel("Customer PO");
  await po.pressSequentially("ZZPO".repeat(16));
  await expect(po).toHaveValue("ZZPO".repeat(15));

  const long = {
    customerPo: "ZZPO".repeat(15),
    haulier: "ZZHAULIER".repeat(20),
    narrative: "ZZNOTES".repeat(40),
  };
  const description = "ZZDESCRIPTION".repeat(15);
  const { invoiceNo } = await manualInvoice(
    rpc,
    code,
    [{ description, quantity: 10, price: 2 }],
    long,
  );
  await page.goto(`/invoices/${invoiceNo}/print`);
  const pdf = await downloadPdf(page);
  // Every character prints, wrapped inside the page.
  const unspaced = pdf.text.replace(/\s/g, "");
  contains(unspaced, ...Object.values(long), description);
  expect(await textBeyond(pdf.bytes)).toEqual([]);
});

test("a credit override asks before dropping a reason, and links to the invoice it let through", async ({
  page,
  rpc,
}) => {
  const { code, name } = await taxedCustomer(rpc, "ZZ Forms");
  const specNo = await approvedItem(rpc, code, "ZZ stopped carton");
  const { line } = await orderItem(rpc, specNo, 100, { price: 5 });
  await addStock(rpc, line.partId!, 50);
  await rpc.updateCustomer({ code, creditStatus: "on_stop" });

  await page.goto(`/finance/credit-overrides?customer=${code}`);
  await expect(page.getByText("No credit overrides.")).toBeVisible();
  const dialog = await openDialog(page, "Add override", "Add credit override");
  await expect(dialog.getByRole("combobox", { name: "Customer" })).toContainText(name);
  await choose(dialog, "Lets through", "One shipment");
  await dialog.getByLabel("Reason").fill("ZZ cheque received");
  await page.keyboard.press("Escape");
  await press(page.getByRole("alertdialog", { name: "Discard changes?" }), "Keep editing");
  await closeWith(dialog, "Add override");

  // A manual invoice that ships the goods uses it up.
  const { invoiceNo } = await manualInvoice(
    rpc,
    code,
    [{ description: "", partId: line.partId, quantity: 10, price: 5, costPrice: 1 }],
    { invoiceOnly: false },
  );
  await page.reload();
  await page.getByRole("link", { name: String(invoiceNo) }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoiceNo}$`));
});
