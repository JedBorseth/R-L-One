import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { loseFirstAnswer } from "./lost-answer.ts";
import { invoiceFor, orderEntered } from "./office-helpers.ts";
import { approvedItem, closeWith, taxedCustomer } from "./records.ts";
import { fillIn, press } from "./screen.ts";

test.describe.configure({ timeout: 90_000 });

const LOST = /Couldn't reach the server/;

test("an order entered again after a lost connection is one order", async ({ page, rpc }) => {
  const { code } = await taxedCustomer(rpc, "ZZ Save Once", { ratePct: 5 });
  const specNo = await approvedItem(rpc, code, "ZZ once carton", {
    priceUnitCode: "EAC",
    breaks: [{ quantity: 500, totalCostPer1000: 1300, priceEach: 2 }],
  });
  const calls = await loseFirstAnswer(page, "enterSalesOrder");

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("link", { name: "New order" }).click();
  await page.getByLabel("Customer PO").fill("ZZPO-ONCE");
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await fillIn(line, { Quantity: "500", "Due date": businessDaysFromToday(12) }, { exact: true });
  await expect(line.getByLabel("Price each")).toHaveValue("2");

  const enter = page.getByRole("button", { name: "Enter order" });
  await enter.click();
  await expect(page.getByText(LOST).first()).toBeVisible();
  await enter.click();
  expect(calls()).toBe(2);

  // The page names the order the first press made, and it is the only one.
  const orderNo = await orderEntered(page);
  const orders = await rpc.listSalesOrders({ customerCode: code });
  expect(orders.map((order) => order.orderNo)).toEqual([orderNo]);
});

test("a manual invoice created again after a lost connection is one invoice", async ({
  page,
  rpc,
}) => {
  const { code } = await taxedCustomer(rpc, "ZZ Save Once", { ratePct: 5 });
  const calls = await loseFirstAnswer(page, "createManualInvoice");
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  const fillAndCreate = async () => {
    await invoiceFor(page, code);
    await fillIn(dialog, {
      "Description, line 1": "ZZ pallets",
      "Quantity, line 1": "1",
      "Price, line 1": "50",
    });
    await press(dialog, "Create invoice");
  };
  const invoices = () => rpc.listInvoices({ customerCode: code });

  await fillAndCreate();
  await expect(page.getByText(LOST).first()).toBeVisible();
  await closeWith(dialog, "Create invoice");
  expect(calls()).toBe(2);
  expect(await invoices()).toHaveLength(1);

  // The same invoice raised again on purpose is a second one.
  await fillAndCreate();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await invoices()).length).toBe(2);
});
