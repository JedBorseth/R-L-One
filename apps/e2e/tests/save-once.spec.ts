import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { chooseInvoiceCustomer, openManualInvoice } from "./invoice-helpers.ts";
import { loseFirstAnswer } from "./lost-answer.ts";
import { newTaxCode, testCode } from "./quotes-helpers.ts";

test.describe.configure({ timeout: 90_000 });

const LOST = /Couldn't reach the server/;

async function newCustomer(rpc: Rpc) {
  const code = testCode();
  const { code: taxCode } = await newTaxCode(rpc);
  await rpc.createCustomer({ code, name: `ZZ Save Once ${code}`, taxCode });
  return code;
}

test("an order entered again after a lost connection is one order", async ({ page, rpc }) => {
  const code = await newCustomer(rpc);
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: "ZZ once carton",
    priceUnitCode: "EAC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1300, priceEach: 2 }],
  });
  await rpc.setSpecStatus({ specNo, status: "approved" });
  const calls = await loseFirstAnswer(page, "enterSalesOrder");

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("link", { name: "New order" }).click();
  await page.getByLabel("Customer PO").fill("ZZPO-ONCE");
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await line.getByLabel("Quantity", { exact: true }).fill("500");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(12));
  await expect(line.getByLabel("Price each")).toHaveValue("2");

  const enter = page.getByRole("button", { name: "Enter order" });
  await enter.click();
  await expect(page.getByText(LOST).first()).toBeVisible();
  await enter.click();
  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  expect(calls()).toBe(2);

  // The page names the order the first press made, and it is the only one.
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);
  const orders = await rpc.listSalesOrders({
    customerCode: code,
  });
  expect(orders.map((order) => order.orderNo)).toEqual([orderNo]);
});

test("a manual invoice created again after a lost connection is one invoice", async ({
  page,
  rpc,
}) => {
  const code = await newCustomer(rpc);
  const calls = await loseFirstAnswer(page, "createManualInvoice");
  await page.goto("/invoices");
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  const fillAndCreate = async () => {
    await expect(page.getByRole("table")).toBeVisible();
    await openManualInvoice(page);
    await chooseInvoiceCustomer(page, dialog, code);
    await dialog.getByLabel("Description, line 1").fill("ZZ pallets");
    await dialog.getByLabel("Quantity, line 1").fill("1");
    await dialog.getByLabel("Price, line 1").fill("50");
    await dialog.getByRole("button", { name: "Create invoice" }).click();
  };
  const invoices = () => rpc.listInvoices({ customerCode: code });

  await fillAndCreate();
  await expect(page.getByText(LOST).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden();
  expect(calls()).toBe(2);
  expect(await invoices()).toHaveLength(1);

  // The same invoice raised again on purpose is a second one.
  await page.goto("/invoices");
  await fillAndCreate();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await invoices()).length).toBe(2);
});
