import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { pickCustomer } from "./pickers.ts";
import { testCode } from "./test-codes.ts";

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

  for (const label of ["Sales this month", "Jobs in production", "To issue"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  for (const panel of [
    "Late",
    "At risk",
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

test("switches between light and dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openDashboard(page);
  const html = page.locator("html");
  await expect(html).not.toHaveClass(/\bdark\b/);

  const dark = page.getByRole("menuitemradio", { name: "Dark" });
  await expect(async () => {
    await page.getByTestId("user-menu").click();
    await expect(dark).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dark.click();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.reload();
  await expect(html).toHaveClass(/\bdark\b/);
});

/** An order taken today for a ZZ customer, due three days ago, with its works order. */
async function lateOrderToday(rpc: Rpc) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `ZZ Dashboard ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ dashboard carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(-3),
  });
  return { code, orderNo: created.order.orderNo, woNo: created.line.worksOrderNo };
}

test("late jobs and orders taken lead to the lists behind them", async ({ page, rpc }) => {
  const { code, orderNo, woNo } = await lateOrderToday(rpc);
  await openDashboard(page);

  await expect(page.getByRole("link", { name: /^Late order lines: [1-9]/ })).toBeVisible();
  await page.getByRole("link", { name: /^Late jobs: [1-9]/ }).click();
  await expect(page).toHaveURL(/\/production\?late=true$/);
  await expect(page.getByText("Showing jobs past their due date only.")).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: String(woNo) })).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: /^Today: / }).click();
  await expect(page).toHaveURL(/\/orders\?view=taken&range=today/);
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: String(orderNo) })).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: /^Late order lines: / }).click();
  await expect(page).toHaveURL(/\/order-lines\?dueTo=/);
  await pickCustomer(page, code);
  await expect(page.getByRole("row").filter({ hasText: `${orderNo}/1` })).toBeVisible();
});

test("the on-time figure opens the deliveries it counts, late ones not shipped included", async ({
  page,
  rpc,
}) => {
  const { code, orderNo } = await lateOrderToday(rpc);
  await openDashboard(page);
  await page.getByRole("link", { name: /^On-time shipping, this week/ }).click();
  await expect(page).toHaveURL(/\/reports\/on-time-shipping\?from=.*to=/);
  await expect(page.getByRole("heading", { level: 1, name: "On-time shipping" })).toBeVisible();
  const share = page.getByTestId("on-time-share");
  await expect(share).toContainText(/\d+ of \d+ on or before due|carried over from/);

  // One line, due and never shipped: on no BOL, and late all the same, once.
  const url = new URL(page.url());
  url.searchParams.set("customer", code);
  url.searchParams.set("from", businessDaysFromToday(-10));
  await page.goto(url.pathname + url.search);
  await expect(share).toHaveText("0% · 0 of 1 on or before due");
  const row = page.getByRole("row").filter({ hasText: `${orderNo}/1` });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Late, not all shipped");

  // From today on it is carried over, not today's 0%: here and over the shipped lines alike.
  const carried =
    /^No on-time figure: nothing from these dates to count yet\. 1 carried over from .+, still not all shipped\.$/;
  url.searchParams.set("from", url.searchParams.get("to")!);
  await page.goto(url.pathname + url.search);
  await expect(share).toHaveText(carried);
  await expect(row).toHaveCount(1);
  await page.goto(`/despatches${url.search}&view=lines`);
  await expect(share).toHaveText(carried);
});

test("the At risk panel lists the jobs and orders that are late", async ({ page, rpc }) => {
  await lateOrderToday(rpc);
  await openDashboard(page);
  const late = page.getByRole("table", { name: "Already late" });
  // The most overdue first: the new job may be past the ones it shows, so any row will do.
  await expect(late.getByRole("link").first()).toBeVisible();
  await late.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/(production|orders)\/\d+$/);
});
