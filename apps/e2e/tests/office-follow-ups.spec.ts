import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * What the order desk follows up on by hand: a BOL typed wrong, an account let through on
 * credit, a pickup nobody came for, goods a supplier sent straight to the customer, a supplier's
 * new date, a late line with nobody on it, a customer to tell before their goods leave, and the
 * tag of a pallet no job made. Every record is a made-up ZZ one.
 */

/** Another screen's change, or a first load, can take a moment. */
const SEEN = { timeout: 30_000 };

/** A 1x1 PNG. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A job's stock booked and ready to ship: the order line. */
async function readyLine(request: APIRequestContext, quantity: number) {
  const job = await newJob(request);
  await rpc(request, "bookToStock", { woNo: job.woNo, quantity });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: job.code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  return { ...job, salesOrderLineId: line.salesOrderLineId };
}

const ship = (
  request: APIRequestContext,
  ready: { readonly code: string; readonly salesOrderLineId: number },
  quantity: number,
  more: Record<string, unknown> = {},
) =>
  rpc<{ despatchNo: number; invoiceNo: number }>(request, "createDespatch", {
    customerCode: ready.code,
    lines: [{ salesOrderLineId: ready.salesOrderLineId, quantity }],
    ...more,
  });

test("a BOL's pallets, weight and notes are corrected without cancelling it", async ({
  page,
  request,
}) => {
  const ready = await readyLine(request, 250);
  const { despatchNo } = await ship(request, ready, 250, { palletCount: 1, grossWeight: 400 });

  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: "Correct BOL" }).click(SEEN);
  const dialog = page.getByRole("dialog", { name: `Correct BOL ${despatchNo}` });
  await dialog.getByLabel("Pallets", { exact: true }).fill("3");
  await dialog.getByLabel("Gross weight (lb)").fill("642");
  await dialog.getByLabel("Notes on the BOL").fill("ZZ use dock 4");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("642 lb")).toBeVisible(SEEN);
  await expect(page.getByText("ZZ use dock 4")).toBeVisible();
  // What was not touched stands, and the BOL is still the same one.
  const after = await rpc<{ status: string; palletCount: number; totalQuantity: number }>(
    request,
    "getDespatch",
    { despatchNo },
  );
  expect(after).toMatchObject({ status: "confirmed", palletCount: 3, totalQuantity: 250 });
});

test("an account on stop ships from the Shipping screen once a credit override lets it", async ({
  page,
  request,
}) => {
  const { code } = await readyLine(request, 250);
  await rpc(request, "updateCustomer", { code, creditStatus: "on_stop" });
  await rpc(request, "createCreditOverride", {
    customerCode: code,
    kind: "despatch",
    reason: `ZZ paid ${code}`,
  });

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("Let through by", SEEN);
  await row.getByRole("checkbox", { name: /Select line/ }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  await expect(page.getByRole("dialog", { name: "Create BOL" })).toBeVisible();
});

test("a customer's usual carrier and third-party billing fill in on a new BOL", async ({
  page,
  request,
}) => {
  const { code, orderNo } = await readyLine(request, 250);
  await rpc(request, "updateCustomer", {
    code,
    deliveryMethod: "carrier",
    carrierName: "ZZ Freightways",
    freightBillTo: "ZZ Freight Payers, acct 9",
    freightClass: "70",
  });

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page
    .getByRole("row")
    .filter({ hasText: code })
    .getByRole("checkbox", { name: /Select line/ })
    .check(SEEN);
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog.getByRole("textbox", { name: "Carrier", exact: true })).toHaveValue(
    "ZZ Freightways",
    SEEN,
  );
  await expect(dialog.getByLabel("Freight class")).toHaveValue("70");
  await expect(dialog.getByLabel("Bill freight to")).toHaveValue("ZZ Freight Payers, acct 9");
  // Typed over, only this BOL changes.
  await dialog.getByLabel("Freight class").fill("85");
  await restFollows(dialog, `${orderNo}/1`);
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden(SEEN);
  const [despatch] = await rpc<ReadonlyArray<{ despatchNo: number }>>(request, "listDespatches", {
    customerCode: code,
  });
  if (!despatch) throw new Error("no shipment was made");
  expect(await rpc(request, "getDespatch", { despatchNo: despatch.despatchNo })).toMatchObject({
    haulier: "ZZ Freightways",
    freightBillTo: "ZZ Freight Payers, acct 9",
    freightClass: "85",
  });
});

