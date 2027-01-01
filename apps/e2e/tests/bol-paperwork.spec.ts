import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";

/**
 * What an order and a ship-to say about shipping reaches whoever ships and drives it: special
 * instructions, "Always ship blind" and a carrier's PRO number and bill-to, on the screens and
 * the printed BOL.
 */

test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1100 } });
test.describe.configure({ timeout: 120_000 });

type Ready = { salesOrderLineId: number; orderNo: number; lineNo: number };

test("ships by carrier with the order's instructions and the carrier's details on the BOL", async ({
  page,
}) => {
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "updateCustomer", { code, deliveryMethod: "carrier" });
  await rpc(page.request, "bookToStock", { woNo, quantity: 400 });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  await rpc(page.request, "updateSalesOrder", {
    orderNo: line.orderNo,
    specialInstructions: "ZZ before 10 am, tail lift",
  });

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const ref = `${line.orderNo}/${line.lineNo}`;
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog.getByTestId("order-instructions")).toContainText(
    "ZZ before 10 am, tail lift",
  );
  await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Freightways");
  await dialog.getByLabel("Freight class").fill("70");
  await dialog.getByLabel("Declared value ($)").fill("1250.50");
  await dialog.getByLabel("Bill freight to").fill("ZZ Freight Payers, 9 ZZ Audit Way");
  await restFollows(dialog, ref);
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(dialog).toBeHidden();

  // The BOLs list finds it by the customer's PO; the carrier's PRO number comes at pickup.
  await page.goto(`/despatches?q=PO-${code}`);
  const row = page.getByRole("row").filter({ hasText: `PO-${code}` });
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/despatches\/\d+$/);
  await page.getByRole("button", { name: "Change delivery" }).click();
  const change = page.getByRole("dialog", { name: /^Delivery for BOL/ });
  await expect(change.getByLabel("Freight class")).toHaveValue("70");
  await change.getByLabel("PRO number").fill("ZZ-PRO-4417");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toBeHidden();
  await expect(page.getByText("ZZ-PRO-4417")).toBeVisible();
  await expect(page.getByText("ZZ before 10 am, tail lift")).toBeVisible();

  await page.getByRole("link", { name: "Print BOL" }).click();
  const { text } = await downloadPdf(page);
  for (const printed of [
    "ZZ-PRO-4417",
    "ZZ Freight Payers, 9 ZZ Audit Way",
    "$1,250.50",
    "ZZ before 10 am, tail lift",
    "600 to follow",
  ]) {
    expect(text).toContain(printed);
  }
});

test("starts a BOL blind for an address that always ships blind", async ({ page }) => {
  const { code, woNo } = await newJob(page.request);
  await rpc(page.request, "bookToStock", { woNo, quantity: 100 });
  const site = await rpc<{ id: number }>(page.request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ End Customer",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  const [line] = await rpc<ReadonlyArray<Ready>>(page.request, "listDespatchableLines", {
    customerCode: code,
  });
  if (!line) throw new Error("the job's order line is not ready to ship");
  await rpc(page.request, "updateSalesOrder", {
    orderNo: line.orderNo,
    deliveryAddressId: site.id,
  });

  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const card = page.getByRole("tabpanel").getByRole("region", { name: "Address 1" });
  await card.getByRole("button", { name: "Actions for ZZ End Customer" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await edit.getByLabel("Always ship blind").check();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(card).toContainText("Always blind");

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${line.orderNo}/${line.lineNo}` }).check();
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  await expect(dialog.getByRole("checkbox", { name: /Blind BOL/ })).toBeChecked();
  await expect(dialog).toContainText("This address always ships blind.");
});

test("groups an order's lines on the delivery board and shows its instructions", async ({
  page,
}) => {
  const { code, specNo } = await newJob(page.request);
  const dueOn = businessDaysFromToday(2);
  // An item goes on an order once, so its second line is another item.
  const second = await rpc<{ specNo: string }>(page.request, "createSpec", {
    customerCode: code,
    description: "ZZ second carton",
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await rpc(page.request, "setSpecQtyBreaks", {
    specNo: second.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(page.request, "setSpecStatus", { specNo: second.specNo, status: "approved" });
  const { order } = await rpc<{ order: { orderNo: number } }>(page.request, "createOrderFromSpec", {
    specNo,
    quantity: 100,
    price: 1.5,
    dueOn,
  });
  await rpc(page.request, "createOrderFromSpec", {
    specNo: second.specNo,
    orderNo: order.orderNo,
    quantity: 200,
    price: 1.5,
    dueOn,
  });
  await rpc(page.request, "updateSalesOrder", {
    orderNo: order.orderNo,
    specialInstructions: "ZZ rear gate only",
  });
  await rpc(page.request, "setRecordWatch", {
    kind: "salesOrder",
    key: String(order.orderNo),
    watching: true,
  });

  await page.goto("/trips/schedule?view=board&starred=true");
  for (const n of [1, 2]) {
    const card = page.getByRole("button", {
      name: new RegExp(`^Order ${order.orderNo}/${n} for `),
    });
    await expect(card).toContainText(`Line ${n} of 2 on the order`);
    await expect(card).toContainText("ZZ rear gate only");
  }
});

test("says who ordered, on the order and its acknowledgement", async ({ page }) => {
  const { code, specNo } = await newJob(page.request);
  await rpc(page.request, "createContact", {
    customerCode: code,
    forename: "ZZ Bea",
    surname: "Buyerson",
  });
  const { order } = await rpc<{ order: { orderNo: number } }>(page.request, "createOrderFromSpec", {
    specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(5),
  });
  await page.goto(`/orders/${order.orderNo}`);
  await page.getByRole("button", { name: "Edit order date, delivery and instructions" }).click();
  await page.getByRole("combobox", { name: "Ordered by" }).click();
  await page.getByRole("option", { name: /ZZ Bea Buyerson/ }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("ZZ Bea Buyerson")).toBeVisible();

  await page.goto(`/orders/${order.orderNo}/acknowledgement`);
  expect((await downloadPdf(page)).text).toContain("ZZ Bea Buyerson");
});
