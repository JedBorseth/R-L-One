import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Locator, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { rpc, testCode } from "./quotes-helpers.ts";
import { boughtForOrder } from "./transport-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Purchasing parity with OrderlineBOX: back-to-back orders and POs delivered to the customer's
 * delivery address (PCKt018), the collection schedule
 * (PCKe019), one delivery note over several POs (PCKt029), receiving against a complete line
 * (PCKt006), the order book's CSV (PCKt008), Board Shortages' due range and board stock
 * (PCKe009), and a PO delivered with no address (PCKt005). ZZ data only.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}

async function newSupplier(request: APIRequestContext) {
  const code = testCode(10);
  const name = `ZZ Supplier ${code}`;
  await rpc(request, "createSupplier", { code, name });
  return { code, name };
}

/** A sundry PO from the supplier with one line per quantity. */
const sundryPo = (request: APIRequestContext, supplierCode: string, quantities: number[]) =>
  rpc<Po>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: quantities.map((quantity, i) => ({
      description: `ZZ sundry ${i + 1}`,
      quantity,
      unitCode: "EAC",
      price: 1,
      dueOn: businessDaysFromToday(3),
    })),
  });

/** A customer with an approved bought-in item, packed 100 to a pallet, and its finished part. */
async function boughtInItem(request: APIRequestContext) {
  const customer = testCode(10);
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Back To Back ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ bought-in mailer",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 64,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    palletQty: 100,
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  // The finished part is made with the spec's first order.
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 100,
    price: 2,
    dueOn: businessDaysFromToday(15),
  });
  return { customer, spec };
}

