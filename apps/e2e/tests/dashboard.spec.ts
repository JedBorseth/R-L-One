import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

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
  for (const label of ["Sales this month", "Open order book", "Jobs in production", "To issue"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  for (const panel of [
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
