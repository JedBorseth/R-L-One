import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newTaxCode, rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The stock list loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * The house account (OrderlineBOX's STOCK customer) owns RL's own generic boxes: their stock
 * is under Finish stock, and any customer orders them in order entry, where they are marked as
 * stock items. Only one account is the house account, so this file holds a single test.
 */

async function newCustomer(request: APIRequestContext, label: string) {
  const code = testCode();
  const name = `ZZ ${label} ${code}`;
  const taxCode = await newTaxCode(request);
  await rpc(request, "createCustomer", { code, name, taxCode: taxCode.code });
  return { code, name };
}

test("sells the house account's stock items to any customer, with their stock as Finish stock", async ({
  page,
  request,
}) => {
  // Whatever account was the house account (a retry's) stops being one.
  const current = await rpc<ReadonlyArray<{ code: string }>>(request, "listCustomers", {
    houseAccount: true,
  });
  for (const { code } of current) {
    await rpc(request, "updateCustomer", { code, houseAccount: false });
  }
  const house = await newCustomer(request, "House");
  const buyer = await newCustomer(request, "Buyer");
  const other = await newCustomer(request, "Other buyer");
  const description = `ZZ plain shipper ${house.code}`;
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: house.code,
    description,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [
      { quantity: 500, totalCostPer1000: 1300, priceEach: 2 },
      { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  // Setup makes the account the house account on its edit sheet.
  await page.goto(`/customers/${house.code}`);
  await expect(page.getByRole("heading", { level: 1, name: house.name })).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: new RegExp(`Edit ${house.name}`) });
  await sheet.getByLabel("House account").check();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("House account", { exact: true })).toBeVisible();
  // The house account does not order.
  await expect(page.getByRole("link", { name: "New order" })).toHaveCount(0);

  // Another customer's order makes the item's part; stock counted in is free stock.
  const first = await rpc<{ line: { partId: number; partNo: string } }>(
    request,
    "createOrderFromSpec",
    {
      specNo,
      customerCode: other.code,
      quantity: 500,
      orderType: "sales_only",
      dueOn: businessDaysFromToday(10),
    },
  );
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: first.line.partId,
    quantityDelta: 750,
    reasonText: "ZZ e2e stock items",
  });

  // Its stock is Finish stock, not a customer's product.
  await page.goto("/stock?type=finishedStock");
  await expect(page.getByRole("tab", { name: /^Finish stock/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByPlaceholder("Search parts…").fill(first.line.partNo);
  const row = page.getByRole("row").filter({ hasText: first.line.partNo });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(row).toContainText("Finish stock");
  await page.getByRole("tab", { name: /^Finish customer's product/ }).click();
  await expect(page).toHaveURL(/type=finished(&|$)/);
  await expect(page.getByRole("row").filter({ hasText: first.line.partNo })).toHaveCount(0);

  // A normal customer orders it in order entry, where it is marked as a stock item.
  await page.goto("/orders/new");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(house.code);
  await expect(page.getByRole("option", { name: house.name })).toHaveCount(0);
  await page.getByPlaceholder("Search customer name or code…").fill(buyer.code);
  await page.getByRole("option", { name: buyer.name }).click();
  await expect(page.getByPlaceholder("Search customer name or code…")).toBeHidden();
  await page.getByRole("button", { name: "Add line" }).click();
  await page
    .getByPlaceholder("Item, part number, their reference or description…")
    .fill(description);
  const option = page.getByRole("option").filter({ hasText: description });
  await expect(option).toContainText("Stock item");
  await expect(option).toContainText("750 in stock");
  await option.click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await expect(line).toContainText("Stock item");
  await line.getByLabel("Quantity", { exact: true }).fill("1000");
  await line.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(12));
  // The line says what is already made: too little for this quantity, enough for less.
  await expect(line).toContainText("750 in stock, held for no job");
  await expect(line).toContainText("Not enough for 1,000");
  await line.getByLabel("Quantity", { exact: true }).fill("700");
  await line.getByRole("button", { name: "Sell from stock" }).click();
  await expect(line).toContainText("Sold from the 750 in stock: no job is raised.");
  await line.getByRole("button", { name: "Make them instead" }).click();
  await line.getByLabel("Quantity", { exact: true }).fill("1000");
  // The buyer's first order of it takes the quoted break, not the other customer's price.
  await expect(line).toContainText("Quoted break of 1,000");
  await page.getByRole("button", { name: "Enter order" }).click();
  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);

  // The item's order history says who ordered each line, and what each paid.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/specs/${specNo}?tab=orders`);
  const history = page
    .locator("section", { has: page.getByRole("heading", { name: "Order history" }) })
    .last();
  await expect(history.getByRole("columnheader", { name: "Customer", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(history.getByRole("row").filter({ hasText: buyer.code })).toContainText("$1.500 ea");
  await expect(history.getByRole("row").filter({ hasText: other.code })).toContainText("$2.000 ea");

  // Entered for the wrong customer: any customer may take over an order of stock items.
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "More order actions" }).click();
  await page.getByRole("menuitem", { name: "Change customer…" }).click();
  const change = page.getByRole("dialog", { name: `Change the customer on order ${orderNo}` });
  await change.getByRole("combobox", { name: "New customer" }).click();
  await page.getByPlaceholder("Search customer name or code…").fill(other.code);
  await page.getByRole("option", { name: other.name }).click();
  await change.getByRole("button", { name: "Change customer" }).click();
  await expect(change).toBeHidden();
  await expect(page.getByRole("link", { name: other.name }).first()).toBeVisible();
});
