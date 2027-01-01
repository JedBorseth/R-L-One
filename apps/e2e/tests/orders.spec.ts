import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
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
    exit?: { _tag: string; value?: unknown; cause?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A customer with one approved spec and one open order line due a week ago. */
async function lateOrder(request: APIRequestContext, customerPo?: string) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Orders ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ test carton",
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
    dueOn: businessDaysFromToday(-7),
    customerPo: customerPo ?? `ZZPO-${code}`,
  });
  return { code, specNo: spec.specNo, orderNo: created.order.orderNo };
}

async function openOrderBook(page: Page) {
  await page.goto("/orders");
  await expect(page.getByRole("heading", { name: "Sales orders" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
}

test("the order book lists an open order and opens it", async ({ page, request }) => {
  const { code, orderNo } = await lateOrder(request);
  await openOrderBook(page);

  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(orderNo) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`ZZPO-${code}`);
  await expect(row).toContainText("Late");
  await expect(row).toContainText("7 days late");
  await expect(row).toContainText("$1,500.00");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await expect(page.getByText(`PO ZZPO-${code}`)).toBeVisible();
  const line = page.getByRole("row").filter({ hasText: "ZZ test carton" });
  await expect(line).toContainText("1,000");
  await expect(line).toContainText("Late");
  await expect(page.getByText("Nothing has shipped on this order yet.")).toBeVisible();
});

test("the tiles sum up the open book, this month's orders and overdue lines", async ({
  page,
  request,
}) => {
  await lateOrder(request);
  await openOrderBook(page);

  const tile = (label: string) =>
    page.locator("section").filter({ has: page.getByText(label, { exact: true }) });
  await expect(tile("Open orders")).toContainText(/\d+\s*for \d+ customers?/);
  await expect(tile("Outstanding value")).toContainText("still to ship on open lines");
  await expect(tile("Orders this month")).toContainText(/\d/);
  // Compact view, the default, leaves the sparkline out to keep the tile one short row.
  await expect(page.getByLabel("Orders per month, last six months")).toBeAttached();
  // The order above has a line a week late, so something is past due.
  await expect(tile("Overdue lines")).toContainText(/past due/);
});

test("the status filter and the All orders tab change what is listed", async ({
  page,
  request,
}) => {
  const { code, orderNo } = await lateOrder(request);
  await openOrderBook(page);
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(orderNo) });
  await expect(row).toBeVisible();

  const statusFilter = page.getByRole("button", { name: /^Filter by Status/ });
  await statusFilter.click();
  await page.getByRole("option", { name: /Complete/ }).click();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(page.getByText("No orders match")).toBeVisible();

  // Adding the order's own status brings it back: the filter keeps any selected status.
  await statusFilter.click();
  await page.getByRole("option", { name: /^Open/ }).click();
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();

  await page.getByRole("button", { name: "Reset" }).click();
  await page.getByRole("tab", { name: "All orders" }).click();
  await expect(page).toHaveURL(/view=all/);
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(row).toBeVisible();
});

test("Orders this month opens the orders it counts, cancelled ones left out", async ({
  page,
  request,
}) => {
  const { code, specNo, orderNo } = await lateOrder(request);
  const cancelled = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(5),
  });
  await rpc(request, "cancelSalesOrder", { orderNo: cancelled.order.orderNo });
  const row = (no: number) => page.getByRole("row").filter({ hasText: String(no) });

  await openOrderBook(page);
  await page.getByRole("link", { name: "Orders this month" }).click();
  await expect(page).toHaveURL(/\/orders\?.*view=taken/);
  await expect(page).toHaveURL(/range=month/);
  await expect(page.getByRole("tab", { name: "Orders taken" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const search = page.getByRole("textbox", { name: "Search" });
  await search.fill(code);
  await expect(row(orderNo)).toBeVisible();
  await expect(row(cancelled.order.orderNo)).toHaveCount(0);
  await expect(page.getByTestId("list-count")).toHaveText("1 order");

  // The cancelled one is a tab away.
  await page.getByRole("tab", { name: "All orders" }).click();
  await expect(row(cancelled.order.orderNo)).toContainText("Cancelled");
  await expect(row(orderNo)).toBeVisible();
});

test("a long customer PO in the heading takes more lines on a phone", async ({ page, request }) => {
  const customerPo = `ZZ-PAPERWORK-${"0123456789-".repeat(6)}END`;
  const { orderNo } = await lateOrder(request, customerPo);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/orders/${orderNo}`);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText(customerPo, { timeout: 30_000 });
  await expect(heading).toContainText("Late");
  // All of it is on the screen, from edge to edge.
  const box = (await heading.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await heading.evaluate((h) => h.scrollWidth - h.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("an unknown order number says so", async ({ page }) => {
  await page.goto("/orders/999999999");
  await expect(page.getByText("Order 999999999 doesn't exist")).toBeVisible();
  await page.getByRole("link", { name: "Order book", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);
});

test("an order steps to the next and previous one in the list as it was searched", async ({
  page,
  request,
}) => {
  const { code, specNo, orderNo } = await lateOrder(request);
  const again = async () =>
    (
      await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
        specNo,
        quantity: 1000,
        price: 1.5,
        dueOn: businessDaysFromToday(5),
      })
    ).order.orderNo;
  const second = await again();
  const third = await again();

  await page.goto(`/orders?q=${code}&sort=orderNo`);
  await page
    .getByRole("row")
    .filter({ hasText: String(second) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/orders/${second}$`));
  const steps = page.getByRole("navigation", { name: "Through the orders list" });
  await expect(steps).toContainText("2 of 3");

  await steps.getByRole("link", { name: "Next order" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${third}$`));
  await expect(steps).toContainText("3 of 3");
  await expect(steps.getByRole("button", { name: "Next order" })).toBeDisabled();

  await steps.getByRole("link", { name: "Previous order" }).click();
  await steps.getByRole("link", { name: "Previous order" }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(steps).toContainText("1 of 3");
});
