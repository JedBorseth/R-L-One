import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";

test.use({ storageState: STAFF_STATE });
// The invoice register loads a year of invoices on a shared dev stack.
test.setTimeout(60_000);

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

/** Calls a staff RPC with the signed-in (admin) cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** An admin's ZZ order: 1,000 cartons at 1.50 ($1,500.00) with a $75.00 tooling charge. */
async function newOrder(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Access ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ access carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
    customerPo: `ZZPO-${code}`,
  });
  const { orderNo } = created.order;
  await rpc(request, "setOrderCharges", {
    orderNo,
    charges: [{ description: "ZZ tooling", value: 75 }],
  });
  return { code, orderNo };
}

test("read-only staff see an order without prices or edit controls", async ({
  browser,
  request,
}) => {
  const { code, orderNo } = await newOrder(request);
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto("/orders");
    await expect(page.getByRole("heading", { name: "Sales orders" })).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByText("Outstanding value")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Search" }).fill(code);
    const row = page.getByRole("row").filter({ hasText: String(orderNo) });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText("$");

    await page.goto(`/orders/${orderNo}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
    await expect(page.getByRole("row").filter({ hasText: "ZZ access carton" })).toContainText(
      "1,000",
    );
    await expect(page.getByText("ZZ tooling")).toBeVisible();
    await expect(page.getByText("$1,500.00")).toHaveCount(0);
    await expect(page.getByText("$75.00")).toHaveCount(0);
    await expect(page.getByText("Order value")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit customer PO" })).toHaveCount(0);
    // The line's menu opens the item and the job; nothing in it changes the order.
    await page.getByRole("button", { name: "Actions for line 1" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: /^Open item/ })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "View job sheet" })).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: /Amend|Edit PO|Buy from|Roll back|Cancel line|Print/ }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    // The acknowledgement prints without prices, and only order editors can mark it sent.
    await page.goto(`/orders/${orderNo}/acknowledgement`);
    const { text } = await downloadPdf(page);
    expect(text).toContain("ZZ access carton");
    expect(text).not.toContain("1,500.00");
    await expect(page.getByRole("button", { name: /Mark sent/ })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("the shop floor sees shipments but no invoices, prices or shipping controls", async ({
  browser,
  request,
}) => {
  const { orderNo } = await newOrder(request);
  const page = await pageAs(browser, ["shopfloor"]);
  try {
    await page.goto(`/orders/${orderNo}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
    await expect(page.getByRole("heading", { name: "Shipments" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Invoices" })).toHaveCount(0);
    await expect(page.getByText("$1,500.00")).toHaveCount(0);

    await page.goto("/despatch");
    await expect(page.getByRole("heading", { name: "Shipping", level: 1 })).toBeVisible();
    await expect(page.getByText("Pieces ready")).toBeVisible();
    await expect(page.getByText("Value ready")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /^Select line/ })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("read-only staff see invoices without amounts or accounting actions", async ({
  browser,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Access ${code}` });
  const invoice = await rpc<{ invoiceNo: number }>(request, "createManualInvoice", {
    customerCode: code,
    lines: [{ description: "ZZ access sundry", quantity: 1000, price: 0.55 }],
  });
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto("/invoices");
    await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "New manual invoice" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Invoiced by month" })).toHaveCount(0);
    await page.getByLabel("Search").fill(code);
    const row = page.getByRole("row").filter({ hasText: code });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText("$");
    await expect(page.getByLabel(`Select invoice ${invoice.invoiceNo}`)).toHaveCount(0);

    await row.click();
    const sheet = page.getByRole("dialog");
    await expect(
      sheet.getByRole("heading", { name: `Manual invoice ${invoice.invoiceNo}` }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(sheet.getByText("ZZ access sundry")).toBeVisible();
    await expect(sheet.getByText("$550.00")).toHaveCount(0);
    for (const name of ["Issue", "Mark posted", "Void", "Raise credit note"]) {
      await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
  } finally {
    await page.context().close();
  }
});
