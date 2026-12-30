import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * The buyer's part of a job (docs/quote-to-invoice-gaps.md, section 3): change and cancel any
 * PO line, cancel a PO, top up a job short of board, see jobs whose spec names no board, order
 * stock sheets, print a PO and record that it was sent, cancel a wrong receipt, and carry an
 * order line's or a job's cancellation, or a line's new quantity, to its board or its
 * back-to-back PO. ZZ data only.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number; readonly lineNo: number }>;
}

async function newSupplier(request: APIRequestContext) {
  const code = testCode(10);
  const name = `ZZ Mill ${code}`;
  await rpc(request, "createSupplier", { code, name });
  return { code, name };
}

/** A ZZ grade the supplier sells at $100/MSF, and a 48" x 96" stock sheet of it. */
async function boardFor(request: APIRequestContext, supplierCode: string) {
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} B`,
    description: "ZZ e2e board",
  });
  const smId = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 1536,
    isStockBoard: true,
  });
  return { materialId: grade.id, supplierMaterialId: smId.id, sheet };
}

/**
 * A job for 700 off on the grade bought from `supplierMaterialId` (two out, so 350 sheets of
 * 37 5/8" x 46"), or on a spec with no board when that is null. Returns its order and job.
 */
async function newJob(request: APIRequestContext, supplierMaterialId: number | null) {
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Buyer ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ buyer carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    ...(supplierMaterialId === null ? {} : { supplierMaterialId }),
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { orderNo: number; worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 700, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  return { orderNo: created.line.orderNo, woNo, specNo: spec.specNo };
}

async function openPo(page: Page, poNo: number) {
  await page.goto(`/purchasing/${poNo}`);
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) })).toBeVisible({
    timeout: 30_000,
  });
}

const lineRow = (page: Page, lineNo: number) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: `Actions for line ${lineNo}` }) });

test("edits and cancels board PO lines, then cancels the whole PO", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const { sheet } = await boardFor(request, supplier.code);
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: supplier.code,
    lines: [
      { partId: sheet.id, quantity: 100 },
      { partId: sheet.id, quantity: 50 },
    ],
  });
  await openPo(page, po.poNo);

  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  let dialog = page.getByRole("dialog", { name: "Edit line 1" });
  await dialog.getByLabel("Sheets").fill("80");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(lineRow(page, 1)).toContainText("/ 80");

  await page.getByRole("button", { name: "Actions for line 2" }).click();
  await page.getByRole("menuitem", { name: "Cancel line" }).click();
  dialog = page.getByRole("dialog", { name: "Cancel line 2?" });
  await dialog.getByRole("button", { name: "Cancel line" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "Cancelled" })).toHaveCount(1);

  await page.getByRole("button", { name: "Cancel PO" }).click();
  dialog = page.getByRole("dialog", { name: `Cancel PO ${po.poNo}?` });
  await dialog.getByRole("button", { name: "Cancel PO" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${po.poNo}`) })).toContainText(
    "Cancelled",
  );
  await expect(page.getByRole("button", { name: "Cancel PO" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Mark as sent" })).toBeHidden();
});

test("tops up a job that is short of board, and lists a job whose item has none", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const supplier = await newSupplier(request);
  const { supplierMaterialId } = await boardFor(request, supplier.code);
  const job = await newJob(request, supplierMaterialId);
  const noBoard = await newJob(request, null);
  await rpc(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: job.woNo, supplierCode: supplier.code, quantity: 100 }],
  });

  await page.goto("/board-to-order");
  const missing = page.getByRole("list", { name: "Jobs with no board on the item" });
  await expect(
    missing.getByRole("listitem").filter({ hasText: `Job ${noBoard.woNo}` }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(missing).toContainText(`Item ${noBoard.specNo}`);

  const card = page
    .getByRole("list", { name: "Board to order" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("checkbox", { name: `Order board for job ${job.woNo}` }) });
  await expect(card).toContainText("Top-up");
  await expect(card.getByTestId(`cover-${job.woNo}`)).toHaveText(
    "Needs 350 sheets, 100 on order: 250 short",
  );
  await expect(card.getByLabel(`Sheets for job ${job.woNo}`)).toHaveValue("250");

  await card.getByRole("checkbox", { name: `Order board for job ${job.woNo}` }).check();
  await page.getByRole("button", { name: "Raise board PO" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Raised:" })).toBeVisible();
  await expect(card).toBeHidden();
});

test("orders stock sheets on a board PO raised by hand", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const { sheet } = await boardFor(request, supplier.code);

  await page.goto("/purchasing");
  await expect(page.getByPlaceholder("Search POs, suppliers…")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "New purchase order" });
  await dialog.getByLabel("Type").click();
  await page.getByRole("option", { name: "Board (stock sheets)" }).click();
  await dialog.getByLabel("Supplier").click();
  await page.getByRole("option", { name: new RegExp(supplier.name) }).click();
  await dialog.getByRole("button", { name: "Raise PO" }).click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);

  await page.getByRole("button", { name: "Add line" }).click();
  dialog = page.getByRole("dialog", { name: "Add line" });
  await dialog.getByLabel("Board").fill(sheet.partNo);
  await dialog.getByRole("button", { name: new RegExp(sheet.partNo) }).click();
  await dialog.getByLabel("Sheets").fill("200");
  await dialog.getByRole("button", { name: "Add line" }).click();
  await expect(dialog).toBeHidden();
  // 200 sheets of 48" x 96" (32 ft²) is 6.4 MSF at the mill's $100.
  await expect(lineRow(page, 1)).toContainText(sheet.partNo);
  await expect(lineRow(page, 1)).toContainText("$640.00");
});

