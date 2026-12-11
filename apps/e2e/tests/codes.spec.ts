import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up code (tests only use codes starting with ZZ). */
const testCode = () => `ZZ${Date.now().toString(36).toUpperCase().slice(-6)}`;

test("adds, renames, retires and restores a code", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=area");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Code tables");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ test area");
  await page.getByRole("button", { name: "Save" }).click();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("ZZ test area");

  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue(code);
  await page.getByLabel("Description").fill("ZZ renamed area");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("ZZ renamed area");

  await row.getByRole("button", { name: "Retire" }).click();
  await expect(row).toHaveCount(0);

  // The box follows the URL, so it turns checked once the navigation lands.
  const includeRetired = page.getByLabel("Include retired");
  await includeRetired.click();
  await expect(includeRetired).toBeChecked();
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row.getByRole("button", { name: "Retire" })).toBeVisible();
});

test("refuses a malformed code", async ({ page }) => {
  await page.goto("/setup/codes?kind=area");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill("ZZ*BAD");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Codes are 1–20 characters")).toBeVisible();
});
