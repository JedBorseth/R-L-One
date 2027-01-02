import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";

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
  await closeWith(dialog, "Add flute");

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("ZZ test flute");
  await expect(row).toContainText('1.25"');
  await expect(row).toContainText('0.1875"');
  await expect(row).toContainText("25");

  await row.getByRole("button", { name: `Edit ${code}` }).click();
  await expect(dialog.getByLabel("Glue flap (in)")).toHaveValue("1.25");
  await dialog.getByLabel("Glue flap (in)").fill("1.5");
  await dialog.getByLabel("Active").uncheck();
  await closeWith(dialog, "Save flute");
  await expect(row).toContainText('1.5"');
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
  await expect(dialog.getByText("Enter inches in steps of 0.0625")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add flute" })).toBeDisabled();
  await dialog.getByLabel("Glue flap (in)").fill("1 3/8");
  await closeWith(dialog, "Add flute");

  await page.getByRole("button", { name: "New flute" }).click();
  await dialog.getByLabel("Code").fill(code);
  await expect(dialog.getByText("That flute already exists")).toBeVisible();
});
