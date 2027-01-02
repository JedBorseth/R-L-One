import type { Page } from "@playwright/test";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { queuesOf, sundryPo } from "./office-helpers.ts";
import { newJob } from "./print-helpers.ts";
import { CARTON, customerNamed } from "./records.ts";
import { fillIn, press, rowWith, shows } from "./screen.ts";
import { createShipment, shipLine } from "./shipping-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/** A priced item nobody approved, for a customer of its own. */
async function pendingItem(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Hand off");
  const description = `ZZ waiting carton ${code}`;
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description,
    priceUnitCode: "EAC",
    ...CARTON,
  });
  await rpc.setSpecQtyBreaks({
    specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  return { code, name: `ZZ Hand off ${code}`, description, specNo };
}

const line = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("the order desk asks for an item's approval on the order, and its line fills in", async ({
  rpc,
  pageAs,
}) => {
  const item = await pendingItem(rpc);
  const page = await pageAs(["orderdesk"]);
  await page.goto(`/orders/new?customer=${item.code}`);
  await press(page, "Add line");
  await page
    .getByPlaceholder("Item, part number, their reference or description…")
    .fill(item.description);
  const choice = page.getByRole("option").filter({ hasText: item.description });
  await expect(choice).toContainText("Add, and ask for approval");
  await choice.click();

  const waiting = line(page, "Line 1, waiting for approval");
  await expect(waiting).toContainText("needs Quoting, Manager or Admin");
  await fillIn(
    waiting,
    { Quantity: "500", "Due date": businessDaysFromToday(12) },
    { exact: true },
  );

  // The order can't be saved without it, and says so.
  await press(page, "Enter order");
  await shows(page, /waits for approval\. Ask for it, or remove its line/);

  await press(waiting, "Ask for approval");
  await expect(waiting.getByRole("status")).toContainText(/^Asked /);
  await expect(waiting.getByRole("button", { name: "Ask for approval" })).toHaveCount(0);

  // Approved by someone who may: the line becomes an ordinary one, as typed.
  await rpc.setSpecStatus({ specNo: item.specNo, status: "approved" });
  const ready = line(page, "Line 1");
  await expect(ready).toBeVisible({ timeout: 45_000 });
  await expect(ready.getByLabel("Quantity", { exact: true })).toHaveValue("500");
  await expect(ready.getByLabel("Due date", { exact: true })).toHaveValue(
    shownDate(businessDaysFromToday(12)),
  );
  await press(page, "Enter order");
  await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toBeVisible();
});

test("a request waits on the home page of whoever can do it", async ({ rpc, pageAs }) => {
  const item = await pendingItem(rpc);
  const desk = await pageAs(["orderdesk"]);
  await desk.goto(`/specs/${item.specNo}`);
  await press(desk, "Ask for approval");
  await expect(desk.getByTestId("ask-approveItem").first()).toContainText("Asked ");

  const quoting = await pageAs(["estimating"]);
  await quoting.goto("/");
  const row = rowWith(quoting.getByRole("table", { name: "Asked of you" }), item.name);
  await expect(row).toContainText("Approve it, so it can be ordered");
  await row.getByRole("link", { name: new RegExp(item.specNo) }).click();
  await expect(quoting).toHaveURL(new RegExp(`/specs/${item.specNo}$`));
  // They approve it themselves: no button to ask.
  await expect(quoting.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
  await expect(quoting.getByRole("button", { name: "Ask for approval" })).toHaveCount(0);
});

test("a shipper sees the customer's hours and sets terms before shipping; accounts issue the invoice on its page", async ({
  rpc,
  pageAs,
}) => {
  const { code, woNo, lineId, ref } = await newJob(rpc, {}, { palletPrice: 12 });
  await rpc.updateCustomer({ code, deliveryInstructions: "ZZ receiving 8 to 2, dock 4" });
  const pallets = [250, 250, 250, 250].map((quantity) => ({ quantity }));
  await rpc.bookToStock({ woNo, quantity: 1000, pallets });

  const warehouse = await pageAs(["warehouse"]);
  const dialog = await createShipment(warehouse, code, ref);
  await expect(dialog).toContainText("ZZ receiving 8 to 2, dock 4");
  await press(dialog, "Change", { exact: true });
  await expect(dialog.getByLabel("Freight terms")).toBeVisible();
  // No selling prices for this role.
  await expect(dialog.getByTestId("invoice-preview")).toHaveText("This also raises the invoice.");

  const desk = await pageAs(["orderdesk"]);
  // 1,000 at $1.50, and four pallets of 250 at $12.
  const priced = await createShipment(desk, code, ref);
  await expect(priced.getByTestId("invoice-preview")).toContainText(
    /1,548\.00 before tax, with .*48\.00 for pallets/,
  );

  const { invoiceNo } = await shipLine(rpc, code, lineId, 1000);
  expect((await rpc.getInvoice({ invoiceNo })).goodsTotal).toBe(1548);

  const accounts = await pageAs(["accounts"]);
  await accounts.goto(`/invoices/${invoiceNo}`);
  await press(accounts, "Issue", { exact: true });
  await expect(accounts.getByRole("dialog")).toContainText(/Issue .*\?/);
});

test("production is told who receives goods, and asks them to", async ({ rpc, pageAs }) => {
  const { poNo } = await sundryPo(rpc, "ZZ Mill", {
    description: "ZZ strapping",
    quantity: 10,
    unitCode: "EAC",
    price: 20,
    dueOn: businessDaysFromToday(5),
  });
  const page = await pageAs(["production"]);
  await page.goto("/goods-in");
  await shows(page, "Receiving goods needs Purchasing, Warehouse / Shipping, Manager or Admin.");
  await expect(page.getByRole("link", { name: "Receive by supplier" })).toHaveCount(0);

  await page.goto(`/purchasing/${poNo}`);
  await press(page, "Ask to receive it");
  await expect(page.getByTestId("ask-receiveGoods").getByRole("status")).toContainText("Asked ");
});

test("purchasing's home has the decisions to make, not its own questions", async ({ pageAs }) => {
  const page = await pageAs(["purchasing"]);
  await page.goto("/");
  const queues = queuesOf(page);
  await expect(queues.getByRole("link").first()).toBeVisible();
  await expect(queues.getByRole("link", { name: /sent back/i })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Board decisions sent back" })).toHaveCount(0);
});

test("quoting converts a quote to an item, as only the order desk makes the order", async ({
  rpc,
  pageAs,
}) => {
  const { code } = await pendingItem(rpc);
  const quote = await rpc.createQuote({
    quoteType: "partition",
    customerCode: code,
    title: `ZZ hand off ${code}`,
  });
  const page = await pageAs(["estimating"]);
  await page.goto(`/quotes/${quote.quoteNo}`);
  await expect(page.getByRole("button", { name: "Convert to item" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Convert to order" })).toHaveCount(0);
});
