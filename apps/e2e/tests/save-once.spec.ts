import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { chooseInvoiceCustomer } from "./invoice-helpers.ts";
import { newTaxCode, rpc, testCode } from "./quotes-helpers.ts";

/**
 * A connection that drops after the server has saved but before the answer is back
 * (docs/saves-once.md). The form says it couldn't reach the server, so staff press again; that
 * must not enter a second order or a second invoice.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

const LOST = /Couldn't reach the server/;

/** Lets the first call of `tag` reach the server and save, then drops its answer. */
async function loseFirstAnswer(page: Page, tag: string) {
  let calls = 0;
  await page.route(/\/rpc\/?(\?.*)?$/, async (route) => {
    if (!route.request().postData()?.includes(`"${tag}"`)) return route.continue();
    calls += 1;
    if (calls > 1) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  return () => calls;
}

async function newCustomer(request: APIRequestContext) {
  const code = testCode();
  const { code: taxCode } = await newTaxCode(request);
  await rpc(request, "createCustomer", { code, name: `ZZ Save Once ${code}`, taxCode });
  return code;
}

test("an order entered again after a lost connection is one order", async ({ page, request }) => {
  const code = await newCustomer(request);
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ once carton",
    priceUnitCode: "EAC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1300, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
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
  const orders = await rpc<ReadonlyArray<{ orderNo: number }>>(request, "listSalesOrders", {
    customerCode: code,
  });
  expect(orders.map((order) => order.orderNo)).toEqual([orderNo]);
});

test("a manual invoice created again after a lost connection is one invoice", async ({
  page,
  request,
}) => {
  const code = await newCustomer(request);
  const calls = await loseFirstAnswer(page, "createManualInvoice");
  await page.goto("/invoices");
  const dialog = page.getByRole("dialog", { name: "New manual invoice" });
  const fillAndCreate = async () => {
    await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "New manual invoice" }).click();
    await chooseInvoiceCustomer(page, dialog, code);
    await dialog.getByLabel("Description, line 1").fill("ZZ pallets");
    await dialog.getByLabel("Quantity, line 1").fill("1");
    await dialog.getByLabel("Price, line 1").fill("50");
    await dialog.getByRole("button", { name: "Create invoice" }).click();
  };
  const invoices = () =>
    rpc<ReadonlyArray<unknown>>(request, "listInvoices", { customerCode: code });

  await fillAndCreate();
  await expect(page.getByText(LOST).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Create invoice" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  expect(calls()).toBe(2);
  expect(await invoices()).toHaveLength(1);

  // The same invoice raised again on purpose is a second one.
  await page.goto("/invoices");
  await fillAndCreate();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect.poll(async () => (await invoices()).length).toBe(2);
});
