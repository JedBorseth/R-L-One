import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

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
  options: { type?: RegExp; supplierName: string; rate?: string },
) {
  await page.goto("/purchasing");
  // The list renders in the browser only: once it shows, the page is interactive.
  await expect(page.getByPlaceholder("Search POs, suppliers…")).toBeVisible({ timeout: 30_000 });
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

  await raisePo(page, { supplierName: name, rate: "1.25" });
  await expect(page.getByText("1.25 CAD per USD")).toBeVisible();

  await page.getByRole("button", { name: "Add line" }).click();
  let dialog = page.getByRole("dialog", { name: "Add line" });
  await dialog.getByLabel("Description").fill("ZZ safety gloves");
  await dialog.getByLabel("Quantity").fill("10");
  await dialog.getByLabel(/^Price/).fill("4");
  await dialog.getByLabel("Department").fill("PROD");
  await dialog.getByRole("button", { name: "Add line" }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: "ZZ safety gloves" });
  // The nominal defaults to the supplier's default nominal code.
  await expect(row).toContainText("Charge to PROD / — / 5100-ZZ");
  await expect(row).toContainText("$50.00 CAD");

  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  dialog = page.getByRole("dialog", { name: "Edit line 1" });
  await dialog.getByLabel("Quantity").fill("12");
  await dialog.getByLabel("Cost centre").fill("CC9");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("/ 12");
  await expect(row).toContainText("Charge to PROD / CC9 / 5100-ZZ");
  await expect(row).toContainText("$60.00 CAD");

  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Complete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Complete line" }).click();
  await expect(row).toContainText("Complete");
});

test("prices a bought-in product for a supplier and orders it on a stocked-product PO", async ({
  page,
  request,
}) => {
  const customer = testCode("C");
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Bought In ${customer}` });
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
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
  const partNo = `${spec.specNo}.001`;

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
  await expect(page.getByText("Ref ZZ-TRAY-1")).toBeVisible();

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
  const row = page.getByRole("row").filter({ hasText: partNo });
  await expect(row).toContainText("Ref ZZ-TRAY-1");
  await expect(row).toContainText("Packs of 25");
  await expect(row).toContainText("$850.00");
});
