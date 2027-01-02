import type { Page } from "@playwright/test";
import {
  boardJob,
  boardPo,
  boughtInItem,
  jobBoardPo,
  newSupplier,
  openPo,
  openReceipt,
  poHeading,
  receivePo,
  stockBoard,
} from "./buying-records.ts";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { closeWith, millGrade } from "./records.ts";
import { choose, contains, openDialog, pickAction, press, rowWith, says } from "./screen.ts";

/**
 * The buyer's part of a job (docs/quote-to-invoice-gaps.md, section 3): change and cancel any
 * PO line, cancel a PO, top up a job short of board, see jobs whose spec names no board, order
 * stock sheets, print a PO and record that it was sent, cancel a wrong receipt, and carry an
 * order line's or a job's cancellation, or a line's new quantity, to its board or its
 * back-to-back PO. ZZ data only.
 */

const lineRow = (page: Page, lineNo: number) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: `Actions for line ${lineNo}` }) });

/** Opens an order and picks an action of its line 1. */
async function orderLineAction(page: Page, orderNo: number, item: string) {
  await page.goto(`/orders/${orderNo}`);
  await press(page, "Actions for line 1", { timeout: 30_000 });
  await page.getByRole("menuitem", { name: item }).click();
}

test("edits and cancels board PO lines, then cancels the whole PO", async ({ page, rpc }) => {
  const { poNo } = await boardPo(rpc, [100, 50]);
  await openPo(page, poNo);

  await pickAction(page, "Actions for line 1", "Edit");
  let dialog = page.getByRole("dialog", { name: "Edit line 1" });
  await dialog.getByLabel("Sheets").fill("80");
  await closeWith(dialog, "Save");
  await expect(lineRow(page, 1)).toContainText("/ 80");

  await pickAction(page, "Actions for line 2", "Cancel line");
  dialog = page.getByRole("dialog", { name: "Cancel line 2?" });
  await closeWith(dialog, "Cancel line");
  await expect(rowWith(page, "Cancelled")).toHaveCount(1);

  dialog = await openDialog(page, "Cancel PO", `Cancel PO ${poNo}?`);
  await closeWith(dialog, "Cancel PO");
  await expect(poHeading(page, poNo)).toContainText("Cancelled");
  await expect(page.getByRole("button", { name: "Cancel PO" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Mark as sent" })).toBeHidden();
});

test("tops up a job that is short of board, and lists a job whose item has none", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { mill, supplierMaterialId } = await millGrade(rpc);
  const job = await boardJob(rpc, supplierMaterialId);
  const noBoard = await boardJob(rpc, null);
  await jobBoardPo(rpc, job.woNo, mill, 100);

  // Wide enough for the item, which a laptop may leave out to fit.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order");
  const missing = page.getByRole("table", { name: "Jobs with no board on the item" });
  const row = missing
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: String(noBoard.woNo), exact: true }) });
  await expect(row).toContainText(noBoard.specNo);

  const card = page.getByTestId(`proposal-${job.woNo}`);
  await expect(card).toContainText("Top-up");
  await expect(card.getByTestId(`cover-${job.woNo}`)).toHaveText("100 on order: 250 short");
  await expect(card.getByLabel(`Sheets for job ${job.woNo}`)).toHaveValue("250");
});

test("orders stock sheets on a board PO raised by hand", async ({ page, rpc }) => {
  const { millName, materialId } = await millGrade(rpc, { flute: "B" });
  const { partNo } = await stockBoard(rpc, materialId);

  await page.goto("/purchasing");
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible();
  let dialog = await openDialog(page, "New PO", "New purchase order", { exact: true });
  await choose(dialog, "Type", "Board (stock sheets)");
  await choose(dialog, "Supplier", new RegExp(millName));
  await press(dialog, "Raise PO");
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);

  dialog = await openDialog(page, "Add line", "Add line");
  await dialog.getByLabel("Board").fill(partNo);
  // Found by its part number, listed by its grade and its size in inches.
  const grade = partNo.replace(/-[\dx]+$/, "");
  await press(dialog, new RegExp(`${grade}.* · 48 × 96 in`));
  await dialog.getByLabel("Sheets").fill("200");
  await closeWith(dialog, "Add line");
  // 200 sheets of 48" x 96" (32 ft²) is 6.4 MSF at the mill's $100.
  await says(lineRow(page, 1), grade, "48 × 96 in", "$640.00");
});

