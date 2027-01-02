import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { fillIn, openDialog, press, rowWith, says } from "./screen.ts";

test("adds a flute and changes it", async ({ page }) => {
  const code = testCode(6);
  await page.goto("/setup/flutes");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Flutes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

  const dialog = await openDialog(page, "New flute");
  await fillIn(dialog, {
    Code: code,
    Description: "ZZ test flute",
    "Glue flap (in)": "1 1/4",
    "Thickness (in)": "3/16",
    "Stack height": "25",
  });
  await closeWith(dialog, "Add flute");

  const row = rowWith(page, code);
  await says(row, "ZZ test flute", '1.25"', '0.1875"', "25");

  await press(row, `Edit ${code}`);
  await expect(dialog.getByLabel("Glue flap (in)")).toHaveValue("1.25");
  await dialog.getByLabel("Glue flap (in)").fill("1.5");
  await dialog.getByLabel("Active").uncheck();
  await closeWith(dialog, "Save flute");
  await says(row, '1.5"', "Inactive");
});

test("checks a new flute's code and sizes", async ({ page }) => {
  const code = testCode(6);
  await page.goto("/setup/flutes");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const dialog = page.getByRole("dialog");

  await press(page, "New flute");
  await fillIn(dialog, { Code: code, "Glue flap (in)": "1.3" });
  await expect(dialog.getByText("Enter inches in steps of 0.0625")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add flute" })).toBeDisabled();
  await dialog.getByLabel("Glue flap (in)").fill("1 3/8");
  await closeWith(dialog, "Add flute");

  await press(page, "New flute");
  await dialog.getByLabel("Code").fill(code);
  await expect(dialog.getByText("That flute already exists")).toBeVisible();
});
