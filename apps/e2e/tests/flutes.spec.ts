import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("adds a flute and changes it", async ({ page }) => {
  const code = testCode(6);
  await page.goto("/setup/flutes");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Flutes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  await page.getByRole("button", { name: "New flute" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Code").fill(code);
  await dialog.getByLabel("Description").fill("ZZ test flute");
  await dialog.getByLabel("Glue flap (in)").fill("1 1/4");
  await dialog.getByLabel("Thickness (in)").fill("3/16");
  await dialog.getByLabel("Stack height").fill("25");
  await dialog.getByRole("button", { name: "Add flute" }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("ZZ test flute");
  await expect(row).toContainText('1 1/4"');
  await expect(row).toContainText('3/16"');
  await expect(row).toContainText("25");

  await row.getByRole("button", { name: `Edit ${code}` }).click();
  await expect(dialog.getByLabel("Glue flap (in)")).toHaveValue("1 1/4");
  await dialog.getByLabel("Glue flap (in)").fill("1.5");
  await dialog.getByLabel("Active").uncheck();
  await dialog.getByRole("button", { name: "Save flute" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('1 1/2"');
  await expect(row).toContainText("Inactive");
});

test("checks a new flute's code and sizes", async ({ page }) => {
  const code = testCode(6);
  await page.goto("/setup/flutes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "New flute" }).click();
  await dialog.getByLabel("Code").fill(code);
  await dialog.getByLabel("Glue flap (in)").fill("1.3");
  await expect(dialog.getByText("Enter inches to the nearest 1/16")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add flute" })).toBeDisabled();
  await dialog.getByLabel("Glue flap (in)").fill("1 3/8");
  await dialog.getByRole("button", { name: "Add flute" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "New flute" }).click();
  await dialog.getByLabel("Code").fill(code);
  await expect(dialog.getByText("That flute already exists")).toBeVisible();
});
