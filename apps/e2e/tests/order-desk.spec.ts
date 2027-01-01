import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * The order desk's checks: a PO entered twice, a required PO that never came, prices typed by
 * hand, price disputes, and an order cancelled whole. The rules themselves are proved in
 * apps/server/test/order-desk.test.ts.
 */

/** A ZZ customer with a tax code, and an approved item quoted at 1,000 for 1.50 each. */
async function newItem(request: APIRequestContext, customer: Record<string, unknown> = {}) {
  const code = testCode();
  const name = `ZZ Desk ${code}`;
  const tax = await newTaxCode(request);
  await rpc(request, "createCustomer", { code, name, taxCode: tax.code, ...customer });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ desk carton",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 1000, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  return { code, name, specNo };
}

async function newOrder(
  request: APIRequestContext,
  specNo: string,
  order: Record<string, unknown> = {},
) {
  const created = await rpc<{
    order: { orderNo: number };
    line: { id: number; worksOrderNo: number };
  }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(10),
    ...order,
  });
  return {
    orderNo: created.order.orderNo,
    lineId: created.line.id,
    woNo: created.line.worksOrderNo,
  };
}

test("order entry links to the order that already has the customer's PO", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newItem(request);
  const { orderNo } = await newOrder(request, specNo, { customerPo: `PO-${code}` });

  await page.goto(`/orders/new?customer=${code}`);
  const po = page.getByLabel("Customer PO");
  await po.fill(`po-${code}`);
  const warning = page.getByRole("alert").filter({ hasText: "is already on order" });
  await expect(warning.getByRole("link", { name: String(orderNo) })).toHaveAttribute(
    "href",
    `/orders/${orderNo}`,
  );
  await po.fill(`PO-${code}-2`);
  await expect(warning).toHaveCount(0);
});

test("sales find a typed price in the order book and re-price the line from file", async ({
  browser,
  request,
}) => {
  const { code, specNo } = await newItem(request);
  const { orderNo } = await newOrder(request, specNo, { price: 1.75 });
  const page = await pageAs(browser, ["sales"]);
  try {
    // Wide enough for the Price check column, which a narrower order book leaves out.
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.goto("/orders");
    await page.getByRole("textbox", { name: "Search" }).fill(code);
    const row = page.getByRole("row").filter({ hasText: String(orderNo) });
    await expect(row).toBeVisible();
    // It isn't on hold; adding typed prices to the filter brings it back.
    const priceCheck = page.getByRole("button", { name: /^Filter by Price check/ });
    await priceCheck.click();
    await page.getByRole("option", { name: /^On price hold/ }).click();
    await page.keyboard.press("Escape");
    await expect(row).toHaveCount(0);
    await priceCheck.click();
    await page.getByRole("option", { name: /^Price typed/ }).click();
    await page.keyboard.press("Escape");
    await expect(row).toContainText("Price typed");

    await row.click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Price typed");
    await page.getByRole("button", { name: "Actions for line 1" }).click();
    await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
    const dialog = page.getByRole("dialog", { name: "Amend line 1" });
    await dialog.getByRole("radio", { name: /Re-price to \$1\.500 ea/ }).check();
    await dialog.getByRole("button", { name: "Save amendment" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("row").filter({ hasText: "ZZ desk carton" })).toContainText(
      "$1,500.00",
    );
    await expect(page.getByRole("heading", { level: 1 })).not.toContainText("Price typed");
  } finally {
    await page.context().close();
  }
});

test("an invoice waits for its order's price hold and the PO its customer requires", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { code, name, specNo } = await newItem(request, { poRequired: true });
  const { orderNo, lineId, woNo } = await newOrder(request, specNo);
  await rpc(request, "bookToStock", { woNo, quantity: 1000 });
  await rpc(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: lineId, quantity: 1000 }],
  });
  const { pendingInvoiceNos } = await rpc<{ pendingInvoiceNos: ReadonlyArray<number> }>(
    request,
    "getSalesOrder",
    { orderNo },
  );
  expect(pendingInvoiceNos).toHaveLength(1);
  const invoiceNo = pendingInvoiceNos[0]!;
  const hold = page.getByRole("note", { name: "Price hold" });

  // The customer disputes the price: the order goes on hold, and its invoice with it.
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "More order actions" }).click();
  await page.getByRole("menuitem", { name: "Hold for a price dispute…" }).click();
  const holding = page.getByRole("dialog", { name: `Hold order ${orderNo} for a price dispute` });
  await holding.getByLabel("What is in dispute?").fill("ZZ expected 1.40");
  await holding.getByRole("button", { name: "Put on hold" }).click();
  await expect(hold).toContainText("ZZ expected 1.40");

  await page.goto(`/invoices?invoice=${invoiceNo}`);
  const issue = page.getByRole("button", { name: "Issue", exact: true });
  const confirm = page.getByRole("dialog", { name: "Issue 1 document?" });
  await issue.click();
  await expect(confirm.getByRole("alert")).toContainText("on hold for a price dispute");
  await expect(confirm.getByRole("button", { name: "Issue", exact: true })).toBeDisabled();

  await page.goto(`/orders/${orderNo}`);
  await hold.getByRole("button", { name: "Clear hold" }).click();
  await expect(hold).toHaveCount(0);

  // Without the PO it can still go out, but only with a reason.
  await page.goto(`/invoices?invoice=${invoiceNo}`);
  await issue.click();
  await expect(confirm).toContainText(`${name} asks for a PO on every order`);
  const issueNow = confirm.getByRole("button", { name: "Issue", exact: true });
  await expect(issueNow).toBeDisabled();
  await confirm.getByLabel("Why issue without the customer's PO?").fill("ZZ by phone");
  await expect(issueNow).toBeEnabled();

  // Their PO arrives instead: saving it on the order puts it on the invoice too.
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "Edit customer PO" }).click();
  const edit = page.getByRole("dialog", { name: `Customer PO for order ${orderNo}` });
  await edit.getByRole("textbox", { name: "Customer PO" }).fill(`PO-${code}`);
  await expect(
    edit.getByRole("checkbox", { name: `Also put it on invoice ${invoiceNo}` }),
  ).toBeChecked();
  await edit.getByRole("button", { name: "Save PO" }).click();
  await expect(edit).toBeHidden();

  await page.goto(`/invoices?invoice=${invoiceNo}`);
  await issue.click();
  await expect(confirm.getByLabel("Why issue without the customer's PO?")).toHaveCount(0);
  await issueNow.click();
  await expect(confirm).toBeHidden();
});

test("cancels an order whole, with its jobs", async ({ page, request }) => {
  const { code, specNo } = await newItem(request);
  const { orderNo, woNo } = await newOrder(request, specNo, { customerPo: `PO-${code}` });
  await rpc(request, "setOrderCharges", {
    orderNo,
    charges: [{ description: "ZZ cutting die", value: 850 }],
  });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByText("1 line + $850.00 charges")).toBeVisible();
  await page.getByRole("button", { name: "More order actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel order…" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel order ${orderNo}?` });
  await expect(dialog).toContainText("ZZ desk carton");
  await dialog.getByRole("button", { name: "Cancel order", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cancelled");
  await expect(page.getByText("1 line cancelled, $850.00 charges not billed")).toBeVisible();
  const job = await rpc<{ status: string }>(request, "getWorksOrder", { woNo });
  expect(job.status).toBe("cancelled");
});
