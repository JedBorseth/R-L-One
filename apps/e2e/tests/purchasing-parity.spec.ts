import type { Locator, Page } from "@playwright/test";
import {
  boughtInItem,
  newSupplier,
  openPurchaseOrders,
  openReceipt,
  raisedPo,
  receivePo,
  sundryPo,
} from "./buying-records.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import {
  choose,
  contains,
  fillIn,
  linksTo,
  openDialog,
  openPage,
  press,
  rowWith,
  savedFile,
  says,
} from "./screen.ts";

/**
 * Purchasing parity with OrderlineBOX: back-to-back orders and POs delivered to the customer's
 * delivery address (PCKt018), the collection schedule
 * (PCKe019), one delivery note over several POs (PCKt029), receiving against a complete line
 * (PCKt006), the order book's CSV (PCKt008), Board Shortages' due range and board stock
 * (PCKe009), and a PO delivered with no address (PCKt005). ZZ data only.
 */

/** A bought-in item at 2.00, its blank 18 5/16 x 46 in, packed 100 to a pallet. */
const mailer = (rpc: Rpc) =>
  boughtInItem(
    rpc,
    {
      blankWidth16ths: 293,
      blankLength16ths: 736,
      palletQty: 100,
      breaks: [{ quantity: 100, priceEach: 2 }],
    },
    "ZZ bought-in mailer",
  );

/** A line of a sundry PO. */
const sundry = (quantity: number) => ({
  description: "ZZ sundry",
  quantity,
  unitCode: "EAC",
  price: 1,
  dueOn: businessDaysFromToday(3),
});