test("prints a PO, marks it sent and shows who raised it", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const { sheet } = await boardFor(request, supplier.code);
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: supplier.code,
    notes: "ZZ deliver to dock 2",
    lines: [{ partId: sheet.id, quantity: 120 }],
  });
  await openPo(page, po.poNo);
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${po.poNo}`) })).toContainText(
    "Not sent",
  );
  await expect(page.getByText("Raised by")).toBeVisible();

  await page.getByRole("link", { name: "Print", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/purchasing/${po.poNo}/print$`));
  const { text } = await downloadPdf(page);
  expect(text).toContain(`Please quote PO ${po.poNo} on`);
  expect(text).toContain(supplier.name);
  expect(text).toContain("120 sheets");
  expect(text).toContain("ZZ deliver to dock 2");

  await page.getByRole("button", { name: "Mark as sent" }).click();
  const dialog = page.getByRole("dialog", { name: `Mark PO ${po.poNo} as sent` });
  await dialog.getByLabel("To").fill("orders@zz.example");
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Mark as sent again" })).toBeVisible();

  await openPo(page, po.poNo);
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${po.poNo}`) })).toContainText(
    "Sent",
  );
  await expect(page.getByRole("list", { name: "Sends" })).toContainText(
    "Email to orders@zz.example",
  );
});

test("cancels a goods receipt booked by mistake", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const { sheet } = await boardFor(request, supplier.code);
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: supplier.code,
    lines: [{ partId: sheet.id, quantity: 100 }],
  });
  const grn = await rpc<{ grnNo: number }>(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 100 }],
  });
  await openPo(page, po.poNo);
  await expect(lineRow(page, 1)).toContainText("Complete");

  await page.getByRole("button", { name: new RegExp(`GRN\\s*${grn.grnNo}`) }).click();
  await page.getByRole("button", { name: "Cancel receipt" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel GRN ${grn.grnNo}?` });
  await dialog.getByLabel("Reason").fill("ZZ booked to the wrong PO");
  await dialog.getByRole("button", { name: "Cancel receipt" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText(/cancelled .*ZZ booked to the wrong PO/)).toBeVisible();
  await expect(lineRow(page, 1)).toContainText("Open");
  await expect(page.getByRole("button", { name: "Receive goods" })).toBeVisible();
});