/** Picks the customer and line 1's item on the back-to-back form, as on a new order. */
async function pickCustomerAndItem(
  page: Page,
  dialog: Locator,
  { customer, specNo }: { readonly customer: string; readonly specNo: string },
) {
  await dialog.getByRole("combobox", { name: "Customer", exact: true }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(customer);
  await page.getByRole("option").filter({ hasText: customer }).first().click();
  const line = dialog.getByRole("region", { name: "Line 1", exact: true });
  await line.getByPlaceholder("Item, part number, their reference or description…").fill(specNo);
  await page.getByRole("option").filter({ hasText: specNo }).first().click();
  return line;
}

async function openPo(page: Page, poNo: number) {
  await page.goto(`/purchasing/${poNo}`);
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible({
    timeout: 30_000,
  });
}

test("enters a back-to-back order and its PO together, then sees it on the collection schedule", async ({
  page,
  request,
}) => {
  const { customer, spec } = await boughtInItem(request);
  const supplier = await newSupplier(request);
  const customerPo = `ZZPO-${testCode(6)}`;

  await page.goto("/purchasing");
  // The list renders in the browser only: once it shows, the page is interactive.
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Back-to-back order" }).click();
  const dialog = page.getByRole("dialog", { name: "New back-to-back order" });
  await expect(dialog).toBeVisible();
  const line = await pickCustomerAndItem(page, dialog, { customer, specNo: spec.specNo });
  await expect(line).toContainText("ZZ bought-in mailer");
  await dialog.getByLabel("Customer's PO").fill(customerPo);
  // The order goes to the address shown, so it is entered once the customer's are in.
  await expect(dialog.getByRole("combobox", { name: "Delivery address" })).toBeEnabled({
    timeout: 30_000,
  });
  await dialog.getByRole("combobox", { name: "Supplier", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(supplier.code) }).click();
  await dialog.getByLabel("Quantity, line 1").fill("250");
  // Nothing typed: the customer's price on file, and a warning that the supplier has none.
  await expect(line).toContainText("on file, $500.00 for the line");
  await expect(line).toContainText("No price on file from this supplier");
  await dialog.getByLabel("Selling price, line 1").fill("2");
  await dialog.getByLabel("Customer due date, line 1").fill(businessDaysFromToday(20));
  await dialog.getByLabel("Supplier delivery date, line 1").fill(businessDaysFromToday(15));
  await dialog.getByLabel("Supplier price, line 1").fill("0.8");
  await dialog.getByLabel("Supplier part reference, line 1").fill("ZZ-MAILER-9");
  // Keyed after the event: the day the order was placed.
  await dialog.getByLabel("Order date").fill("2026-11-02");
  await dialog.getByRole("button", { name: "Enter order and PO" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // The PO opens: back-to-back, for the sales order, with the supplier's reference.
  await expect(page.getByRole("heading", { name: /^PO \d+/ })).toBeVisible({ timeout: 30_000 });
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(page.getByRole("cell", { name: "ZZ-MAILER-9", exact: true })).toBeVisible();
  await expect(page.getByText("Ordered 11/02/26")).toBeVisible();

  // The collection schedule shows the line with its order, customer PO, pallets and area.
  await page.goto(`/collection-schedule?supplier=${supplier.code}`);
  await expect(page.getByRole("heading", { name: "Collection schedule" })).toBeVisible({
    timeout: 30_000,
  });
  const row = page.getByRole("row").filter({ hasText: customerPo });
  await expect(row).toBeVisible();
  await expect(row).toContainText(customer);
  // 250 at 100 to a pallet; 250 blanks of 18 5/16" x 46" are 1,462 ft².
  const pallets = (await page.getByRole("columnheader").allTextContents()).indexOf("Pallets");
  await expect(row.getByRole("cell").nth(pallets)).toHaveText("3");
  await expect(row).toContainText("1,462 ft²");
  await expect(page.getByTestId("collection-totals")).toContainText("3 pallets");
});

test("enters a back-to-back order the supplier delivers to the customer, and the PO gives the address", async ({
  page,
  request,
}) => {
  const { customer, spec } = await boughtInItem(request);
  const supplier = await newSupplier(request);
  const address = (name: string, street: string, city: string) =>
    rpc<{ id: number }>(request, "createDeliveryAddress", {
      customerCode: customer,
      name,
      addressLines: [street],
      city,
    });
  await address("ZZ Depot", "4 ZZ Dock", "Firsttown");
  await address("ZZ Site", "9 ZZ Yard", "Othertown");

  await page.goto("/purchasing");
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Back-to-back order" }).click();
  const dialog = page.getByRole("dialog", { name: "New back-to-back order" });
  await expect(dialog).toBeVisible();
  // The customer's delivery addresses are offered once the customer is picked.
  const deliveryAddress = dialog.getByRole("combobox", { name: "Delivery address" });
  await expect(deliveryAddress).toBeDisabled();
  await pickCustomerAndItem(page, dialog, { customer, specNo: spec.specNo });
  await dialog.getByLabel("Customer's PO").fill(`ZZPO-${testCode(6)}`);
  await expect(deliveryAddress).toBeEnabled({ timeout: 30_000 });
  await deliveryAddress.click();
  await page.getByRole("option", { name: /ZZ Site/ }).click();
  await dialog.getByRole("combobox", { name: "Supplier", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(supplier.code) }).click();
  await dialog.getByRole("combobox", { name: "Supplier delivers to" }).click();
  await page.getByRole("option", { name: "Customer's delivery address" }).click();
  await dialog.getByLabel("Quantity, line 1").fill("250");
  await dialog.getByLabel("Selling price, line 1").fill("2");
  await dialog.getByLabel("Customer due date, line 1").fill(businessDaysFromToday(20));
  await dialog.getByLabel("Supplier price, line 1").fill("0.8");
  await dialog.getByRole("button", { name: "Enter order and PO" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // The PO opens with the address it delivers to.
  await expect(page.getByRole("heading", { name: /^PO \d+/ })).toBeVisible({ timeout: 30_000 });
  const poNo = Number(/\/purchasing\/(\d+)/.exec(page.url())?.[1]);
  const onPage = page.getByTestId("po-delivery-address");
  await expect(onPage).toContainText("ZZ Site");
  await expect(onPage).toContainText("9 ZZ Yard");
  await expect(onPage).toContainText("Othertown");

  // Edit switches it to our works and back: the address goes and returns.
  const po = await rpc<{ salesOrderNo: number }>(request, "getPurchaseOrder", { poNo });
  const edit = page.getByRole("dialog", { name: `Edit PO ${poNo}` });
  const deliverTo = async (choice: string) => {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await edit.getByRole("combobox", { name: "Deliver to" }).click();
    await page.getByRole("option", { name: choice }).click();
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toBeHidden({ timeout: 30_000 });
  };
  await deliverTo("Our works");
  await expect(page.getByTestId("po-delivery-address")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await edit.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: "Customer's delivery address" }).click();
  await expect(edit).toContainText(`wherever order ${po.salesOrderNo} goes`);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId("po-delivery-address")).toContainText("ZZ Site");

  // The printed PO gives the supplier the address in full.
  await page.goto(`/purchasing/${poNo}/print`);
  const { text } = await downloadPdf(page);
  const printed = between(text, "DELIVER TO", "# ITEM");
  expect(printed).toContain("ZZ Site");
  expect(printed).toContain("9 ZZ Yard");
  expect(printed).toContain("Othertown");
});

test("says a supplier has the old address when an order or its address moves after the PO was sent", async ({
  page,
  request,
}) => {
  const { code, supplierCode, orderNo, poNo } = await boughtForOrder(request);
  const address = (name: string, street: string, city: string) =>
    rpc<{ id: number }>(request, "createDeliveryAddress", {
      customerCode: code,
      name,
      addressLines: [street],
      city,
    });
  const depot = await address("ZZ Depot", "4 ZZ Dock", "Firsttown");
  await address("ZZ Site", "9 ZZ Yard", "Othertown");
  await rpc(request, "updateSalesOrder", { orderNo, deliveryAddressId: depot.id });
  await rpc(request, "recordPurchaseOrderSent", { poNo, method: "phone" });

  // The order moves: saving it names the PO, and so does its page from then on.
  await page.goto(`/orders/${orderNo}`);
  const edit = page.getByRole("button", { name: "Edit order date, delivery and instructions" });
  await expect(edit).toBeVisible({ timeout: 30_000 });
  const notice = page.getByRole("status", { name: "Supplier has the old address" });
  await expect(notice).toHaveCount(0);
  await edit.click();
  const dialog = page.getByRole("dialog", { name: `Edit order ${orderNo}` });
  await dialog.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: /ZZ Site/ }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const message = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "A supplier has the old address" });
  await expect(message).toContainText(`ZZ Supplier ${supplierCode} has the old delivery address`);
  await message.getByRole("button", { name: "OK" }).click();
  await expect(message).toHaveCount(0);
  await expect(notice).toContainText(`PO ${poNo}`);
  await notice.getByRole("link", { name: `PO ${poNo}` }).click();

  // The PO gives the address the supplier has and the one it is now, until it is sent again.
  const changed = page.getByRole("status", { name: "Changed since sent" });
  await expect(changed).toContainText("has: ZZ Depot, 4 ZZ Dock, Firsttown", { timeout: 30_000 });
  await expect(changed).toContainText("It is now: ZZ Site, 9 ZZ Yard, Othertown");
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Mark as sent/ })
    .click();
  await expect(changed).toHaveCount(0, { timeout: 30_000 });

  // The address itself is edited, on the customer's page.
  await page.goto(`/customers/${code}?tab=addresses`);
  await page.getByRole("button", { name: "Actions for ZZ Site" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("City").fill("Newtown");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden({ timeout: 30_000 });
  await message.getByRole("link", { name: `PO ${poNo}` }).click();
  await expect(changed).toContainText("It is now: ZZ Site, 9 ZZ Yard, Newtown", {
    timeout: 30_000,
  });
});