/** Opens "Back-to-back order" on the purchase orders. Returns the dialog. */
async function openBackToBack(page: Page) {
  await openPurchaseOrders(page);
  const dialog = await openDialog(page, "Back-to-back order", "New back-to-back order");
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Picks the customer and line 1's item on the back-to-back form, as on a new order. */
async function pickCustomerAndItem(
  page: Page,
  dialog: Locator,
  { code, specNo }: { readonly code: string; readonly specNo: string },
) {
  await dialog.getByRole("combobox", { name: "Customer", exact: true }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(code);
  await page.getByRole("option").filter({ hasText: code }).first().click();
  const line = dialog.getByRole("region", { name: "Line 1", exact: true });
  await line.getByPlaceholder("Item, part number, their reference or description…").fill(specNo);
  await page.getByRole("option").filter({ hasText: specNo }).first().click();
  return line;
}

/** Books a receipt against line 1 although it is complete: asked about first, then said. */
async function receiveAnyway(page: Page, dialog: Locator) {
  await press(dialog, "Book receipt");
  const warning = dialog.getByRole("alert").filter({ hasText: "Line 1 is already complete" });
  await expect(warning).toBeVisible();
  await closeWith(dialog, "Receive anyway");
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible();
}

test("enters a back-to-back order and its PO together, then sees it on the collection schedule", async ({
  page,
  rpc,
}) => {
  const item = await mailer(rpc);
  const supplier = await newSupplier(rpc);
  const customerPo = `ZZPO-${testCode(6)}`;

  const dialog = await openBackToBack(page);
  const line = await pickCustomerAndItem(page, dialog, item);
  await expect(line).toContainText("ZZ bought-in mailer");
  await dialog.getByLabel("Customer's PO").fill(customerPo);
  // The order goes to the address shown, so it is entered once the customer's are in.
  await expect(dialog.getByRole("combobox", { name: "Delivery address" })).toBeEnabled();
  await choose(dialog, /^Supplier$/, new RegExp(supplier.code));
  await dialog.getByLabel("Quantity, line 1").fill("250");
  // Nothing typed: the customer's price on file, and a warning that the supplier has none.
  await says(line, "on file, $500.00 for the line", "No price on file from this supplier");
  await fillIn(dialog, {
    "Selling price, line 1": "2",
    "Customer due date, line 1": businessDaysFromToday(20),
    "Supplier delivery date, line 1": businessDaysFromToday(15),
    "Supplier price, line 1": "0.8",
    "Supplier part reference, line 1": "ZZ-MAILER-9",
  });
  // Keyed after the event: the day the order was placed.
  await dialog.getByLabel("Order date").fill("2026-11-02");
  await closeWith(dialog, "Enter order and PO");

  // The PO opens: back-to-back, for the sales order, with the supplier's reference.
  await raisedPo(page);
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(page.getByRole("cell", { name: "ZZ-MAILER-9", exact: true })).toBeVisible();
  await expect(page.getByText("Ordered 11/02/26")).toBeVisible();

  // The collection schedule shows the line with its order, customer PO, pallets and area.
  await openPage(page, `/collection-schedule?supplier=${supplier.code}`, "Collection schedule");
  const row = rowWith(page, customerPo);
  await expect(row).toBeVisible();
  await expect(row).toContainText(item.code);
  // 250 at 100 to a pallet; 250 blanks of 18 5/16" x 46" are 1,462 ft².
  const pallets = (await page.getByRole("columnheader").allTextContents()).indexOf("Pallets");
  await expect(row.getByRole("cell").nth(pallets)).toHaveText("3");
  await expect(row).toContainText("1,462 ft²");
  await expect(page.getByTestId("collection-totals")).toContainText("3 pallets");
});

test("enters a back-to-back order the supplier delivers to the customer, and the PO gives the address", async ({
  page,
  rpc,
}) => {
  const item = await mailer(rpc);
  const supplier = await newSupplier(rpc);
  const address = (name: string, street: string, city: string) =>
    rpc.createDeliveryAddress({ customerCode: item.code, name, addressLines: [street], city });
  await address("ZZ Depot", "4 ZZ Dock", "Firsttown");
  await address("ZZ Site", "9 ZZ Yard", "Othertown");

  const dialog = await openBackToBack(page);
  // The customer's delivery addresses are offered once the customer is picked.
  const deliveryAddress = dialog.getByRole("combobox", { name: "Delivery address" });
  await expect(deliveryAddress).toBeDisabled();
  await pickCustomerAndItem(page, dialog, item);
  await dialog.getByLabel("Customer's PO").fill(`ZZPO-${testCode(6)}`);
  await expect(deliveryAddress).toBeEnabled();
  await choose(dialog, "Delivery address", /ZZ Site/);
  await choose(dialog, /^Supplier$/, new RegExp(supplier.code));
  await choose(dialog, "Supplier delivers to", "Customer's delivery address");
  await fillIn(dialog, {
    "Quantity, line 1": "250",
    "Selling price, line 1": "2",
    "Customer due date, line 1": businessDaysFromToday(20),
    "Supplier price, line 1": "0.8",
  });
  await closeWith(dialog, "Enter order and PO");

  // The PO opens with the address it delivers to.
  const poNo = await raisedPo(page);
  const onPage = page.getByTestId("po-delivery-address");
  await says(onPage, "ZZ Site", "9 ZZ Yard", "Othertown");

  // Edit switches it to our works and back: the address goes and returns.
  const po = await rpc.getPurchaseOrder({ poNo });
  const edit = page.getByRole("dialog", { name: `Edit PO ${poNo}` });
  const deliverTo = async (choice: string) => {
    await press(page, "Edit", { exact: true });
    await choose(edit, "Deliver to", choice);
    await closeWith(edit, "Save");
  };
  await deliverTo("Our works");
  await expect(onPage).toHaveCount(0);
  await press(page, "Edit", { exact: true });
  await choose(edit, "Deliver to", "Customer's delivery address");
  await expect(edit).toContainText(`wherever order ${po.salesOrderNo} goes`);
  await closeWith(edit, "Save");
  await expect(onPage).toContainText("ZZ Site");

  // The printed PO gives the supplier the address in full.
  await page.goto(`/purchasing/${poNo}/print`);
  const { text } = await downloadPdf(page);
  contains(between(text, "DELIVER TO", "# ITEM"), "ZZ Site", "9 ZZ Yard", "Othertown");
});

test("books one delivery note over two POs from Receive by supplier", async ({ page, rpc }) => {
  const first = await sundryPo(rpc, [sundry(10)]);
  const second = await rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode: first.code,
    lines: [sundry(6)],
  });
  const received = (poNo: number) => page.getByLabel(`Quantity received for PO ${poNo} line 1`);

  await page.goto("/goods-in");
  await linksTo(page, "Receive by supplier", "/goods-in/by-supplier");
  // The supplier's lines render in the browser only: once they show, the page is interactive.
  await openPage(page, `/goods-in/by-supplier?supplier=${first.code}`, "Receive by supplier");
  await received(first.poNo).fill("10", { timeout: 30_000 });
  await received(second.poNo).fill("4");
  await page.getByLabel("Delivery note no.").fill("ZZDN-77");
  await press(page, "Book delivery");
  await expect(page.getByText(/^Goods received · GRN \d+, \d+$/)).toBeVisible();
  // The first PO is in full and drops off; the second still has 2 to come.
  await expect(received(first.poNo)).toBeHidden();
  await expect(received(second.poNo)).toBeVisible();
});

