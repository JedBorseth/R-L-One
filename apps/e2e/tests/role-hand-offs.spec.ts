import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Work that needs a second role (docs/notifications.md, "Asking for something only another role
 * can do"): nobody is led to a button they can't use, a refusal names who can, and one click asks
 * them for it. Every record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** A priced item nobody approved, for a customer of its own. */
async function pendingItem(request: APIRequestContext) {
  const code = testCode();
  const name = `ZZ Hand off ${code}`;
  await rpc(request, "createCustomer", { code, name });
  const description = `ZZ waiting carton ${code}`;
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description,
    priceUnitCode: "EAC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  return { code, name, description, specNo };
}

const line = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("the order desk asks for an item's approval on the order, and its line fills in", async ({
  browser,
  request,
}) => {
  const item = await pendingItem(request);
  const page = await pageAs(browser, ["orderdesk"]);
  try {
    await page.goto(`/orders/new?customer=${item.code}`);
    await page.getByRole("button", { name: "Add line" }).click();
    await page
      .getByPlaceholder("Item, part number, their reference or description…")
      .fill(item.description);
    const choice = page.getByRole("option").filter({ hasText: item.description });
    await expect(choice).toContainText("Add, and ask for approval");
    await choice.click();

    const waiting = line(page, "Line 1, waiting for approval");
    await expect(waiting).toContainText("needs Quoting, Manager or Admin");
    await waiting.getByLabel("Quantity", { exact: true }).fill("500");
    await waiting.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(12));

    // The order can't be saved without it, and says so.
    await page.getByRole("button", { name: "Enter order" }).click();
    await expect(
      page.getByText(/waits for approval\. Ask for it, or remove its line/),
    ).toBeVisible();

    await waiting.getByRole("button", { name: "Ask for approval" }).click();
    await expect(waiting.getByRole("status")).toContainText(/^Asked /);
    await expect(waiting.getByRole("button", { name: "Ask for approval" })).toHaveCount(0);

    // Approved by someone who may: the line becomes an ordinary one, as typed.
    await rpc(request, "setSpecStatus", { specNo: item.specNo, status: "approved" });
    const ready = line(page, "Line 1");
    await expect(ready).toBeVisible({ timeout: 45_000 });
    await expect(ready.getByLabel("Quantity", { exact: true })).toHaveValue("500");
    await expect(ready.getByLabel("Due date", { exact: true })).toHaveValue(
      shownDate(businessDaysFromToday(12)),
    );
    await page.getByRole("button", { name: "Enter order" }).click();
    await expect(page.getByRole("heading", { level: 1, name: /Order \d+ entered/ })).toBeVisible();
  } finally {
    await page.context().close();
  }
});

