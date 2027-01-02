import { expect, type Rpc, test } from "./fixtures.ts";
import { manualInvoice } from "./invoice-helpers.ts";
import { customerNamed, orderedItem } from "./records.ts";
import { openPage, press, rowWith } from "./screen.ts";

// The invoice register loads a year of invoices on a shared dev stack.
test.setTimeout(60_000);

/** An admin's ZZ order: 1,000 cartons at 1.50 ($1,500.00) with a $75.00 tooling charge. */
async function newOrder(rpc: Rpc) {
  const order = await orderedItem(rpc, "ZZ Access", {
    description: "ZZ access carton",
    customerPo: "ZZPO-ACCESS",
  });
  const charges = [{ description: "ZZ tooling", value: 75 }];
  await rpc.setOrderCharges({ orderNo: order.orderNo, charges });
  return order;
}

test("read-only staff see an order without prices or edit controls", async ({ rpc, pageAs }) => {
  const { code, orderNo } = await newOrder(rpc);
  const page = await pageAs(["readonly"]);
  await page.goto("/orders");
  await expect(page.getByRole("heading", { name: "Sales orders" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByText("Outstanding value")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = rowWith(page, String(orderNo));
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("$");

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await expect(rowWith(page, "ZZ access carton")).toContainText("1,000");
  await expect(page.getByText("ZZ tooling")).toBeVisible();
  await expect(page.getByText("$1,500.00")).toHaveCount(0);
  await expect(page.getByText("$75.00")).toHaveCount(0);
  await expect(page.getByText("Order value")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit customer PO" })).toHaveCount(0);
  // The line's menu opens the item and the job; nothing in it changes the order.
  await press(page, "Actions for line 1");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^Open item/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "View job sheet" })).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: /Amend|Edit PO|Buy from|Roll back|Cancel line|Print/ }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // The acknowledgement is the customer's copy, with prices: the page says who can print it.
  await page.goto(`/orders/${orderNo}/acknowledgement`);
  await expect(page.getByText(/can't print customer copies/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Mark sent/ })).toHaveCount(0);
});

test("the shop floor sees shipments but no invoices, prices or shipping controls", async ({
  rpc,
  pageAs,
}) => {
  const { orderNo } = await newOrder(rpc);
  const page = await pageAs(["shopfloor"]);
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await expect(page.getByRole("heading", { name: "Shipments" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invoices" })).toHaveCount(0);
  await expect(page.getByText("$1,500.00")).toHaveCount(0);

  await openPage(page, "/despatch", "Shipping");
  await expect(page.getByText("Pieces ready")).toBeVisible();
  await expect(page.getByText("Value ready")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /^Select line/ })).toHaveCount(0);
});

test("read-only staff see invoices without amounts or accounting actions", async ({
  rpc,
  pageAs,
}) => {
  const code = await customerNamed(rpc, "ZZ Access");
  const invoice = await manualInvoice(rpc, code, [
    { description: "ZZ access sundry", quantity: 1000, price: 0.55 },
  ]);
  const page = await pageAs(["readonly"]);
  await openPage(page, "/invoices", "Invoices");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("button", { name: "New manual invoice" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Invoiced by month" })).toHaveCount(0);
  await page.getByLabel("Search").fill(code);
  const row = rowWith(page, code);
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("$");
  await expect(page.getByLabel(`Select invoice ${invoice.invoiceNo}`)).toHaveCount(0);

  await row.click();
  const sheet = page.getByRole("dialog");
  await expect(
    sheet.getByRole("heading", { name: `Manual invoice ${invoice.invoiceNo}` }),
  ).toBeVisible();
  await expect(sheet.getByText("ZZ access sundry")).toBeVisible();
  await expect(sheet.getByText("$550.00")).toHaveCount(0);
  for (const name of ["Issue", "Mark posted", "Void", "Raise credit note"]) {
    await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
});
