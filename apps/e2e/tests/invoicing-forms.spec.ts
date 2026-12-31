import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { chooseInvoiceCustomer } from "./invoice-helpers.ts";
import { downloadPdf, textBeyond } from "./pdf-text.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

/** Small things that go wrong on the invoicing screens. Every record is a made-up ZZ one. */

async function newCustomer(
  request: APIRequestContext,
  { ratePct = 0, currencyCode = "CAD" }: { ratePct?: number; currencyCode?: string } = {},
) {
  const code = testCode();
  const tax = await newTaxCode(request, ratePct);
  const name = `ZZ Forms ${code}`;
  await rpc(request, "createCustomer", { code, name, taxCode: tax.code, currencyCode });
  return { code, name };
}

const newInvoice = (request: APIRequestContext, customerCode: string) =>
  rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode,
    lines: [{ description: "ZZ boxes", quantity: 10, price: 2 }],
  });

async function newManualInvoice(page: Page, code: string) {
  await page.goto("/invoices");
  await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  return dialog;
}

test("a print range reads a number with a comma, and says when it can't read one", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const first = await newInvoice(request, code);
  const second = await newInvoice(request, code);
  await newInvoice(request, code);

  // The customer's three invoices; the range takes the first two.
  await page.goto(`/invoices/print?customer=${code}`);
  await expect(page.getByRole("heading", { name: "3 documents to print" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByLabel("From invoice no.").fill(String(first.invoiceNo));
  await page.getByLabel("To invoice no.").fill(`${second.invoiceNo}l`);
  await page.getByRole("button", { name: "Show invoices" }).click();
  await expect(page.getByRole("alert")).toContainText(
    `"${second.invoiceNo}l" isn't an invoice number.`,
  );
  await page.getByLabel("To invoice no.").fill(second.invoiceNo.toLocaleString("en-CA"));
  await page.getByRole("button", { name: "Show invoices" }).click();
  await expect(page.getByRole("heading", { name: "2 documents to print" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`toNo=${second.invoiceNo}`));
});

test("a print range keeps what is typed while its invoices are still loading", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  await newInvoice(request, code);
  // Holds the list of matching invoices until something has been typed.
  let release = () => {};
  const typed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (route.request().postData()?.includes('"listInvoices"')) await typed;
    await route.continue();
  });
  await page.goto(`/invoices/print?customer=${code}`);
  const to = page.getByLabel("To invoice no.");
  await to.fill("12x");
  await expect(page.getByRole("heading", { name: "Print invoices" })).toBeVisible();
  release();
  await expect(page.getByRole("heading", { name: "1 document to print" })).toBeVisible();
  await expect(to).toHaveValue("12x");
});

test("a manual invoice shows the total it will be saved with", async ({ page, request }) => {
  const { code } = await newCustomer(request, { ratePct: 12 });
  const dialog = await newManualInvoice(page, code);
  // Prices are entered to 3 decimals: 100,000 at 0.123, plus 12%.
  await dialog.getByLabel("Description, line 1").fill("ZZ labels");
  await dialog.getByLabel("Quantity, line 1").fill("100000");
  await dialog.getByLabel("Price, line 1").fill("0.12345");
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("$13,776.00");
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const [invoice] = await rpc<ReadonlyArray<{ total: number }>>(request, "listInvoices", {
    customerCode: code,
  });
  expect(invoice?.total).toBe(13776);
});

test("a manual invoice reads $1,234.50, and refuses a fraction instead of running it together", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request, { ratePct: 0 });
  const dialog = await newManualInvoice(page, code);
  const quantity = dialog.getByLabel("Quantity, line 1");
  const total = dialog.getByTestId("manual-invoice-total");
  await dialog.getByLabel("Description, line 1").fill("ZZ design work");
  await dialog.getByLabel("Price, line 1").fill("$1,234.50");
  await quantity.pressSequentially("1 1/2");
  await quantity.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "type 1.5" })).toBeVisible();
  await expect(quantity).toHaveValue("1 1/2");
  await expect(quantity).toBeFocused();
  await quantity.fill("1.5");
  await expect(total).toContainText("$1,851.75");
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
});