test("books one delivery note over two POs from Receive by supplier", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const first = await sundryPo(request, supplier.code, [10]);
  const second = await sundryPo(request, supplier.code, [6]);

  await page.goto("/goods-in");
  await expect(page.getByRole("link", { name: "Receive by supplier" })).toHaveAttribute(
    "href",
    "/goods-in/by-supplier",
  );
  // The supplier's lines render in the browser only: once they show, the page is interactive.
  await page.goto(`/goods-in/by-supplier?supplier=${supplier.code}`);
  await expect(page.getByRole("heading", { name: "Receive by supplier" })).toBeVisible();
  await page
    .getByLabel(`Quantity received for PO ${first.poNo} line 1`)
    .fill("10", { timeout: 30_000 });
  await page.getByLabel(`Quantity received for PO ${second.poNo} line 1`).fill("4");
  await page.getByLabel("Delivery note no.").fill("ZZDN-77");
  await page.getByRole("button", { name: "Book delivery" }).click();
  await expect(page.getByText(/^Goods received · GRN \d+, \d+$/)).toBeVisible({
    timeout: 30_000,
  });
  // The first PO is in full and drops off; the second still has 2 to come.
  await expect(page.getByLabel(`Quantity received for PO ${first.poNo} line 1`)).toBeHidden();
  await expect(page.getByLabel(`Quantity received for PO ${second.poNo} line 1`)).toBeVisible();
});

