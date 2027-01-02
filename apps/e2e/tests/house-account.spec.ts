import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { tabIsOpen } from "./office-helpers.ts";
import { chooseCustomer } from "./pickers.ts";
import { addStock, approvedItem, closeWith, orderItem, taxedCustomer } from "./records.ts";
import { fillIn, openDialog, openPage, pickAction, press, rowWith, says } from "./screen.ts";

// The stock list loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * The house account (OrderlineBOX's STOCK customer) owns RL's own generic boxes: their stock
 * is under Finish stock, and any customer orders them in order entry, where they are marked as
 * stock items. Only one account is the house account, so this file holds a single test.
 */

test("sells the house account's stock items to any customer, with their stock as Finish stock", async ({
  page,
  rpc,
}) => {
  // Whatever account was the house account (a retry's) stops being one.
  const current = await rpc.listCustomers({ houseAccount: true });
  for (const { code } of current) {
    await rpc.updateCustomer({ code, houseAccount: false });
  }
  const house = await taxedCustomer(rpc, "ZZ House", { ratePct: 5 });
  const buyer = await taxedCustomer(rpc, "ZZ Buyer", { ratePct: 5 });
  const other = await taxedCustomer(rpc, "ZZ Other buyer", { ratePct: 5 });
  const description = `ZZ plain shipper ${house.code}`;
  const specNo = await approvedItem(rpc, house.code, description, {
    breaks: [
      { quantity: 500, totalCostPer1000: 1300, priceEach: 2 },
      { quantity: 1000, totalCostPer1000: 1000, priceEach: 1.5 },
    ],
  });

  // Setup makes the account the house account on its edit sheet.
  await openPage(page, `/customers/${house.code}`, house.name);
  const sheet = await openDialog(page, "Edit", new RegExp(`Edit ${house.name}`));
  await sheet.getByLabel("House account").check();
  await closeWith(sheet, "Save");
  await expect(page.getByText("House account", { exact: true })).toBeVisible();
  // The house account does not order.
  await expect(page.getByRole("link", { name: "New order" })).toHaveCount(0);

  // Another customer's order makes the item's part; stock counted in is free stock.
  const { line: sold } = await orderItem(rpc, specNo, 500, {
    customerCode: other.code,
    orderType: "sales_only",
    dueIn: 10,
  });
  await addStock(rpc, sold.partId, 750);

  // Its stock is Finish stock, not a customer's product.
  await page.goto("/stock?type=finishedStock");
  await tabIsOpen(page, /^Finish stock/);
  await page.getByPlaceholder("Search parts…").fill(sold.partNo);
  const row = rowWith(page, sold.partNo);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Finish stock");
  await page.getByRole("tab", { name: /^Finish customer's product/ }).click();
  await expect(page).toHaveURL(/type=finished(&|$)/);
  await expect(rowWith(page, sold.partNo)).toHaveCount(0);

  // A normal customer orders it in order entry, where it is marked as a stock item.
  await page.goto("/orders/new");
  const search = page.getByPlaceholder("Search customer name or code…");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await search.fill(house.code);
  await expect(page.getByRole("option", { name: house.name })).toHaveCount(0);
  await search.fill(buyer.code);
  await page.getByRole("option", { name: buyer.name }).click();
  await expect(search).toBeHidden();
  await press(page, "Add line");
  await page
    .getByPlaceholder("Item, part number, their reference or description…")
    .fill(description);
  const option = page.getByRole("option").filter({ hasText: description });
  await says(option, "Stock item", "750 in stock");
  await option.click();
  const line = page.getByRole("region", { name: "Line 1", exact: true });
  await expect(line).toContainText("Stock item");
  await fillIn(line, { Quantity: "1000", "Due date": businessDaysFromToday(12) }, { exact: true });
  // The line says what is already made: too little for this quantity, enough for less.
  await says(line, "750 in stock, held for no job", "Not enough for 1,000");
  await line.getByLabel("Quantity", { exact: true }).fill("700");
  await press(line, "Sell from stock");
  await expect(line).toContainText("Sold from the 750 in stock: no job is raised.");
  await press(line, "Make them instead");
  await line.getByLabel("Quantity", { exact: true }).fill("1000");
  // The buyer's first order of it takes the quoted break, not the other customer's price.
  await expect(line).toContainText("Quoted break of 1,000");
  await press(page, "Enter order");
  const heading = page.getByRole("heading", { level: 1, name: /Order \d+ entered/ });
  await expect(heading).toBeVisible();
  const orderNo = Number(/\d+/.exec((await heading.textContent()) ?? "")?.[0]);

  // The item's order history says who ordered each line, and what each paid.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/specs/${specNo}?tab=orders`);
  const history = page
    .locator("section", { has: page.getByRole("heading", { name: "Order history" }) })
    .last();
  await expect(history.getByRole("columnheader", { name: "Customer", exact: true })).toBeVisible();
  await expect(rowWith(history, buyer.code)).toContainText("$1.500 ea");
  await expect(rowWith(history, other.code)).toContainText("$2.000 ea");

  // Entered for the wrong customer: any customer may take over an order of stock items.
  await page.goto(`/orders/${orderNo}`);
  await pickAction(page, "More order actions", "Change customer…");
  const change = page.getByRole("dialog", { name: `Change the customer on order ${orderNo}` });
  await chooseCustomer(change, other.code, "New customer");
  await closeWith(change, "Change customer");
  await expect(page.getByRole("link", { name: other.name }).first()).toBeVisible();
});
