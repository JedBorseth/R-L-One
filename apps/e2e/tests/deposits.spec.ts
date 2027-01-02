import { expect, type Rpc, test } from "./fixtures.ts";
import { issue } from "./invoice-helpers.ts";
import { invoiceFor } from "./office-helpers.ts";
import { approvedItem, closeWith, orderItem, taxedCustomer } from "./records.ts";
import { choose, openDialog, press } from "./screen.ts";

test.setTimeout(90_000);

/** A ZZ customer with an open order for 1,000 at 2.00 at 0% tax. */
async function newOrder(rpc: Rpc) {
  const { code } = await taxedCustomer(rpc, "ZZ Deposit", {
    ratePct: 0,
    addressLines: ["9 ZZ Box Lane"],
    postcode: "V0V 0V0",
  });
  const specNo = await approvedItem(rpc, code, "ZZ shipper", {
    breaks: [{ quantity: 1000, priceEach: 2 }],
  });
  const customerPo = `ZZPO-${code}`;
  const { orderNo } = await orderItem(rpc, specNo, 1000, { price: 2, customerPo, dueIn: 15 });
  return { code, orderNo };
}

test("a deposit is raised on an order, sent, and credited when the order is cancelled", async ({
  page,
  rpc,
}) => {
  const { orderNo } = await newOrder(rpc);
  await page.goto(`/orders/${orderNo}`);
  const dialog = await openDialog(page, "New deposit", `New deposit on order ${orderNo}`);
  await dialog.getByLabel("Percentage of the order").fill("30");
  await expect(dialog.getByTestId("deposit-amount")).toContainText("$600.00 of $2,000.00");
  await closeWith(dialog, "Raise deposit invoice");
  await expect(page.getByTestId("deposit-left")).toContainText("600.00");

  const { deposits } = await rpc.orderDeposits({ salesOrderNo: orderNo });
  const { invoiceNo } = deposits[0]!;
  await issue(rpc, invoiceNo);

  // Sent to the customer, which RL One only records.
  await page.goto(`/invoices/${invoiceNo}`);
  const sent = await openDialog(page, "Mark sent", `Mark manual invoice ${invoiceNo} sent?`);
  await sent.getByLabel("Sent to").fill("ap@example.com");
  await closeWith(sent, "Mark sent");
  await expect(page.locator("main")).toContainText("Email to ap@example.com");

  // Nothing will ship, so the customer is owed it back.
  await rpc.cancelSalesOrder({ orderNo });
  await page.goto("/invoices");
  const row = page
    .getByTestId("billed-not-shipped")
    .getByRole("listitem")
    .filter({ hasText: `Invoice ${invoiceNo}` });
  await expect(row).toContainText("600.00");
  const credit = await openDialog(row, "Credit the difference", "Raise credit note");
  await expect(credit.getByTestId("credit-total")).toContainText("600.00");
  await press(credit, "Raise credit note");
  await expect(page).toHaveURL(/\/invoices\/9\d{5}$/);

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByTestId("order-deposits")).toContainText("600.00 credited");
  await expect(page.getByTestId("billed-not-shipped")).toHaveCount(0);
});

test("a new invoice shows the deposit it takes off, and says while that is still to issue", async ({
  page,
  rpc,
}) => {
  const { code, orderNo } = await newOrder(rpc);
  const deposit = await rpc.createDeposit({ salesOrderNo: orderNo, of: { percent: 25 } });

  const dialog = await invoiceFor(page, code);
  await choose(dialog, "Our order no.", new RegExp(`^${orderNo}`));
  await expect(dialog).toContainText(`Less deposit, invoice ${deposit.invoiceNo}`);
  // 1,000 at 2.00, less a quarter: what the server then makes it.
  await expect(dialog.getByTestId("manual-invoice-total")).toContainText("$1,500.00");
  await expect(dialog.getByRole("note", { name: "Deposit warning" })).toContainText(
    String(deposit.invoiceNo),
  );
  await closeWith(dialog, "Create invoice");

  const [final] = await rpc
    .listInvoices({ salesOrderNo: orderNo, limit: 10 })
    .then((rows) => rows.filter((r) => r.invoiceNo !== deposit.invoiceNo));
  expect(final?.total).toBe(1500);
  await page.goto(`/invoices/${final?.invoiceNo}`);
  const warning = page.getByRole("note", { name: "Deposit warning" });
  await expect(warning).toContainText(`deposit invoice ${deposit.invoiceNo}`);
  await issue(rpc, deposit.invoiceNo);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(final?.invoiceNo));
  await expect(warning).toHaveCount(0);
});