test("a manual invoice for a US dollar order says US dollars, whatever the account is on now", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request, { currencyCode: "USD" });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ export carton",
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 100, priceEach: 5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 100,
    price: 5,
    dueOn: businessDaysFromToday(15),
  });
  await rpc(request, "updateCustomer", { code, currencyCode: "CAD" });

  const dialog = await newManualInvoice(page, code);
  const total = dialog.getByTestId("manual-invoice-total");
  await expect(total).toContainText("CAD");
  await dialog.getByRole("combobox", { name: "Our order no." }).click();
  await page.getByRole("option", { name: new RegExp(`^${order.orderNo}`) }).click();
  await expect(total).toContainText("$500.00");
  await expect(total).toContainText("USD");
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(page.getByText(/\$500\.00 USD \(\$[\d.]+ CAD\) for ZZ Forms/)).toBeVisible({
    timeout: 15_000,
  });
});

test("a long PO, haulier and description stay on the printed invoice", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const dialog = await newManualInvoice(page, code);
  // Typed: a PO stops at the 60 characters an order or an amended invoice takes.
  const po = dialog.getByLabel("Customer PO");
  await po.pressSequentially("ZZPO".repeat(16));
  await expect(po).toHaveValue("ZZPO".repeat(15));

  const long = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    customerPo: "ZZPO".repeat(15),
    haulier: "ZZHAULIER".repeat(20),
    narrative: "ZZNOTES".repeat(40),
    lines: [{ description: "ZZDESCRIPTION".repeat(15), quantity: 10, price: 2 }],
  });
  await page.goto(`/invoices/${long.invoiceNo}/print`);
  const pdf = await downloadPdf(page);
  // Every character prints, wrapped inside the page.
  const unspaced = pdf.text.replace(/\s/g, "");
  for (const text of [
    "ZZPO".repeat(15),
    "ZZHAULIER".repeat(20),
    "ZZNOTES".repeat(40),
    "ZZDESCRIPTION".repeat(15),
  ]) {
    expect(unspaced).toContain(text);
  }
  expect(await textBeyond(pdf.bytes)).toEqual([]);
});

test("a credit override asks before dropping a reason, and links to the invoice it let through", async ({
  page,
  request,
}) => {
  const { code, name } = await newCustomer(request);
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ stopped carton",
  });
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 100, priceEach: 5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const { line } = await rpc<{ line: { partId: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 100,
    price: 5,
    dueOn: businessDaysFromToday(15),
  });
  await rpc(request, "adjustStock", {
    partId: line.partId,
    quantityDelta: 50,
    reasonText: "ZZ e2e stock",
  });
  await rpc(request, "updateCustomer", { code, creditStatus: "on_stop" });

  await page.goto(`/finance/credit-overrides?customer=${code}`);
  await expect(page.getByText("No credit overrides.")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Add override" }).click();
  const dialog = page.getByRole("dialog", { name: "Add credit override" });
  await expect(dialog.getByRole("combobox", { name: "Customer" })).toContainText(name);
  await dialog.getByLabel("Lets through").click();
  await page.getByRole("option", { name: "One shipment" }).click();
  await dialog.getByLabel("Reason").fill("ZZ cheque received");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard changes?" });
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await dialog.getByRole("button", { name: "Add override" }).click();
  await expect(dialog).toBeHidden();

  // A manual invoice that ships the goods uses it up.
  const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    invoiceOnly: false,
    lines: [{ description: "", partId: line.partId, quantity: 10, price: 5, costPrice: 1 }],
  });
  await page.reload();
  await page.getByRole("link", { name: String(invoiceNo) }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoiceNo}$`));
});