test("a pickup that is ready is listed with its wait until the customer collects", async ({
  page,
  request,
}) => {
  const ready = await readyLine(request, 250);
  const { despatchNo } = await ship(request, ready, 250, { deliveryMethod: "pickup" });
  await rpc(request, "setReadyForPickup", { despatchNo, ready: true });

  await page.goto(`/despatches?customer=${ready.code}&pickup=waiting`);
  await expect(page.getByRole("columnheader", { name: "Waiting" })).toBeVisible(SEEN);
  await expect(page.getByRole("row").filter({ hasText: String(despatchNo) })).toContainText(
    "Today",
  );
  await rpc(request, "setReadyForPickup", { despatchNo, ready: false });
  await expect(page.getByText("No BOLs match.")).toBeVisible(SEEN);
});

test("the customer's status page shows the carrier, its PRO number and the signed proof", async ({
  page,
  request,
  browser,
}) => {
  const ready = await readyLine(request, 250);
  const { despatchNo } = await ship(request, ready, 250, {
    deliveryMethod: "carrier",
    haulier: "ZZ Freightways",
    proNumber: "ZZ-PRO-88",
  });
  const { token } = await rpc<{ token: string }>(request, "createStatusLink", {
    orderNo: ready.orderNo,
  });

  await page.goto(`/despatches/${despatchNo}`);
  const tick = page.getByRole("checkbox", {
    name: "The customer can open it from their order-status page",
  });
  await expect(tick).toBeChecked(SEEN);
  await page.getByLabel("Proof of delivery file").setInputFiles({
    name: "zz-signed-bol.png",
    mimeType: "image/png",
    buffer: PIXEL_PNG,
  });
  await expect(page.getByText("zz-signed-bol.png")).toBeVisible(SEEN);

  const baseURL = test.info().project.use.baseURL;
  const customer = await browser.newContext(baseURL ? { baseURL } : {});
  try {
    const view = await customer.newPage();
    await view.goto(`/s/${token}`);
    const order = view.getByRole("region", { name: `Order ${ready.orderNo}` });
    await expect(order).toContainText("ZZ Freightways", SEEN);
    await expect(order).toContainText("ZZ-PRO-88");
    const proof = order.getByRole("link", { name: /proof of delivery/i });
    await expect(proof).toBeVisible();

    // Unticked, it is ours alone again.
    await tick.click();
    await expect(tick).not.toBeChecked(SEEN);
    await expect(async () => {
      await view.reload();
      await expect(order).toContainText("ZZ-PRO-88", { timeout: 10_000 });
      await expect(proof).toHaveCount(0, { timeout: 1_000 });
    }).toPass(SEEN);
  } finally {
    await customer.close();
  }
});

