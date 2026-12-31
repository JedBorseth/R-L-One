import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = (prefix: string) =>
  `ZZ${prefix}${Date.now().toString(36).slice(-3)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

/** Calls one RPC the way the web app does (JSON over POST /rpc) and returns its value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  expect(response.status(), await response.text()).toBe(200);
  const [message] = (await response.json()) as Array<{
    exit: { _tag: string; value: A; cause?: unknown };
  }>;
  expect(message?.exit._tag, JSON.stringify(message)).toBe("Success");
  return message?.exit.value as A;
}

/** Opens "New PO" on the purchase orders page and raises the header. */
async function raisePo(
  page: Page,
  options: {
    type?: RegExp;
    supplierName: string;
    rate?: string;
    salesOrder?: string;
    orderDate?: string;
  },
) {
  await page.goto("/purchasing");
  // The list renders in the browser only: once it shows, the page is interactive.
  await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "New PO", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New purchase order" });
  await expect(dialog).toBeVisible();
  if (options.type) {
    await dialog.getByLabel("Type").click();
    await page.getByRole("option", { name: options.type }).click();
  }
  await dialog.getByLabel("Supplier").click();
  await page.getByRole("option", { name: new RegExp(options.supplierName) }).click();
  if (options.rate) await dialog.getByLabel(/Exchange rate/).fill(options.rate);
  if (options.salesOrder) await dialog.getByLabel("Sales order").fill(options.salesOrder);
  if (options.orderDate) await dialog.getByLabel("Order date").fill(options.orderDate);
  await dialog.getByRole("button", { name: "Raise PO" }).click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  await expect(page.getByRole("heading", { name: /^PO \d+/ })).toBeVisible();
}

test("raises a sundry PO on screen, codes its lines and prices them locally", async ({
  page,
  request,
}) => {
  const code = testCode("S");
  const name = `ZZ Import Sundries ${code}`;
  await rpc(request, "createSupplier", { code, name, currencyCode: "USD" });
  await rpc(request, "updateSupplier", { code, defaultNominal: "5100-ZZ" });

  // Keyed after the event: the PO carries the day the order was placed.
  await raisePo(page, { supplierName: name, rate: "1.25", orderDate: "2026-11-02" });
  await expect(page.getByText("1.25 CAD per USD")).toBeVisible();
  await expect(page.getByText("Ordered 11/02/26")).toBeVisible();

  await page.getByRole("button", { name: "Add line" }).click();
  let dialog = page.getByRole("dialog", { name: "Add line" });
  await dialog.getByLabel("Description").fill("ZZ safety gloves");
  await dialog.getByLabel("Quantity").fill("10");
  // Its two boxes are linked at the PO's rate: typing in either fills in the other.
  const price = dialog.getByLabel(/^Price/);
  const inCad = dialog.getByLabel("The same price in C$");
  await inCad.fill("6.25");
  await expect(price).toHaveValue("5.00");
  await price.fill("4");
  await expect(inCad).toHaveValue("5.00");
  await dialog.getByLabel("Department").fill("PROD");
  await dialog.getByRole("button", { name: "Add line" }).click();
  await expect(dialog).toBeHidden();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  // Not its row in the supplier follow-ups, there once it is completed short.
  const row = page
    .getByRole("row")
    .filter({ hasText: "ZZ safety gloves", hasNotText: "Ask supplier to send the rest" });
  // The nominal defaults to the supplier's default nominal code.
  await expect(row).toContainText("PROD / — / 5100-ZZ");
  await expect(row).toContainText("$40.00 USD ($50.00 CAD)");

  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  dialog = page.getByRole("dialog", { name: "Edit line 1" });
  await dialog.getByLabel("Quantity").fill("1,200");
  await dialog.getByLabel("Cost centre").fill("CC9");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("/ 1,200");
  await expect(row).toContainText("PROD / CC9 / 5100-ZZ");
  await expect(row).toContainText("$6,000.00 CAD");

  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Complete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Complete line" }).click();
  await expect(row).toContainText("Complete");
});

test("ties a sundry PO to the sales order it is bought for", async ({ page, request }) => {
  test.setTimeout(90_000);
  const customer = testCode("C");
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Sundry Buyer ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ bought-in tray",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 64,
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 100,
    price: 2,
    dueOn: businessDaysFromToday(15),
  });
  const supplier = testCode("S");
  const name = `ZZ Packing Supplies ${supplier}`;
  await rpc(request, "createSupplier", { code: supplier, name });

  // The old system's Manual Order box: the order is named as the PO is raised.
  await raisePo(page, { supplierName: name, salesOrder: String(order.orderNo) });
  const poNo = Number(page.url().split("/").pop());
  const orderLink = page.locator(`a[href="/orders/${order.orderNo}"]`);
  await expect(page.getByText("Sales order", { exact: true })).toBeVisible();
  await expect(orderLink.first()).toBeVisible();

  await page.getByRole("button", { name: "Add line" }).click();
  const line = page.getByRole("dialog", { name: "Add line" });
  await line.getByLabel("Description").fill("ZZ corner protectors");
  await line.getByLabel("Quantity").fill("20");
  await line.getByLabel(/^Price/).fill("1.5");
  await line.getByRole("button", { name: "Add line" }).click();
  await expect(line).toBeHidden();

  // The order lists what was bought for it.
  await page.goto(`/orders/${order.orderNo}`);
  const bought = page.getByTestId("order-purchase-lines");
  await expect(bought).toContainText(`PO ${poNo}`, { timeout: 30_000 });
  await expect(bought).toContainText("ZZ corner protectors");

  // Edit checks the order exists, and blank takes the PO off it.
  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  const edit = page.getByRole("dialog", { name: `Edit PO ${poNo}` });
  await expect(edit.getByLabel("Sales order")).toHaveValue(String(order.orderNo));
  await edit.getByLabel("Sales order").fill("999999999");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit.getByRole("alert")).toContainText("999999999 was not found");
  await edit.getByLabel("Sales order").fill("");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("Sales order", { exact: true })).toHaveCount(0);
  await expect(orderLink).toHaveCount(0);
});

test("puts standard notes on a new PO and an existing one, and prints them", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const supplier = testCode("N");
  const name = `ZZ Notes Supplier ${supplier}`;
  await rpc(request, "createSupplier", { code: supplier, name });
  const pallets = testCode("A");
  const partials = testCode("B");
  await rpc(request, "upsertReferenceCode", {
    kind: "standard_po_note",
    code: pallets,
    description: "ZZ deliver on 48 x 40 pallets\nZZ call before delivery",
  });
  await rpc(request, "upsertReferenceCode", {
    kind: "standard_po_note",
    code: partials,
    description: "ZZ no partial shipments",
  });
  try {
    await page.goto("/purchasing");
    await expect(page.getByPlaceholder("Search PO, supplier, job, grade, size…")).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "New PO", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New purchase order" });
    await dialog.getByLabel("Supplier").click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
    // A standard note goes after what is already typed, on its own line.
    await dialog.getByLabel("Notes").fill("ZZ typed first");
    await dialog.getByRole("button", { name: "Add standard note" }).click();
    await page.getByRole("menuitem", { name: new RegExp(pallets) }).click();
    await expect(dialog.getByLabel("Notes")).toHaveValue(
      "ZZ typed first\nZZ deliver on 48 x 40 pallets\nZZ call before delivery",
    );
    await dialog.getByRole("button", { name: "Raise PO" }).click();
    await expect(page).toHaveURL(/\/purchasing\/\d+$/);
    const poNo = Number(page.url().split("/").pop());

    // Another, on the PO once raised.
    await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
    const edit = page.getByRole("dialog", { name: `Edit PO ${poNo}` });
    await edit.getByRole("button", { name: "Add standard note" }).click();
    await page.getByRole("menuitem", { name: new RegExp(partials) }).click();
    await expect(edit.getByLabel("Notes")).toHaveValue(
      /ZZ call before delivery\nZZ no partial shipments$/,
    );
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toBeHidden();

    // The PO keeps the text, and prints it.
    await page.goto(`/purchasing/${poNo}/print`);
    const document = (await downloadPdf(page)).text;
    expect(document).toContain("ZZ typed first");
    expect(document).toContain("ZZ deliver on 48 x 40 pallets");
    expect(document).toContain("ZZ no partial shipments");
  } finally {
    // Codes are never deleted: retire these, so other tests' menus do not fill with them.
    for (const code of [pallets, partials]) {
      await rpc(request, "setReferenceCodeActive", {
        kind: "standard_po_note",
        code,
        active: false,
      });
    }
  }
});

test("prices a bought-in product for a supplier and orders it on a stocked-product PO", async ({
  page,
  request,
}) => {
  const customer = testCode("C");
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Bought In ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ bought-in tray",
    length16ths: 192,
    width16ths: 160,
    depth16ths: 64,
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
  const partNo = spec.specNo;

  const supplier = testCode("S");
  const name = `ZZ Tray Maker ${supplier}`;
  await rpc(request, "createSupplier", { code: supplier, name });

  // A price on file for the product, entered on the supplier's page.
  await page.goto(`/suppliers/${supplier}`);
  await page.getByRole("tab", { name: "Product prices" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add price" }).click();
  let dialog = page.getByRole("dialog", { name: "Add product price" });
  await dialog.getByLabel("Product").fill(partNo);
  await dialog.getByRole("button", { name: new RegExp(partNo.replace(".", "\\.")) }).click();
  await dialog.getByLabel(/^Price/).fill("0.85");
  await dialog.getByLabel("Pack size").fill("25");
  await dialog.getByLabel("Supplier ref").fill("ZZ-TRAY-1");
  await dialog.getByRole("button", { name: "Save price" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("cell", { name: "ZZ-TRAY-1", exact: true })).toBeVisible();

  await raisePo(page, { type: /^Stocked products/, supplierName: name });
  await page.getByRole("button", { name: "Add line" }).click();
  dialog = page.getByRole("dialog", { name: "Add line" });
  await dialog.getByLabel("Product").fill(partNo);
  await dialog.getByRole("button", { name: new RegExp(partNo.replace(".", "\\.")) }).click();
  // Price, pack size and ref come from the price on file.
  await expect(dialog.getByLabel(/^Price/)).toHaveValue("0.85");
  await expect(dialog.getByLabel("Pack size")).toHaveValue("25");
  await expect(dialog.getByLabel("Supplier ref")).toHaveValue("ZZ-TRAY-1");
  await dialog.getByLabel("Quantity").fill("1000");
  await dialog.getByRole("button", { name: "Add line" }).click();
  await expect(dialog).toBeHidden();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  const row = page.getByRole("row").filter({ hasText: partNo });
  await expect(row).toContainText("ZZ-TRAY-1");
  await expect(row).toContainText("Packs of 25");
  await expect(row).toContainText("$850.00");
});
