import { expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

test("suggests signed-in staff where a field asks for one", async ({ page, browser }) => {
  // A colleague who has signed in. The test sign-in names them after their email.
  const name = `zz-mate-${testCode().toLowerCase()}`;
  const email = `${name}@rlpackaging.ca`;
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await signIn(other.request, email, ["sales"]);
  await other.close();

  // A filter: part of the name finds them, and Enter fills in their email.
  await page.goto("/crm");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const filter = page.getByRole("combobox", { name: "Assigned to" });
  await filter.fill(name.slice(0, -1));
  await expect(page.getByRole("option", { name: email })).toBeVisible();
  await filter.press("Enter");
  await expect(filter).toHaveValue(email);
  await expect(page.getByRole("listbox", { name: "Staff" })).toBeHidden();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(email)));

  // A dialog: Escape closes the suggestions, not the dialog, and a click picks.
  await page.getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  const assignee = dialog.getByRole("combobox", { name: "Assigned to" });
  await assignee.click();
  await expect(page.getByRole("listbox", { name: "Staff" })).toContainText("(you)");
  await assignee.press("Escape");
  await expect(page.getByRole("listbox", { name: "Staff" })).toBeHidden();
  await expect(dialog).toBeVisible();
  await assignee.fill(name);
  await page.getByRole("option", { name: email }).click();
  await expect(assignee).toHaveValue(email);
  await expect(dialog).toBeVisible();

  // A name field fills the name, and still takes somebody who isn't on the list.
  await page.goto("/setup/codes?kind=rep");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const description = page.getByRole("combobox", { name: "Description" });
  await description.fill(name);
  await expect(page.getByRole("listbox", { name: "Staff" })).toBeHidden();
  await description.fill(name.slice(0, -1));
  await page.getByRole("option", { name: email }).click();
  await expect(description).toHaveValue(name);
  await description.fill("ZZ Nobody Here");
  await expect(description).toHaveValue("ZZ Nobody Here");
});
