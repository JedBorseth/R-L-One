import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { closeWith, orderItem, priceAndApprove } from "./records.ts";
import { choose, fillIn, openDialog, pickAction, press, rowWith, says, shows } from "./screen.ts";
import { restFollows } from "./shipping-helpers.ts";

/**
 * What an order and a ship-to say about shipping reaches whoever ships and drives it: special
 * instructions, "Always ship blind" and a carrier's PRO number and bill-to, on the screens and
 * the printed BOL.
 */

test.use({ viewport: { width: 1800, height: 1100 } });
test.describe.configure({ timeout: 120_000 });

test("ships by carrier with the order's instructions and the carrier's details on the BOL", async ({
  page,
  rpc,
}) => {
  const { code, woNo } = await newJob(rpc);
  await rpc.updateCustomer({ code, deliveryMethod: "carrier" });
  await rpc.bookToStock({ woNo, quantity: 400 });
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  if (!line) throw new Error("the job's order line is not ready to ship");
  await rpc.updateSalesOrder({
    orderNo: line.orderNo,
    specialInstructions: "ZZ before 10 am, tail lift",
  });

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const ref = `${line.orderNo}/${line.lineNo}`;
  await page.getByRole("checkbox", { name: `Select line ${ref}` }).check();
  const dialog = await openDialog(page, "Create shipment…", "Create BOL");
  await expect(dialog.getByTestId("order-instructions")).toContainText(
    "ZZ before 10 am, tail lift",
  );
  await dialog.getByRole("textbox", { name: "Carrier", exact: true }).fill("ZZ Freightways");
  await fillIn(dialog, {
    "Freight class": "70",
    "Declared value ($)": "1250.50",
    "Bill freight to": "ZZ Freight Payers, 9 ZZ Audit Way",
  });
  await restFollows(dialog, ref);
  await closeWith(dialog, "Ship and invoice");

  // The BOLs list finds it by the customer's PO; the carrier's PRO number comes at pickup.
  await page.goto(`/despatches?q=PO-${code}`);
  const row = rowWith(page, `PO-${code}`);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/despatches\/\d+$/);
  const change = await openDialog(page, "Change delivery", /^Delivery for BOL/);
  await expect(change.getByLabel("Freight class")).toHaveValue("70");
  await change.getByLabel("PRO number").fill("ZZ-PRO-4417");
  await closeWith(change, "Save");
  await shows(page, "ZZ-PRO-4417", "ZZ before 10 am, tail lift");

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

test("starts a BOL blind for an address that always ships blind", async ({ page, rpc }) => {
  const { code, woNo } = await newJob(rpc);
  await rpc.bookToStock({ woNo, quantity: 100 });
  const site = await rpc.createDeliveryAddress({
    customerCode: code,
    name: "ZZ End Customer",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
  });
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  if (!line) throw new Error("the job's order line is not ready to ship");
  await rpc.updateSalesOrder({ orderNo: line.orderNo, deliveryAddressId: site.id });

  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const card = page.getByRole("tabpanel").getByRole("region", { name: "Address 1" });
  await pickAction(card, "Actions for ZZ End Customer", "Edit");
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await edit.getByLabel("Always ship blind").check();
  await closeWith(edit, "Save");
  await expect(card).toContainText("Always blind");

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  await page.getByRole("checkbox", { name: `Select line ${line.orderNo}/${line.lineNo}` }).check();
  const dialog = await openDialog(page, "Create shipment…", "Create BOL");
  await expect(dialog.getByRole("checkbox", { name: /Blind BOL/ })).toBeChecked();
  await expect(dialog).toContainText("This address always ships blind.");
});

test("groups an order's lines on the delivery board and shows its instructions", async ({
  page,
  rpc,
}) => {
  const { code, specNo } = await newJob(rpc);
  const dueOn = businessDaysFromToday(2);
  // An item goes on an order once, so its second line is another item.
  const second = await rpc.createSpec({
    customerCode: code,
    description: "ZZ second carton",
    length16ths: 160,
    width16ths: 160,
    depth16ths: 160,
  });
  await priceAndApprove(rpc, second.specNo, [{ quantity: 100, priceEach: 1.5 }]);
  const { order } = await rpc.createOrderFromSpec({ specNo, quantity: 100, price: 1.5, dueOn });
  await rpc.createOrderFromSpec({
    specNo: second.specNo,
    orderNo: order.orderNo,
    quantity: 200,
    price: 1.5,
    dueOn,
  });
  await rpc.updateSalesOrder({ orderNo: order.orderNo, specialInstructions: "ZZ rear gate only" });
  await rpc.setRecordWatch({ kind: "salesOrder", key: String(order.orderNo), watching: true });

  await page.goto("/trips/schedule?view=board&starred=true");
  for (const n of [1, 2]) {
    const card = page.getByRole("button", {
      name: new RegExp(`^Order ${order.orderNo}/${n} for `),
    });
    await says(card, `Line ${n} of 2 on the order`, "ZZ rear gate only");
  }
});

test("says who ordered, on the order and its acknowledgement", async ({ page, rpc }) => {
  const { code, specNo } = await newJob(rpc);
  await rpc.createContact({ customerCode: code, forename: "ZZ Bea", surname: "Buyerson" });
  const { order } = await orderItem(rpc, specNo, 100, { price: 1.5, dueIn: 5 });
  await page.goto(`/orders/${order.orderNo}`);
  await press(page, "Edit order date, delivery and instructions");
  await choose(page, "Ordered by", /ZZ Bea Buyerson/);
  await press(page, "Save", { exact: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("ZZ Bea Buyerson")).toBeVisible();

  await page.goto(`/orders/${order.orderNo}/acknowledgement`);
  expect((await downloadPdf(page)).text).toContain("ZZ Bea Buyerson");
});
