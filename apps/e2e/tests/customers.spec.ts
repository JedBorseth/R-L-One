import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () => `ZZ${Date.now().toString(36).toUpperCase().slice(-6)}`;

/**
 * Open the page and wait until the customer list has loaded. The list renders
 * only in the browser, so once it shows, React has hydrated and the form works.
 */
async function openCustomers(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("table").or(page.getByText("No customers yet."))).toBeVisible();
}

async function addCustomer(page: Page, code: string, name: string) {
  await page.getByLabel("Code").fill(code);
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add" }).click();
}

test("creates a customer and shows it in the list", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);

  await addCustomer(page, code, "Playwright Test Co");

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Playwright Test Co");
  await expect(page.getByLabel("Code")).toHaveValue("");
});

test("rejects a duplicate account code", async ({ page }) => {
  const code = testCode();
  await openCustomers(page);

  const row = page.getByRole("row").filter({ hasText: code });
  await addCustomer(page, code, "First Co");
  await expect(row).toBeVisible();

  await addCustomer(page, code, "Second Co");
  await expect(page.getByText("Could not create the customer")).toBeVisible();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("First Co");
});
