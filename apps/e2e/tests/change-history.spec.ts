import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc } from "./print-helpers.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { testCode } from "./test-codes.ts";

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

  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("tabpanel", { name: "History", exact: true });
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

test("shows what was changed and removed on a Setup screen", async ({ page }) => {
  const name = testCode("H", 10);
  await page.goto("/setup/item-flags");
  // The flags list in the browser only: once they show, React has hydrated and New flag works.
  await expect(page.getByRole("button", { name: /^Edit / }).first()).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "New flag" }).click();
  const add = page.getByRole("dialog", { name: "New flag" });
  await add.getByLabel("Name").fill(name);
  await add.getByRole("button", { name: "Teal" }).click();
  await add.getByRole("button", { name: "Add flag" }).click();
  await expect(add).toBeHidden();
  // Taken away again, so other tests never see it: History still says it was there.
  const { flags } = await rpc<{ flags: ReadonlyArray<{ id: number; name: string }> }>(
    page.request,
    "listItemFlags",
    null,
  );
  await rpc(page.request, "deleteItemFlag", { id: flags.find((f) => f.name === name)!.id });

  await page.getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByRole("dialog", { name: "History" });
  const entries = history.getByTestId("history-entry").filter({ hasText: name });
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`Removed item flag ${name}`);
  await expect(entries.last()).toContainText(`Added item flag ${name}`);
  await expect(entries.last()).not.toContainText("System");
});
