import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** The record of changes (docs/change-history.md): an edit shows in the record's History. */
test("shows who changed a customer, and the field before and after", async ({ page }) => {
  const { code, name } = await newCustomer(page.request);
  await page.goto(`/customers/${code}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: new RegExp(`Edit ${name}`) });
  await edit.getByLabel("Name", { exact: true }).fill(`${name} Renamed`);
  await edit.getByLabel("Payment terms").fill("Net 45");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: `${name} Renamed` })).toBeVisible();

  await page.getByRole("button", { name: "History" }).click();
  const history = page.getByRole("dialog", { name: "History" });
  const entries = history.getByTestId("history-entry");
  const changed = entries.first();
  await expect(changed).toContainText("Changed customer");
  await expect(changed).toContainText("Payment terms");
  await expect(changed).toContainText("Net 45");
  await expect(changed).toContainText(name);
  await expect(changed).toContainText(`${name} Renamed`);
  // Made by the signed-in member of staff, not "System".
  await expect(changed).not.toContainText("System");
  await expect(entries.last()).toContainText("Created customer");
});
