import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { chooseInvoiceCustomer } from "./invoice-helpers.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.setTimeout(90_000);

/** A ZZ customer with an open order for 1,000 at 2.00 at 0% tax. */
async function newOrder(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  const { code: taxCode } = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Deposit ${code}`,
    addressLines: ["9 ZZ Box Lane"],
    postcode: "V0V 0V0",
    taxCode,
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ shipper",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 2,
    dueOn: businessDaysFromToday(15),
    customerPo: `ZZPO-${code}`,
  });
  return { code, orderNo: created.order.orderNo };
}

test("a deposit is raised on an order, sent, and credited when the order is cancelled", async ({
  page,
  request,
}) => {
  const { orderNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "New deposit" }).click();
  const dialog = page.getByRole("dialog", { name: `New deposit on order ${orderNo}` });
  await dialog.getByLabel("Percentage of the order").fill("30");
  await expect(dialog.getByTestId("deposit-amount")).toContainText("$600.00 of $2,000.00");
  await dialog.getByRole("button", { name: "Raise deposit invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId("deposit-left")).toContainText("600.00");

  const { deposits } = await rpc<{ deposits: ReadonlyArray<{ invoiceNo: number }> }>(
    request,
    "orderDeposits",
    { salesOrderNo: orderNo },
  );
  const { invoiceNo } = deposits[0]!;
  await rpc(request, "issueInvoices", { invoiceNos: [invoiceNo] });

  // Sent to the customer, which RL One only records.
  await page.goto(`/invoices/${invoiceNo}`);
  await page.getByRole("button", { name: "Mark sent" }).click();
  const sent = page.getByRole("dialog", { name: `Mark manual invoice ${invoiceNo} sent?` });
  await sent.getByLabel("Sent to").fill("ap@example.com");
  await sent.getByRole("button", { name: "Mark sent" }).click();
  await expect(sent).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("main")).toContainText("Email to ap@example.com");

  // Nothing will ship, so the customer is owed it back.
  await rpc(request, "cancelSalesOrder", { orderNo });
  await page.goto("/invoices");
  const row = page
    .getByTestId("billed-not-shipped")
    .getByRole("listitem")
    .filter({ hasText: `Invoice ${invoiceNo}` });
  await expect(row).toContainText("600.00", { timeout: 20_000 });
  await row.getByRole("button", { name: "Credit the difference" }).click();
  const credit = page.getByRole("dialog", { name: "Raise credit note" });
  await expect(credit.getByTestId("credit-total")).toContainText("600.00");
  await credit.getByRole("button", { name: "Raise credit note" }).click();
  await expect(page).toHaveURL(/\/invoices\/9\d{5}$/, { timeout: 15_000 });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByTestId("order-deposits")).toContainText("600.00 credited");
  await expect(page.getByTestId("billed-not-shipped")).toHaveCount(0);
});

test("a new invoice shows the deposit it takes off, and says while that is still to issue", async ({
  page,
  request,
}) => {
  const { code, orderNo } = await newOrder(request);
  const deposit = await rpc<{ invoiceNo: number }>(request, "createDeposit", {
    salesOrderNo: orderNo,
    of: { percent: 25 },
  });

  await page.goto("/invoices");
  await page.getByRole("button", { name: "New manual invoice" }).click();
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  await chooseInvoiceCustomer(page, dialog, code);
  await dialog.getByRole("combobox", { name: "Our order no." }).click();
  await page.getByRole("option", { name: new RegExp(`^${orderNo}`) }).click();
  await expect(dialog).toContainText(`Less deposit, invoice ${deposit.invoiceNo}`);
  // 1,000 at 2.00, less a quarter: what the server then makes it.
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("$1,500.00");
  await expect(dialog.getByRole("note", { name: "Deposit warning" })).toContainText(
    String(deposit.invoiceNo),
  );
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const [final] = await rpc<ReadonlyArray<{ invoiceNo: number; total: number }>>(
    request,
    "listInvoices",
    { salesOrderNo: orderNo, limit: 10 },
  ).then((rows) => rows.filter((r) => r.invoiceNo !== deposit.invoiceNo));
  expect(final?.total).toBe(1500);
  await page.goto(`/invoices/${final?.invoiceNo}`);
  const warning = page.getByRole("note", { name: "Deposit warning" });
  await expect(warning).toContainText(`deposit invoice ${deposit.invoiceNo}`, { timeout: 30_000 });
  await rpc(request, "issueInvoices", { invoiceNos: [deposit.invoiceNo] });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(final?.invoiceNo));
  await expect(warning).toHaveCount(0);
});