test("Receive by supplier says who receives before a supplier is chosen", async ({ browser }) => {
  const page = await pageAs(browser, ["readonly"]);
  await page.goto("/goods-in/by-supplier");
  await expect(page.getByText(/^Receiving goods needs/)).toBeVisible({ timeout: 30_000 });
  await page.context().close();
});

test("changes a line's pallets on Receive by supplier", async ({ page, request }) => {
  const { customer, spec } = await boughtInItem(request);
  const supplier = await newSupplier(request);
  const { purchaseOrder } = await rpc<{ purchaseOrder: { poNo: number } }>(
    request,
    "enterBackToBackOrder",
    {
      customerCode: customer,
      supplierCode: supplier.code,
      lines: [
        { specNo: spec.specNo, quantity: 250, sellPrice: 2, dueOn: businessDaysFromToday(20) },
      ],
    },
  );
  const { poNo } = purchaseOrder;
  // Wide enough for every column of the lines due.
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto(`/goods-in/by-supplier?supplier=${supplier.code}`);
  await page.getByLabel(`Quantity received for PO ${poNo} line 1`).fill("250", { timeout: 30_000 });

  // It starts on the item's pallets: 100 each.
  const pallets = page.getByRole("button", {
    name: new RegExp(`change the pallets of PO ${poNo} line 1$`),
  });
  await expect(pallets).toHaveText("2 pallets of 100 and 1 of 50");
  await pallets.click();
  const dialog = page.getByRole("dialog", { name: `Pallets for PO ${poNo} line 1` });
  await dialog.getByLabel("Qty per pallet, line 1").fill("90");
  const use = dialog.getByRole("button", { name: "Use these pallets" });
  await expect(use).toBeDisabled();
  await dialog.getByLabel("Qty per pallet, line 2").fill("70");
  await use.click();
  await expect(dialog).toBeHidden();
  await expect(pallets).toHaveText("2 pallets of 90 and 1 of 70");

  await page.getByRole("button", { name: "Book delivery" }).click();
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible({ timeout: 30_000 });
  const po = await rpc<{ receipts: ReadonlyArray<{ grnNo: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  const tags = await rpc<{
    lines: ReadonlyArray<{ pallets: ReadonlyArray<{ quantity: number }> }>;
  }>(request, "goodsReceiptTags", { grnNo: po.receipts[0]!.grnNo });
  expect(tags.lines.map((l) => l.pallets.map((p) => p.quantity))).toEqual([[90, 90, 70]]);
});

test("receives against a complete line once confirmed, and delivers a PO with no address", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const po = await sundryPo(request, supplier.code, [10, 5]);
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }],
  });
  await openPo(page, po.poNo);

  await page.getByRole("button", { name: "Receive goods" }).click();
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(dialog.getByLabel("Quantity received for line 1")).toBeHidden();
  await dialog.getByText("Show complete lines, to receive against one again").click();
  await dialog.getByLabel("Quantity received for line 1").fill("1");
  await dialog.getByLabel("Quantity received for line 2").fill("");
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  const warning = dialog.getByRole("alert").filter({ hasText: "Line 1 is already complete" });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Receive anyway" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible();

  // Deliver-to blank: the PO carries no address.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: `Edit PO ${po.poNo}` });
  await edit.getByRole("combobox", { name: "Deliver to" }).click();
  await page.getByRole("option", { name: /^No address/ }).click();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("No address (arranged with the supplier)")).toBeVisible();
});

