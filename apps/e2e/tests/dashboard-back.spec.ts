import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

/**
 * A screen opened from the dashboard leads back to it (Trello card 61): "← Dashboard" by the
 * title and "Dashboard" as the first breadcrumb, through the screen's own tabs, and gone on
 * a record opened from there. ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 90_000 });

/** A ZZ customer's order, never acknowledged, so "Orders to acknowledge" has one. */
async function newOrder(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Back ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ back-link carton",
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
  });
  return { code, orderNo: created.order.orderNo };
}

const backLink = (page: Page) => page.getByTestId("back-to-dashboard");
const pageBack = (page: Page) =>
  page.locator("main [data-slot=page]").getByTestId("back-to-dashboard");
const crumbs = (page: Page) => page.getByRole("navigation", { name: "breadcrumb" });

test("a screen opened from the dashboard leads back to it", async ({ page, request }) => {
  const { code, orderNo } = await newOrder(request);

  // Opened straight from its address: no way back to a dashboard the user never saw.
  await page.goto("/orders");
  await expect(page.getByRole("heading", { level: 1, name: "Sales orders" })).toBeVisible();
  await expect(backLink(page)).toHaveCount(0);

  await page.goto("/");
  const queues = page.getByRole("list", { name: "Waiting on you" });
  await expect(queues).toBeVisible({ timeout: 30_000 });
  await queues.getByRole("link", { name: /^Orders to acknowledge: [1-9]/ }).click();
  // Everyone's orders, as the count has: not only the user's own accounts.
  await expect(page).toHaveURL(/\/orders\?view=acknowledge&rep=all$/);

  // By the title, and first in the breadcrumbs.
  await expect(pageBack(page)).toBeVisible();
  await expect(crumbs(page).getByRole("link").first()).toHaveText("Dashboard");

  // The list's own tabs keep it.
  await page.getByRole("tab", { name: "All orders" }).click();
  await expect(page).toHaveURL(/view=all/);
  await expect(pageBack(page)).toBeVisible();

  // A record opened from the list has its normal breadcrumbs instead.
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await page
    .getByRole("row")
    .filter({ hasText: String(orderNo) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: new RegExp(String(orderNo)) }),
  ).toBeVisible();
  await expect(backLink(page)).toHaveCount(0);

  // Browser back still works, and the list still leads to the dashboard.
  await page.goBack();
  await expect(page).toHaveURL(/\/orders\?/);
  await expect(pageBack(page)).toBeVisible();

  await pageBack(page).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(queues).toBeVisible();
  await expect(backLink(page)).toHaveCount(0);
});

test("the breadcrumb leads back to the dashboard tab the user was on", async ({ page }) => {
  await page.goto("/?dashboard=sales");
  await expect(page.getByRole("tab", { name: "Sales", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
    {
      timeout: 30_000,
    },
  );
  await page
    .locator("main [data-slot=page] header")
    .getByRole("link", { name: "Order book", exact: true })
    .click();
  await expect(page).toHaveURL(/\/orders$/);

  await crumbs(page).getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(/\/\?dashboard=sales$/);
  await expect(page.getByRole("tab", { name: "Sales", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
