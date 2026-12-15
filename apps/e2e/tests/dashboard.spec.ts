import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Open the dashboard and wait until its data has loaded. The panels render only in the
 * browser, so once "Recent orders" shows, React has hydrated and the shell is interactive.
 */
async function openDashboard(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Recent orders" })).toBeVisible();
}

test("shows the headline figures and every panel", async ({ page }) => {
  await openDashboard(page);

  await expect(
    page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
  for (const label of ["Sales this month", "Jobs in production", "To issue"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  for (const panel of [
    "Late",
    "Orders taken",
    "Net sales",
    "Top customers",
    "Order intake",
    "Production load",
    "Needs attention",
  ]) {
    await expect(page.getByRole("heading", { level: 2, name: panel })).toBeVisible();
  }
});

test("the sidebar links to every area", async ({ page }) => {
  await openDashboard(page);

  const sidebar = page.locator("[data-sidebar=sidebar]");
  await sidebar.getByRole("link", { name: "Sales orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("navigation", { name: "breadcrumb" })).toContainText("Sales orders");

  await sidebar.getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("the command menu jumps to a screen", async ({ page }) => {
  await openDashboard(page);

  await page.getByRole("button", { name: /Jump to/ }).click();
  const menu = page.getByRole("dialog");
  await expect(menu).toBeVisible();
  await menu.getByPlaceholder(/search/i).fill("invoices");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/invoices$/);
  await expect(menu).toBeHidden();
});

test("switches between light and dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openDashboard(page);
  const html = page.locator("html");
  await expect(html).not.toHaveClass(/\bdark\b/);

  await page.getByRole("button", { name: "Toggle dark mode" }).click();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.reload();
  await expect(html).toHaveClass(/\bdark\b/);
});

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
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** An order taken today for a ZZ customer, due three days ago, with its works order. */
async function lateOrderToday(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Dashboard ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ dashboard carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ order: { orderNo: number }; line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 100, price: 1.5, dueOn: businessDaysFromToday(-3) },
  );
  return { code, orderNo: created.order.orderNo, woNo: created.line.worksOrderNo };
}

test("late jobs and orders taken lead to the lists behind them", async ({ page, request }) => {
  const { code, orderNo, woNo } = await lateOrderToday(request);
  await openDashboard(page);

  await expect(page.getByRole("link", { name: /^Late order lines: [1-9]/ })).toBeVisible();
  await page.getByRole("link", { name: /^Late jobs: [1-9]/ }).click();
  await expect(page).toHaveURL(/\/production\?late=true$/);
  await expect(page.getByText("Showing jobs past their due date only.")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: String(woNo) })).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: /^Today: / }).click();
  await expect(page).toHaveURL(/\/orders\?.*range=today/);
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: String(orderNo) })).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: /^Late order lines: / }).click();
  await expect(page).toHaveURL(/\/order-lines\?dueTo=/);
  await page.getByRole("textbox", { name: "Customer code" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: `${orderNo}/1` })).toBeVisible();
});