test("a request waits on the home page of whoever can do it", async ({ browser, request }) => {
  const item = await pendingItem(request);
  const desk = await pageAs(browser, ["orderdesk"]);
  try {
    await desk.goto(`/specs/${item.specNo}`);
    await desk.getByRole("button", { name: "Ask for approval" }).click();
    await expect(desk.getByTestId("ask-approveItem").first()).toContainText("Asked ");
  } finally {
    await desk.context().close();
  }

  const quoting = await pageAs(browser, ["estimating"]);
  try {
    await quoting.goto("/");
    const row = quoting
      .getByRole("table", { name: "Asked of you" })
      .getByRole("row")
      .filter({ hasText: item.name });
    await expect(row).toContainText("Approve it, so it can be ordered", { timeout: 30_000 });
    await row.getByRole("link", { name: new RegExp(item.specNo) }).click();
    await expect(quoting).toHaveURL(new RegExp(`/specs/${item.specNo}$`));
    // They approve it themselves: no button to ask.
    await expect(quoting.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    await expect(quoting.getByRole("button", { name: "Ask for approval" })).toHaveCount(0);
  } finally {
    await quoting.context().close();
  }
});

test("a shipper sees the customer's hours and sets terms before shipping; accounts issue the invoice on its page", async ({
  browser,
  request,
}) => {
  const job = await newJob(request, {}, { palletPrice: 12 });
  await rpc(request, "updateCustomer", {
    code: job.code,
    deliveryInstructions: "ZZ receiving 8 to 2, dock 4",
  });
  await rpc(request, "bookToStock", {
    woNo: job.woNo,
    quantity: 1000,
    pallets: [250, 250, 250, 250].map((quantity) => ({ quantity })),
  });
  const lines = await rpc<ReadonlyArray<{ salesOrderLineId: number; lineNo: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: job.code },
  );
  const [ready] = lines;
  if (!ready) throw new Error("the job's order line is not ready to ship");
  const ref = `${job.orderNo}/${ready.lineNo}`;
  const shipment = {
    customerCode: job.code,
    lines: [{ salesOrderLineId: ready.salesOrderLineId, quantity: 1000 }],
  };
  const openDialog = async (page: Page) => {
    await page.goto("/despatch");
    await page.getByPlaceholder("Search lines…").fill(job.code);
    await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
    await page.getByRole("button", { name: "Create shipment…" }).click();
    return page.getByRole("dialog", { name: "Create BOL" });
  };

  const warehouse = await pageAs(browser, ["warehouse"]);
  try {
    const dialog = await openDialog(warehouse);
    await expect(dialog).toContainText("ZZ receiving 8 to 2, dock 4");
    await dialog.getByRole("button", { name: "Change", exact: true }).click();
    await expect(dialog.getByLabel("Freight terms")).toBeVisible();
    // No selling prices for this role.
    await expect(dialog.getByTestId("invoice-preview")).toHaveText("This also raises the invoice.");
  } finally {
    await warehouse.context().close();
  }

  const desk = await pageAs(browser, ["orderdesk"]);
  try {
    // 1,000 at $1.50, and four pallets of 250 at $12.
    const dialog = await openDialog(desk);
    await expect(dialog.getByTestId("invoice-preview")).toContainText(
      /1,548\.00 before tax, with .*48\.00 for pallets/,
      { timeout: 20_000 },
    );
  } finally {
    await desk.context().close();
  }

  const { invoiceNo } = await rpc<{ invoiceNo: number }>(request, "createDespatch", shipment);
  const invoice = await rpc<{ goodsTotal: number }>(request, "getInvoice", { invoiceNo });
  expect(invoice.goodsTotal).toBe(1548);

  const accounts = await pageAs(browser, ["accounts"]);
  try {
    await accounts.goto(`/invoices/${invoiceNo}`);
    await accounts.getByRole("button", { name: "Issue", exact: true }).click();
    await expect(accounts.getByRole("dialog")).toContainText(/Issue .*\?/);
  } finally {
    await accounts.context().close();
  }
});

test("production is told who receives goods, and asks them to", async ({ browser, request }) => {
  const supplierCode = testCode();
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [
      {
        description: "ZZ strapping",
        quantity: 10,
        unitCode: "EAC",
        price: 20,
        dueOn: businessDaysFromToday(5),
      },
    ],
  });
  const page = await pageAs(browser, ["production"]);
  try {
    await page.goto("/goods-in");
    await expect(
      page.getByText("Receiving goods needs Purchasing, Warehouse / Shipping, Manager or Admin."),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: "Receive by supplier" })).toHaveCount(0);

    await page.goto(`/purchasing/${poNo}`);
    await page.getByRole("button", { name: "Ask to receive it" }).click();
    await expect(page.getByTestId("ask-receiveGoods").getByRole("status")).toContainText("Asked ");
  } finally {
    await page.context().close();
  }
});

test("purchasing's home has the decisions to make, not its own questions", async ({ browser }) => {
  const page = await pageAs(browser, ["purchasing"]);
  try {
    await page.goto("/");
    const queues = page.getByRole("list", { name: "Waiting on you" });
    await expect(queues.getByRole("link").first()).toBeVisible({ timeout: 30_000 });
    await expect(queues.getByRole("link", { name: /sent back/i })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Board decisions sent back" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("quoting converts a quote to an item, as only the order desk makes the order", async ({
  browser,
  request,
}) => {
  const { code } = await pendingItem(request);
  const quote = await rpc<{ quoteNo: number }>(request, "createQuote", {
    quoteType: "partition",
    customerCode: code,
    title: `ZZ hand off ${code}`,
  });
  const page = await pageAs(browser, ["estimating"]);
  try {
    await page.goto(`/quotes/${quote.quoteNo}`);
    await expect(page.getByRole("button", { name: "Convert to item" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("button", { name: "Convert to order" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});