test("cancelling or amending an order line offers to change its board PO", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const supplier = await newSupplier(request);
  const { supplierMaterialId } = await boardFor(request, supplier.code);

  // Amend 700 to 1,400: the board line doubles.
  const amended = await newJob(request, supplierMaterialId);
  const [amendPo] = await rpc<ReadonlyArray<Po>>(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: amended.woNo, supplierCode: supplier.code, quantity: 350 }],
  });
  await page.goto(`/orders/${amended.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
  let dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByRole("textbox", { name: "Quantity", exact: true }).fill("1400");
  const label = `PO ${amendPo!.poNo} line 1`;
  await expect(dialog.getByLabel(`New quantity for ${label}`)).toHaveValue("700");
  await expect(
    dialog.getByRole("checkbox", { name: new RegExp(`change board ${label}`) }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Save amendment" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("A PO line was changed with it.")).toBeVisible();
  const afterAmend = await rpc<{ lines: ReadonlyArray<{ quantity: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo: amendPo!.poNo },
  );
  expect(afterAmend.lines[0]!.quantity).toBe(700);

  // Cancel the line: its board line goes with it.
  const cancelled = await newJob(request, supplierMaterialId);
  const [cancelPo] = await rpc<ReadonlyArray<Po>>(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: cancelled.woNo, supplierCode: supplier.code, quantity: 350 }],
  });
  await page.goto(`/orders/${cancelled.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Cancel line…" }).click();
  dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  const box = dialog.getByRole("checkbox", {
    name: new RegExp(`Also cancel board PO ${cancelPo!.poNo} line 1`),
  });
  await expect(box).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel line and PO lines" }).click();
  await expect(page.getByText("Line 1 cancelled", { exact: true })).toBeVisible();
  await expect(page.getByText(`Cancelled with it: PO ${cancelPo!.poNo} line 1.`)).toBeVisible();
  const afterCancel = await rpc<{ status: string }>(request, "getPurchaseOrder", {
    poNo: cancelPo!.poNo,
  });
  expect(afterCancel.status).toBe("cancelled");

  // Untick it: the line is cancelled and its board stays on order, to come in as free stock.
  const kept = await newJob(request, supplierMaterialId);
  const [keptPo] = await rpc<ReadonlyArray<Po>>(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: kept.woNo, supplierCode: supplier.code, quantity: 350 }],
  });
  await page.goto(`/orders/${kept.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Cancel line…" }).click();
  dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  await dialog
    .getByRole("checkbox", { name: new RegExp(`Also cancel board PO ${keptPo!.poNo} line 1`) })
    .uncheck();
  await dialog.getByRole("button", { name: "Cancel line", exact: true }).click();
  await expect(page.getByText("Line 1 cancelled", { exact: true })).toBeVisible();
  const afterKeep = await rpc<{ status: string }>(request, "getPurchaseOrder", {
    poNo: keptPo!.poNo,
  });
  expect(afterKeep.status).not.toBe("cancelled");
});

test("cancelling a job asks what to do with the board on order for it", async ({
  page,
  request,
}) => {
  const supplier = await newSupplier(request);
  const { supplierMaterialId } = await boardFor(request, supplier.code);
  const job = await newJob(request, supplierMaterialId);
  const [po] = await rpc<ReadonlyArray<Po>>(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: job.woNo, supplierCode: supplier.code, quantity: 350 }],
  });

  await page.goto(`/production/${job.woNo}`);
  await page.getByRole("button", { name: "More actions" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Cancel job" }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel job ${job.woNo}?` });
  await dialog.getByRole("button", { name: "Cancel job", exact: true }).click();
  // Nothing is cancelled until the board on order is decided.
  const onOrder = dialog.getByRole("alert");
  await expect(onOrder).toContainText("Board is on order for this job");
  await expect(onOrder).toContainText(`PO ${po!.poNo} line 1: 350 sheets`);
  await dialog.getByRole("button", { name: "Cancel job and board" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Job ${job.woNo} cancelled`)).toBeVisible();
  const after = await rpc<{ status: string }>(request, "getPurchaseOrder", { poNo: po!.poNo });
  expect(after.status).toBe("cancelled");
});

/** A bought-in item ordered back-to-back, 250 off: its order and its PO. */
async function backToBack(request: APIRequestContext) {
  const customer = testCode(10);
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Bought In ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ bought-in tray",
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
  const supplier = await newSupplier(request);
  const order = await rpc<{ salesOrderNo: number; purchaseOrder: { poNo: number } }>(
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
  return { orderNo: order.salesOrderNo, poNo: order.purchaseOrder.poNo };
}

test("splits bought-in goods over pallets as they are received", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { poNo, orderNo } = await backToBack(request);
  await openPo(page, poNo);
  await page.getByRole("button", { name: "Receive goods" }).click();
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await dialog.getByRole("button", { name: "Receive all" }).click();
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("250");
  // The line says which order line and customer it is bought for.
  await expect(dialog).toContainText(`Order ${orderNo}/1`);
  await expect(dialog).toContainText("ZZ Bought In");

  // The breakdown starts as the item's pallet quantity splits the line: 100 to a pallet.
  await expect(dialog.getByTestId("pallet-fill")).toHaveText(
    "Goes in as 2 pallets of 100 and 1 of 50",
  );
  await dialog.getByRole("button", { name: "Change the pallets of line 1" }).click();
  const pallets = dialog.getByRole("group", { name: "Pallets for line 1" });
  await expect(pallets.getByLabel("No. pallets, line 1")).toHaveValue("2");
  await expect(pallets.getByLabel("Qty per pallet, line 1")).toHaveValue("100");
  await expect(pallets.getByLabel("Qty per pallet, line 2")).toHaveValue("50");

  // It came on two of 90 and the rest: it is not booked until the pallets add up.
  await pallets.getByLabel("Qty per pallet, line 1").fill("90");
  await expect(pallets.getByTestId("pallet-total")).toContainText("230 of 250");
  await expect(pallets.getByText("20 still to put on a pallet")).toBeVisible();
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Line 1" })).toContainText(
    "add up to 230, not 250",
  );
  await pallets.getByLabel("Qty per pallet, line 2").fill("70");
  await expect(pallets.getByTestId("pallet-total")).toContainText("3 pallets");
  await expect(pallets.getByTestId("pallet-total")).toContainText("250 of 250");
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(/^Goods received · GRN \d+$/)).toBeVisible();

  // The receipt made three pallets: 90, 90 and 70.
  const po = await rpc<{ receipts: ReadonlyArray<{ grnNo: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  const grnNo = po.receipts[0]!.grnNo;
  const grn = await rpc<{ lines: ReadonlyArray<{ palletIds: ReadonlyArray<number> }> }>(
    request,
    "getGoodsReceipt",
    { grnNo },
  );
  expect(grn.lines[0]!.palletIds).toHaveLength(3);
  await page.goto(`/goods-in/${grnNo}`);
  await expect(page.getByRole("cell", { name: /^#\d+, #\d+, #\d+$/ })).toBeVisible({
    timeout: 30_000,
  });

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
  await page
    .getByRole("checkbox", { name: new RegExp(`Pallet ${grn.lines[0]!.palletIds[2]}`) })
    .click();
  await expect(page.getByRole("button", { name: "Print 2 tags" })).toBeEnabled();
});

test("receives board as one total, with no pallet breakdown", async ({ page, request }) => {
  const supplier = await newSupplier(request);
  const { sheet } = await boardFor(request, supplier.code);
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: supplier.code,
    lines: [{ partId: sheet.id, quantity: 40, dueOn: businessDaysFromToday(5) }],
  });
  await openPo(page, po.poNo);
  await page.getByRole("button", { name: "Receive goods" }).click();
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await dialog.getByRole("button", { name: "Receive all" }).click();
  await expect(dialog.getByLabel("Quantity received for line 1")).toHaveValue("40");
  await expect(dialog.getByRole("button", { name: /Split line \d+ into pallets/ })).toHaveCount(0);
});

test("amending or cancelling a back-to-back line carries to its PO line", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { orderNo, poNo } = await backToBack(request);
  const label = `PO ${poNo} line 1`;

  // Amend 250 to 400: the PO line is offered at 400, and changes in the same save.
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
  let dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByRole("textbox", { name: "Quantity", exact: true }).fill("400");
  await expect(dialog.getByLabel(`New quantity for ${label}`)).toHaveValue("400");
  await expect(dialog.getByRole("checkbox", { name: new RegExp(`change ${label}`) })).toBeChecked();
  await dialog.getByRole("button", { name: "Save amendment" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("A PO line was changed with it.")).toBeVisible();
  const amended = await rpc<{ lines: ReadonlyArray<{ quantity: number }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  expect(amended.lines[0]!.quantity).toBe(400);

  // Cancel the line: the PO line goes with it, as the dialog says.
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Cancel line…" }).click();
  dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  await expect(dialog).toContainText(`Bought in on ${label}`);
  await expect(dialog).toContainText("cancelled with the line");
  await dialog.getByRole("button", { name: "Cancel line and PO lines" }).click();
  await expect(page.getByText("Line 1 cancelled", { exact: true })).toBeVisible();
  const cancelled = await rpc<{ status: string }>(request, "getPurchaseOrder", { poNo });
  expect(cancelled.status).toBe("cancelled");
});
