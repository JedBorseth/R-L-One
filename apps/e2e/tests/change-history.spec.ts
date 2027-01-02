import { expect, test } from "./fixtures.ts";
import { newCustomer } from "./quotes-helpers.ts";
import { closeWith } from "./records.ts";
import { openDialog, openPage, press, says } from "./screen.ts";
import { testCode } from "./test-codes.ts";

/** The record of changes (docs/change-history.md): an edit shows in the record's History. */
test("shows who changed a customer, and the field before and after", async ({ page, rpc }) => {
  const { code, name } = await newCustomer(rpc);
  await openPage(page, `/customers/${code}`, name);

  const edit = await openDialog(page, "Edit", new RegExp(`Edit ${name}`));
  await edit.getByLabel("Name", { exact: true }).fill(`${name} Renamed`);
  await edit.getByLabel("Payment terms").fill("Net 45");
  await closeWith(edit, "Save");
  await expect(page.getByRole("heading", { level: 1, name: `${name} Renamed` })).toBeVisible();

  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("tabpanel", { name: "History", exact: true });
  const entries = history.getByTestId("history-entry");
  const changed = entries.first();
  await says(changed, "Changed customer", "Payment terms", "Net 45", name, `${name} Renamed`);
  // Made by the signed-in member of staff, not "System".
  await expect(changed).not.toContainText("System");
  await expect(entries.last()).toContainText("Created customer");
});

test("shows what was changed and removed on a Setup screen", async ({ page, rpc }) => {
  const name = testCode("H", 10);
  await page.goto("/setup/item-flags");
  // The flags list in the browser only: once they show, React has hydrated and New flag works.
  await expect(page.getByRole("button", { name: /^Edit / }).first()).toBeVisible();
  const add = await openDialog(page, "New flag", "New flag");
  await add.getByLabel("Name").fill(name);
  await press(add, "Teal");
  await closeWith(add, "Add flag");
  // Taken away again, so other tests never see it: History still says it was there.
  const { flags } = await rpc.listItemFlags();
  await rpc.deleteItemFlag({ id: flags.find((f) => f.name === name)!.id });

  const history = await openDialog(page, "History", "History", { exact: true });
  const entries = history.getByTestId("history-entry").filter({ hasText: name });
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`Removed item flag ${name}`);
  await expect(entries.last()).toContainText(`Added item flag ${name}`);
  await expect(entries.last()).not.toContainText("System");
});