test("prints a PO, marks it sent and shows who raised it", async ({ page, rpc }) => {
  const { poNo, millName } = await boardPo(rpc, [120], { notes: "ZZ deliver to dock 2" });
  await openPo(page, poNo);
  await expect(poHeading(page, poNo)).toContainText("Not sent");
  await expect(page.getByText("Raised by")).toBeVisible();

  await page.getByRole("link", { name: "Print", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/purchasing/${poNo}/print$`));
  const { text } = await downloadPdf(page);
  contains(text, `Please quote PO ${poNo} on`, millName, "120 sheets", "ZZ deliver to dock 2");

  const dialog = await openDialog(page, "Mark as sent", `Mark PO ${poNo} as sent`);
  await dialog.getByLabel("To").fill("orders@zz.example");
  await closeWith(dialog, "Mark as sent");
  await expect(page.getByRole("button", { name: "Mark as sent again" })).toBeVisible();

  await openPo(page, poNo);
  await expect(poHeading(page, poNo)).toContainText("Sent");
  await says(page.getByRole("list", { name: "Sends" }), "Email to orders@zz.example");
});

test("cancels a goods receipt booked by mistake", async ({ page, rpc }) => {
  const po = await boardPo(rpc, [100]);
  const { grnNo } = await receivePo(rpc, po, [100]);
  await openPo(page, po.poNo);
  await expect(lineRow(page, 1)).toContainText("Complete");

  await press(page, `Lines of GRN ${grnNo}`);
  await expect(page.getByTestId(`receipt-${grnNo}-lines`)).toContainText("100");
  const dialog = await openDialog(page, "Cancel receipt", `Cancel GRN ${grnNo}?`);
  await dialog.getByLabel("Reason").fill("ZZ booked to the wrong PO");
  await closeWith(dialog, "Cancel receipt");

  await expect(page.getByText(/^Cancelled .*ZZ booked to the wrong PO/)).toBeVisible();
  await expect(lineRow(page, 1)).toContainText("Open");
  await expect(page.getByRole("button", { name: "Receive goods" })).toBeVisible();
});

test("cancelling or amending an order line offers to change its board PO", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { mill, supplierMaterialId } = await millGrade(rpc);

  // Amend 700 to 1,400: the board line doubles.
  const amended = await boardJob(rpc, supplierMaterialId);
  const amendPo = await jobBoardPo(rpc, amended.woNo, mill);
  await orderLineAction(page, amended.orderNo, "Amend quantity, date or price…");
  let dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByRole("textbox", { name: "Quantity", exact: true }).fill("1400");
  const label = `PO ${amendPo.poNo} line 1`;
  await expect(dialog.getByLabel(`New quantity for ${label}`)).toHaveValue("700");
  await expect(
    dialog.getByRole("checkbox", { name: new RegExp(`change board ${label}`) }),
  ).toBeChecked();
  await closeWith(dialog, "Save amendment");
  await expect(page.getByText("A PO line was changed with it.")).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo: amendPo.poNo })).lines[0]?.quantity).toBe(700);

  // Cancel the line: its board line goes with it.
  const cancelled = await boardJob(rpc, supplierMaterialId);
  const cancelPo = await jobBoardPo(rpc, cancelled.woNo, mill);
  await orderLineAction(page, cancelled.orderNo, "Cancel line…");
  dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  const box = dialog.getByRole("checkbox", {
    name: new RegExp(`Also cancel board PO ${cancelPo.poNo} line 1`),
  });
  await expect(box).toBeChecked();
  await press(dialog, "Cancel line and PO lines");
  await expect(page.getByText("Line 1 cancelled", { exact: true })).toBeVisible();
  await expect(page.getByText(`Cancelled with it: PO ${cancelPo.poNo} line 1.`)).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo: cancelPo.poNo })).status).toBe("cancelled");

  // Untick it: the line is cancelled and its board stays on order, to come in as free stock.
  const kept = await boardJob(rpc, supplierMaterialId);
  const keptPo = await jobBoardPo(rpc, kept.woNo, mill);
  await orderLineAction(page, kept.orderNo, "Cancel line…");
  dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  await dialog
    .getByRole("checkbox", { name: new RegExp(`Also cancel board PO ${keptPo.poNo} line 1`) })
    .uncheck();
  await press(dialog, "Cancel line", { exact: true });
  await expect(page.getByText("Line 1 cancelled", { exact: true })).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo: keptPo.poNo })).status).not.toBe("cancelled");
});

test("cancelling a job asks what to do with the board on order for it", async ({ page, rpc }) => {
  const { mill, supplierMaterialId } = await millGrade(rpc);
  const job = await boardJob(rpc, supplierMaterialId);
  const po = await jobBoardPo(rpc, job.woNo, mill);

  await page.goto(`/production/${job.woNo}`);
  await press(page, "More actions", { timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Cancel job" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel job ${job.woNo}?` });
  await press(dialog, "Cancel job", { exact: true });
  // Nothing is cancelled until the board on order is decided.
  const onOrder = dialog.getByRole("alert");
  await says(onOrder, "Board is on order for this job", `PO ${po.poNo} line 1: 350 sheets`);
  await closeWith(dialog, "Cancel job and board");
  await expect(page.getByText(`Job ${job.woNo} cancelled`)).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo: po.poNo })).status).toBe("cancelled");
});