/** An order for 250 and the back-to-back PO for it, delivered straight to the customer unless said. */
async function boughtForOrder(
  request: APIRequestContext,
  {
    dueOn = businessDaysFromToday(20),
    requiredBy = businessDaysFromToday(15),
    deliverTo = "customer",
  }: { dueOn?: string; requiredBy?: string; deliverTo?: "customer" | "company" } = {},
) {
  const code = testCode();
  const supplierCode = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Direct ${code}` });
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ mailer",
    // Bought, so nobody makes it: its order lines raise no job.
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
    dueOn: businessDaysFromToday(20),
  });
  const order = await rpc<{ salesOrderNo: number; purchaseOrder: { poNo: number } }>(
    request,
    "enterBackToBackOrder",
    {
      customerCode: code,
      supplierCode,
      deliverTo,
      lines: [
        {
          specNo: spec.specNo,
          quantity: 250,
          sellPrice: 2,
          supplierPrice: 0.8,
          dueOn,
          requiredBy,
        },
      ],
    },
  );
  return {
    code,
    supplierCode,
    orderNo: order.salesOrderNo,
    poNo: order.purchaseOrder.poNo,
  };
}

test("goods a supplier took to the customer are received from their BOL, with no stock", async ({
  page,
  request,
}) => {
  const { code, poNo } = await boughtForOrder(request);
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the drop-shipped line is not ready to ship");
  const { despatchNo } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    supplierHasOrder: true,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250, dropShip: true }],
  });

  await page.goto(`/despatches/${despatchNo}`);
  await page.getByRole("button", { name: `Receive PO ${poNo}` }).click(SEEN);
  const dialog = page.getByRole("dialog", { name: "Receive goods" });
  await expect(
    dialog.getByRole("checkbox", { name: /Delivered straight to the customer/ }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Receive all" }).click();
  await dialog.getByRole("button", { name: "Book receipt" }).click();
  await expect(dialog).toBeHidden(SEEN);
  // The PO is closed, so the BOL asks for nothing more.
  await expect(page.getByRole("region", { name: "Shipped by the supplier" })).toHaveCount(0, SEEN);
  const po = await rpc<{ status: string }>(request, "getPurchaseOrder", { poNo });
  expect(po.status).toBe("complete");
});

test("the order desk cancels a receipt of goods the customer never got, saying why", async ({
  browser,
  request,
}) => {
  const receive = async (deliverTo: "customer" | "company") => {
    const { poNo } = await boughtForOrder(request, { deliverTo });
    const po = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getPurchaseOrder", {
      poNo,
    });
    const { grnNo } = await rpc<{ grnNo: number }>(request, "receiveGoods", {
      poNo,
      ...(deliverTo === "customer" ? { directToCustomer: true } : {}),
      lines: [{ poLineId: po.lines[0]!.id, quantity: 250 }],
    });
    return { poNo, grnNo };
  };
  const direct = await receive("customer");
  const dock = await receive("company");
  const page = await pageAs(browser, ["orderdesk"]);

  // Goods that came here aren't theirs to cancel: the receipt opens, without the button.
  const title = (grnNo: number) =>
    page.getByRole("heading", { name: `Goods received note ${grnNo}` });
  const cancel = page.getByRole("button", { name: "Cancel receipt" });
  await page.goto(`/goods-in/${dock.grnNo}`);
  await expect(title(dock.grnNo)).toBeVisible(SEEN);
  await expect(page.getByText("Nothing from this receipt has gone back")).toBeVisible(SEEN);
  await expect(cancel).toHaveCount(0);

  await page.goto(`/purchasing/${direct.poNo}`);
  await cancel.click(SEEN);
  const dialog = page.getByRole("dialog", { name: `Cancel GRN ${direct.grnNo}?` });
  const confirm = dialog.getByRole("button", { name: "Cancel receipt" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Reason").fill("ZZ the truck never came");
  await confirm.click();
  await expect(dialog).toBeHidden(SEEN);
  await expect(page.getByText(/^Cancelled .*: ZZ the truck never came/)).toBeVisible(SEEN);
  await page.context().close();
});

test("a supplier's new date takes a line off the overdue chase list", async ({ page, request }) => {
  const { poNo, supplierCode } = await boughtForOrder(request, {
    requiredBy: "2026-01-05",
    deliverTo: "company",
  });
  const later = businessDaysFromToday(15);

  await page.goto(`/purchasing/chase?supplier=${supplierCode}&days=0`);
  await page.getByRole("button", { name: `New date for PO ${poNo}/1` }).click(SEEN);
  const dialog = page.getByRole("dialog", { name: `Change ETA: PO ${poNo}/1` });
  await dialog.getByLabel("Expected on").fill(later);
  await dialog.getByLabel("Note").fill("ZZ mill down");
  await dialog.getByRole("button", { name: "Save ETA" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Nothing to chase/)).toBeVisible(SEEN);
});

test("a late line with no job gets a next step and an owner on the At risk panel", async ({
  page,
  request,
}) => {
  // Promised long ago and still not here, so it heads the list whatever else is late.
  const { orderNo, poNo } = await boughtForOrder(request, { dueOn: "2001-02-05" });
  const order = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getSalesOrder", {
    orderNo,
  });
  await rpc(request, "amendOrderLine", {
    lineId: order.lines[0]?.id,
    dueOn: "2001-02-09",
    dueReason: "board",
  });

  await page.goto("/");
  // Past its date, it is among the late jobs too, with the PO it waits for.
  await expect(
    page
      .getByRole("table", { name: "Already late" })
      .getByRole("row")
      .filter({ hasText: `${orderNo}/1` }),
  ).toContainText(`PO ${poNo}`, SEEN);
  const list = page.getByRole("table", { name: "Later than promised" });
  const row = list.getByRole("row").filter({ hasText: `${orderNo}/1` });
  await expect(row).toContainText("No job", SEEN);
  await expect(row).toContainText(shownDate("2001-02-09"));
  await row.getByRole("button", { name: `Next step for ${orderNo}/1` }).click();
  const dialog = page.getByRole("dialog", { name: "Next step" });
  await dialog.getByLabel("Next step").fill("ZZ ask for a firm date");
  await dialog.getByRole("button", { name: "Save next step" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("ZZ ask for a firm date", SEEN);
});

test("a customer who must be told first stops the BOL, and the driver's note never prints", async ({
  page,
  request,
}) => {
  const { code, orderNo } = await readyLine(request, 250);
  await page.goto(`/customers/${code}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click(SEEN);
  const account = page.getByRole("dialog", { name: /^Edit ZZ Print/ });
  await account.getByRole("checkbox", { name: "Notify before shipping" }).check();
  await account.getByLabel("Driver only").fill("ZZ gate code 4417");
  await account.getByRole("button", { name: "Save", exact: true }).click();
  await expect(account).toBeHidden(SEEN);

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("Notify first", SEEN);
  await row.getByRole("checkbox", { name: /Select line/ }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog.getByLabel("Driver only")).toHaveValue("ZZ gate code 4417", SEEN);
  // How the line sits on its pallets: two sizes.
  const sizes = [
    ["2", "100"],
    ["1", "50"],
  ] as const;
  for (const [i, [pallets, quantity]] of sizes.entries()) {
    await dialog.getByRole("button", { name: "Pallet breakdown" }).click();
    await dialog.getByLabel(`Pallets in group ${i + 1}`).fill(pallets);
    await dialog.getByLabel(`Quantity per pallet in group ${i + 1}`).fill(quantity);
  }

  await restFollows(dialog, `${orderNo}/1`);
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Tell the customer before this ships");
  await dialog.getByRole("checkbox", { name: "Customer told" }).check();
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden(SEEN);

  const [despatch] = await rpc<ReadonlyArray<{ despatchNo: number }>>(request, "listDespatches", {
    customerCode: code,
  });
  if (!despatch) throw new Error("no shipment was made");
  await page.goto(`/despatches/${despatch.despatchNo}`);
  await expect(page.getByText("Driver only (not printed)")).toBeVisible(SEEN);
  await expect(page.getByText("ZZ gate code 4417")).toBeVisible();
  await expect(page.getByText("Customer told")).toBeVisible();
  await page.goto(`/despatches/${despatch.despatchNo}/print`);
  const { text } = await downloadPdf(page);
  expect(text).toContain("Pallets: 2 × 100, 1 × 50");
  expect(text).not.toContain("4417");
});

