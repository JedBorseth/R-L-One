import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { queuesOf, tabIsOpen } from "./office-helpers.ts";
import { orderedItem } from "./records.ts";
import { openPage, rowWith } from "./screen.ts";

/**
 * A screen opened from the dashboard leads back to it (Trello card 61): "← Dashboard" by the
 * title and "Dashboard" as the first breadcrumb, through the screen's own tabs, and gone on
 * a record opened from there. ZZ data only.
 */
test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 90_000 });

const backLink = (page: Page) => page.getByTestId("back-to-dashboard");
const pageBack = (page: Page) =>
  page.locator("main [data-slot=page]").getByTestId("back-to-dashboard");
const crumbs = (page: Page) => page.getByRole("navigation", { name: "breadcrumb" });

test("a screen opened from the dashboard leads back to it", async ({ page, rpc }) => {
  // Never acknowledged, so "Orders to acknowledge" has one.
  const { code, orderNo } = await orderedItem(rpc, "ZZ Back");

  // Opened straight from its address: no way back to a dashboard the user never saw.
  await openPage(page, "/orders", "Sales orders");
  await expect(backLink(page)).toHaveCount(0);

  await page.goto("/");
  const queues = queuesOf(page);
  await expect(queues).toBeVisible();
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
  await rowWith(page, String(orderNo)).click();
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
  await tabIsOpen(page, "Sales", { exact: true });
  await page
    .locator("main [data-slot=page] header")
    .getByRole("link", { name: "Order book", exact: true })
    .click();
  await expect(page).toHaveURL(/\/orders$/);

  await crumbs(page).getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(/\/\?dashboard=sales$/);
  await tabIsOpen(page, "Sales", { exact: true });
});