/** A bought-in item ordered back-to-back, 250 off: its order and its PO. */
async function backToBack(rpc: Rpc) {
  const { code: customerCode, specNo } = await boughtInItem(rpc, {
    blankWidth16ths: 293,
    blankLength16ths: 736,
    palletQty: 100,
  });
  const supplier = await newSupplier(rpc);
  const order = await rpc.enterBackToBackOrder({
    customerCode,
    supplierCode: supplier.code,
    lines: [{ specNo, quantity: 250, sellPrice: 2, dueOn: businessDaysFromToday(20) }],
  });
  return { orderNo: order.salesOrderNo, poNo: order.purchaseOrder.poNo };
}

test("splits bought-in goods over pallets as they are received", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  const { poNo, orderNo } = await backToBack(rpc);
  const dialog = await openReceipt(page, poNo);
  await press(dialog, "Receive all");
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("250");
  // The line says which order line and customer it is bought for.
  await says(dialog, `Order ${orderNo}/1`, "ZZ Bought In");

  // The breakdown starts as the item's pallet quantity splits the line: 100 to a pallet.
  await expect(dialog.getByTestId("pallet-fill")).toHaveText(
    "Goes in as 2 pallets of 100 and 1 of 50",
  );
  await press(dialog, "Change the pallets of line 1");
  const pallets = dialog.getByRole("group", { name: "Pallets for line 1" });
  const each = (line: number) => pallets.getByLabel(`Qty per pallet, line ${line}`);
  await expect(pallets.getByLabel("No. pallets, line 1")).toHaveValue("2");
  await expect(each(1)).toHaveValue("100");
  await expect(each(2)).toHaveValue("50");

  // It came on two of 90 and the rest: it is not booked until the pallets add up.
  await each(1).fill("90");
  await expect(pallets.getByTestId("pallet-total")).toContainText("230 of 250");
  await expect(pallets.getByText("20 still to put on a pallet")).toBeVisible();
  await press(dialog, "Book receipt");
  await says(dialog.getByRole("alert").filter({ hasText: "Line 1" }), "add up to 230, not 250");
  await each(2).fill("70");
  await says(pallets.getByTestId("pallet-total"), "3 pallets", "250 of 250");
  await closeWith(dialog, "Book receipt");
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible();

  // The receipt made three pallets: 90, 90 and 70.
  const { grnNo } = (await rpc.getPurchaseOrder({ poNo })).receipts[0]!;
  const { palletIds } = (await rpc.getGoodsReceipt({ grnNo })).lines[0]!;
  expect(palletIds).toHaveLength(3);
  await page.goto(`/goods-in/${grnNo}`);
  await expect(page.getByRole("cell", { name: /^#\d+, #\d+, #\d+$/ })).toBeVisible();

  // A load tag for each, one a page; a pallet unticked is left out.
  await page.getByRole("link", { name: "Load tags" }).click();
  await expect(
    page.getByRole("heading", { name: `Load tags for goods received note ${grnNo}` }),
  ).toBeVisible();
  const tags = await downloadPdf(page);
  expect(tags.pages.map((p) => /QUANTITYONPALLET(\d+)/.exec(squashed(p))?.[1])).toEqual([
    "90",
    "90",
    "70",
  ]);
  expect(squashed(tags.pages[0] ?? "")).toContain(squashed("ZZ bought-in tray"));
  expect(tags.text).toMatch(/received/i);
  await page.getByRole("checkbox", { name: new RegExp(`Pallet ${palletIds[2]}`) }).click();
  await expect(page.getByRole("button", { name: "Print 2 tags" })).toBeEnabled();
});

test("receives board as one total, with no pallet breakdown", async ({ page, rpc }) => {
  const { poNo } = await boardPo(rpc, [40]);
  const dialog = await openReceipt(page, poNo);
  await press(dialog, "Receive all");
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("40");
  await expect(dialog.getByRole("button", { name: /Split line \d+ into pallets/ })).toHaveCount(0);
});

test("amending or cancelling a back-to-back line carries to its PO line", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  const { orderNo, poNo } = await backToBack(rpc);
  const label = `PO ${poNo} line 1`;

  // Amend 250 to 400: the PO line is offered at 400, and changes in the same save.
  await orderLineAction(page, orderNo, "Amend quantity, date or price…");
  let dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByRole("textbox", { name: "Quantity", exact: true }).fill("400");
  await expect(dialog.getByLabel(`New quantity for ${label}`)).toHaveValue("400");
  await expect(dialog.getByRole("checkbox", { name: new RegExp(`change ${label}`) })).toBeChecked();
  await closeWith(dialog, "Save amendment");
  await expect(page.getByText("A PO line was changed with it.")).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo })).lines[0]?.quantity).toBe(400);

  // Cancel the line: the PO line goes with it, as the dialog says.
  await pickAction(page, "Actions for line 1", "Cancel line…");
  dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  await says(dialog, `Bought in on ${label}`, "cancelled with the line");
  await press(dialog, "Cancel line and PO lines");
  await expect(page.getByText("Line 1 cancelled", { exact: true })).toBeVisible();
  expect((await rpc.getPurchaseOrder({ poNo })).status).toBe("cancelled");
});