test("a pallet no job made gets a load tag, and one typed by hand", async ({ page, request }) => {
  const { poNo, code } = await boughtForOrder(request, { deliverTo: "company" });
  const po = await rpc<{ lines: ReadonlyArray<{ id: number }> }>(request, "getPurchaseOrder", {
    poNo,
  });
  const receipt = await rpc<{ lines: ReadonlyArray<{ palletIds: ReadonlyArray<number> }> }>(
    request,
    "receiveGoods",
    { poNo, lines: [{ poLineId: po.lines[0]?.id, quantity: 250 }] },
  );

  await page.goto(`/stock/load-tags?pallets=${receipt.lines[0]?.palletIds[0]}`);
  await page.getByRole("checkbox", { name: "Barcode" }).check(SEEN);
  await expect(page.getByRole("button", { name: "Print 1 tag" })).toBeVisible(SEEN);
  const tag = (await downloadPdf(page)).text;
  expect(tag).toContain(`ZZ Direct ${code}`);
  expect(tag).toContain("250");

  await page.getByRole("link", { name: "Type a tag by hand" }).click();
  await expect(page.getByText("Enter the item or its description.")).toBeVisible(SEEN);
  await page.getByLabel("Customer", { exact: true }).fill("ZZ Walk In");
  await page.getByLabel("Item", { exact: true }).fill("ZZ-LOOSE-1");
  await page.getByLabel("Quantity on each pallet").fill("320");
  await page.getByLabel("Pallets", { exact: true }).fill("2");
  await expect(page.getByRole("button", { name: "Print 2 tags" })).toBeVisible(SEEN);
  const typed = await downloadPdf(page);
  expect(typed.pages).toHaveLength(2);
  expect(typed.text).toContain("ZZ Walk In");
  expect(typed.text).toContain("ZZ-LOOSE-1");
});
