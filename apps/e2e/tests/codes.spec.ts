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

test("sets a unit's pricing quantity", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=unit");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ per thousand");
  await page.getByLabel("Priced per").fill("1000");
  await page.getByRole("button", { name: "Save" }).click();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("Quantity, priced per 1,000");

  await row.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Priced per")).toHaveValue("1000");
  await page.getByLabel("Measures").click();
  await page.getByRole("option", { name: "Weight" }).click();
  await page.getByLabel("Priced per").fill("0");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Weight, priced per lot");
  await row.getByRole("button", { name: "Retire" }).click();
});

test("sets a tax code's rate and splits it into GST and PST", async ({ page }) => {
  const code = testCode();
  await page.goto("/setup/codes?kind=tax_code");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Description").fill("ZZ test tax");
  await page.getByLabel("Rate (%)", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Save" }).click();
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row.getByRole("cell", { name: "5%", exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Split into parts" }).click();
  await page.getByLabel("Part 1 name").fill("GST");
  await page.getByLabel("Part 1 rate (%)").fill("5");
  await page.getByRole("button", { name: "Add a part" }).click();
  await page.getByLabel("Part 2 name").fill("PST");
  await page.getByLabel("Part 2 rate (%)").fill("7");
  await expect(page.getByLabel("Rate (%)", { exact: true })).toHaveValue("12");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("12% (GST 5% + PST 7%)");
  await row.getByRole("button", { name: "Retire" }).click();
});

test("sets a classification's margin range and a zone's delivery price", async ({ page }) => {
  const classification = testCode();
  await page.goto("/setup/codes?kind=classification");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(classification);
  await page.getByLabel("Margin from (%)").fill("30");
  await page.getByLabel("Margin to (%)").fill("20");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByText("The margin range runs from the lower to the higher %"),
  ).toBeVisible();
  await page.getByLabel("Margin from (%)").fill("20");
  await page.getByLabel("Margin to (%)").fill("30");
  await page.getByRole("button", { name: "Save" }).click();
  const row = page.getByRole("row").filter({ hasText: classification });
  await expect(row).toContainText("Margin 20% to 30%");
  await row.getByRole("button", { name: "Retire" }).click();

  const zone = testCode();
  await page.goto("/setup/codes?kind=zone");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.getByLabel("Code", { exact: true }).fill(zone);
  await page.getByLabel("Description").fill("ZZ test zone");
  await page.getByLabel("Delivery price").fill("45");
  await page.getByRole("button", { name: "Save" }).click();
  const zoneRow = page.getByRole("row").filter({ hasText: zone });
  await expect(zoneRow).toContainText("45.00");
  await zoneRow.getByRole("button", { name: "Retire" }).click();
});