test("receives on a PO whose lines are all complete, and the list marks a cancelled receipt", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const po = await sundryPo(request, supplier.code, [10]);
  const first = await rpc<{ grnNo: number }>(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }],
  });
  await openPo(page, po.poNo);

  // Nothing is still to come, and the PO still takes a delivery.
  await page.getByRole("button", { name: "Receive goods" }).click();
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(dialog).toContainText("Every line is complete");
  // Each line says what was ordered and when it is due.
  await expect(dialog).toContainText("Ordered 10 pcs");
  await expect(dialog).toContainText(/Due \d\d\/\d\d\/\d\d/);
  await dialog.getByLabel("Quantity received for line 1").fill("1");
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  const warning = dialog.getByRole("alert").filter({ hasText: "Line 1 is already complete" });
  await warning.getByRole("button", { name: "Receive anyway" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible();

  // A cancelled receipt stays on the Goods received list, marked.
  await rpc(request, "cancelGoodsReceipt", { grnNo: first.grnNo, reason: "ZZ booked twice" });
  await page.goto(`/goods-in?supplier=${supplier.code}`);
  // The one received over the order is also in the table of what to ask the supplier for.
  const rows = page
    .getByRole("row")
    .filter({ hasText: supplier.code, hasNotText: "Ask supplier for credit" });
  await expect(rows).toHaveCount(2);
  // By the GRN link's whole name: a short GRN number is in the other row's text too.
  const grnLink = page.getByRole("link", { name: String(first.grnNo), exact: true });
  await expect(rows.filter({ has: grnLink })).toContainText("Cancelled");
  await expect(rows.filter({ hasNot: grnLink })).not.toContainText("Cancelled");
});

test("downloads the PO order book as CSV", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const po = await sundryPo(request, supplier.code, [12]);
  await page.goto(`/po-lines?supplier=${supplier.code}`);
  await expect(page.getByRole("row").filter({ hasText: `${po.poNo}/1` })).toBeVisible({
    timeout: 30_000,
  });
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("po-order-book.csv");
  const csv = await readFile((await download.path())!, "utf8");
  expect(csv).toContain("PO,Line,Supplier");
  expect(csv).toContain(`${po.poNo},1,${supplier.code}`);
});

test("narrows Board to order to jobs due in a range and shows board stock", async ({ page }) => {
  await page.goto(
    `/board-to-order?from=${businessDaysFromToday(0)}&to=${businessDaysFromToday(7)}`,
  );
  await expect(page.getByRole("heading", { name: "Board to order" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByLabel("Jobs due from")).toHaveValue(shownDate(businessDaysFromToday(0)));
  await expect(page.getByLabel("Jobs due to")).toHaveValue(shownDate(businessDaysFromToday(7)));
  await expect(page.getByRole("heading", { name: "Board inventory" })).toBeVisible({
    timeout: 30_000,
  });
});