test("Receive by supplier says who receives before a supplier is chosen", async ({ pageAs }) => {
  const page = await pageAs(["readonly"]);
  await page.goto("/goods-in/by-supplier");
  await expect(page.getByText(/^Receiving goods needs/)).toBeVisible();
});

test("changes a line's pallets on Receive by supplier", async ({ page, rpc }) => {
  const item = await mailer(rpc);
  const supplier = await newSupplier(rpc);
  const { purchaseOrder } = await rpc.enterBackToBackOrder({
    customerCode: item.code,
    supplierCode: supplier.code,
    lines: [{ specNo: item.specNo, quantity: 250, sellPrice: 2, dueOn: businessDaysFromToday(20) }],
  });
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

  await press(page, "Book delivery");
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible();
  const po = await rpc.getPurchaseOrder({ poNo });
  const tags = await rpc.goodsReceiptTags({ grnNo: po.receipts[0]!.grnNo });
  expect(tags.lines.map((l) => l.pallets.map((p) => p.quantity))).toEqual([[90, 90, 70]]);
});

test("receives against a complete line once confirmed, and delivers a PO with no address", async ({
  page,
  rpc,
}) => {
  const po = await sundryPo(rpc, [sundry(10), sundry(5)]);
  await receivePo(rpc, po, [10]);

  const dialog = await openReceipt(page, po.poNo);
  await expect(dialog.getByLabel("Quantity received for line 1")).toBeHidden();
  await dialog.getByText("Show complete lines, to receive against one again").click();
  await fillIn(dialog, { "Quantity received for line 1": "1", "Quantity received for line 2": "" });
  await receiveAnyway(page, dialog);

  // Deliver-to blank: the PO carries no address.
  const edit = await openDialog(page, "Edit", `Edit PO ${po.poNo}`, { exact: true });
  await choose(edit, "Deliver to", /^No address/);
  await closeWith(edit, "Save");
  await expect(page.getByText("No address (arranged with the supplier)")).toBeVisible();
});

test("receives on a PO whose lines are all complete, and the list marks a cancelled receipt", async ({
  page,
  rpc,
}) => {
  const po = await sundryPo(rpc, [sundry(10)]);
  const first = await receivePo(rpc, po, [10]);

  // Nothing is still to come, and the PO still takes a delivery.
  const dialog = await openReceipt(page, po.poNo);
  await expect(dialog).toContainText("Every line is complete");
  // Each line says what was ordered and when it is due.
  await says(dialog, "Ordered 10 pcs", /Due \d\d\/\d\d\/\d\d/);
  await dialog.getByLabel("Quantity received for line 1").fill("1");
  await receiveAnyway(page, dialog);

  // A cancelled receipt stays on the Goods received list, marked.
  await rpc.cancelGoodsReceipt({ grnNo: first.grnNo, reason: "ZZ booked twice" });
  await page.goto(`/goods-in?supplier=${po.code}`);
  // The one received over the order is also in the table of what to ask the supplier for.
  const rows = page
    .getByRole("row")
    .filter({ hasText: po.code, hasNotText: "Ask supplier for credit" });
  await expect(rows).toHaveCount(2);
  // By the GRN link's whole name: a short GRN number is in the other row's text too.
  const grnLink = page.getByRole("link", { name: String(first.grnNo), exact: true });
  await expect(rows.filter({ has: grnLink })).toContainText("Cancelled");
  await expect(rows.filter({ hasNot: grnLink })).not.toContainText("Cancelled");
});

test("downloads the PO order book as CSV", async ({ page, rpc }) => {
  const po = await sundryPo(rpc, [sundry(12)]);
  await page.goto(`/po-lines?supplier=${po.code}`);
  await expect(rowWith(page, `${po.poNo}/1`)).toBeVisible();
  const csv = await savedFile(page, "Download CSV");
  expect(csv.name).toBe("po-order-book.csv");
  contains(csv.text, "PO,Line,Supplier", `${po.poNo},1,${po.code}`);
});

test("narrows Board to order to jobs due in a range and shows board stock", async ({ page }) => {
  const [from, to] = [businessDaysFromToday(0), businessDaysFromToday(7)];
  await openPage(page, `/board-to-order?from=${from}&to=${to}`, "Board to order");
  await expect(page.getByLabel("Jobs due from")).toHaveValue(shownDate(from));
  await expect(page.getByLabel("Jobs due to")).toHaveValue(shownDate(to));
  await expect(page.getByRole("heading", { name: "Board inventory" })).toBeVisible();
});
