import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { approvedItem, closeWith, orderItem } from "./records.ts";
import {
  choose,
  contains,
  fillIn,
  openDialog,
  pickAction,
  press,
  rowWith,
  says,
  shows,
} from "./screen.ts";
import { createShipment, newSite, readyToShip, restFollows } from "./shipping-helpers.ts";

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
  const { code, orderNo, ref } = await readyToShip(rpc, 400);
  await rpc.updateCustomer({ code, deliveryMethod: "carrier" });
  await rpc.updateSalesOrder({
    orderNo,
    specialInstructions: "ZZ before 10 am, tail lift",
  });

  const dialog = await createShipment(page, code, ref);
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
  contains(
    text,
    "ZZ-PRO-4417",
    "ZZ Freight Payers, 9 ZZ Audit Way",
    "$1,250.50",
    "ZZ before 10 am, tail lift",
    "600 to follow",
  );
});

test("starts a BOL blind for an address that always ships blind", async ({ page, rpc }) => {
  const { code, orderNo, ref } = await readyToShip(rpc, 100);
  const site = await newSite(rpc, code, { name: "ZZ End Customer" });
  await rpc.updateSalesOrder({ orderNo, deliveryAddressId: site.id });

  await page.goto(`/customers/${code}`);
  await page.getByRole("tab", { name: /Delivery addresses/ }).click();
  const card = page.getByRole("tabpanel").getByRole("region", { name: "Address 1" });
  await pickAction(card, "Actions for ZZ End Customer", "Edit");
  const edit = page.getByRole("dialog", { name: "Edit address 1" });
  await edit.getByLabel("Always ship blind").check();
  await closeWith(edit, "Save");
  await expect(card).toContainText("Always blind");

  const dialog = await createShipment(page, code, ref);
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
  const second = await approvedItem(rpc, code, "ZZ second carton");
  const { order } = await orderItem(rpc, specNo, 100, { price: 1.5, dueOn });
  await rpc.createOrderFromSpec({
    specNo: second,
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
