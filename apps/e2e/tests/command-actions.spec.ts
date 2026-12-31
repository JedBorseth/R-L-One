import { expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE, signIn } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";
import { rpc, testCode } from "./print-helpers.ts";

/** Actions run from the ⌘K menu. The records it finds are in global-search.spec.ts. */

test.use({ storageState: STAFF_STATE });

/** Types `text` into a freshly opened menu and presses Enter on the highlighted `option`. */
async function runFromMenu(page: Page, text: string, option: string) {
  const { menu, input } = await openCommandMenu(page);
  await input.fill(text);
  await expect(menu.getByRole("option", { name: option, exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  // Gone, not just closing: the next call would take a closing menu for an open one, and a
  // form it opened takes Escape for certain only once the menu has left (command-menu.ts).
  await expect(input).toBeHidden();
}

test("starts an item for the customer whose page is open", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Actions ${code}` });
  await page.goto(`/customers/${code}`);

  await runFromMenu(page, "new item", `New item for ${code}`);
  const form = page.getByRole("dialog", { name: "New item" });
  await expect(form).toBeVisible();
  // Still on the customer's page, with the form ready to type in.
  await expect(page).toHaveURL(new RegExp(`/customers/${code}$`));
  await expect(form.locator(":focus")).toHaveCount(1);

  await form.getByLabel("Description").fill("ZZ menu shipper");
  await form.getByRole("button", { name: "Create item" }).click();
  await expect(page).toHaveURL(/\/specs\/[A-Z]{2,5}\d+$/);
  await expect(form).toBeHidden();
});

test("opens the new order page", async ({ page }) => {
  await page.goto("/customers");
  await runFromMenu(page, "new order", "New sales order");
  await expect(page).toHaveURL(/\/orders\/new$/);
});

test("opens every other create form over the current page", async ({ page }) => {
  test.slow();
  await page.goto("/connect-claude");
  for (const [action, title] of [
    ["New sample request", "New sample request"],
    ["New customer", "New customer"],
    ["New CRM task", "New task"],
    ["New purchase order", "New purchase order"],
    ["New roll PO", "New roll PO"],
    ["New supplier", "New supplier"],
    ["New stock job", "New stock job"],
    ["New manual invoice", "New manual invoice"],
    ["New credit on account", "New credit on account"],
    ["Adjust stock", "Adjust stock"],
    ["New stock part", "New part"],
    ["New stocktake", "New stocktake"],
    ["New customer price increase", "New customer increase"],
    ["New supplier price increase", "New supplier increase"],
    ["New die", "New die"],
    ["New printing plate", "New printing plate"],
  ] as const) {
    await test.step(action, async () => {
      await runFromMenu(page, action, action);
      const form = page.getByRole("dialog", { name: title, exact: true });
      await expect(form).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(form).toBeHidden();
      await expect(page).toHaveURL(/\/connect-claude$/);
    });
  }
});

test("opens help for the screen, and finds a help page by what it is for", async ({ page }) => {
  await page.goto("/suppliers");
  // From the user menu: the pages about this screen, beside it.
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Help with this screen" }).click();
  const help = page.getByRole("dialog", { name: "Help", exact: true });
  await help
    .getByRole("button", { name: /^Suppliers/ })
    .first()
    .click();
  await expect(page.getByRole("dialog", { name: /^Suppliers/ })).toContainText("Where");
  await page.keyboard.press("Escape");

  // From ⌘K, in the words somebody would use.
  const { menu, input } = await openCommandMenu(page);
  await input.fill("return goods to supplier");
  await menu
    .getByRole("option", { name: /Return goods to a supplier/ })
    .first()
    .click();
  await expect(page.getByRole("dialog", { name: /Return goods to a supplier/ })).toBeVisible();
});

test("switches theme and folds the sidebar", async ({ page }) => {
  await page.goto("/");
  await runFromMenu(page, "dark mode", "Dark theme");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);

  const sidebar = page.locator('[data-slot="sidebar"]');
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
  // Not typed in full, so it waits for the record search before it takes the highlight.
  await runFromMenu(page, "toggle", "Toggle sidebar");
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
});

for (const [typed, title] of [
  ["confetti", "Throw confetti"],
  ["box rain", "Rain boxes"],
] as const) {
  test(`plays "${title}", then clears it away`, async ({ page }) => {
    await page.goto("/");
    await runFromMenu(page, typed, title);
    const canvas = page.locator("body > canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveCount(0, { timeout: 15_000 });
  });
}

test("the dancing Rolo stays out of the way, and Escape ends it", async ({ page }) => {
  await page.goto("/");
  await runFromMenu(page, "rolo", "Dancing Rolo");
  const canvas = page.locator("body > canvas");
  await expect(canvas).toBeVisible();
  // The page underneath still takes clicks.
  await page.locator('[data-slot="sidebar"]').getByRole("link", { name: "Customers" }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await page.keyboard.press("Escape");
  await expect(canvas).toHaveCount(0);
});

test("“save” saves nothing, at length", async ({ page }) => {
  await page.goto("/");
  await runFromMenu(page, "save", "Save");
  const dialog = page.getByRole("dialog");
  const onPage = (title: string) =>
    expect(dialog.getByRole("heading", { name: title, exact: true })).toBeVisible();
  const press = (name: string) => dialog.getByRole("button", { name, exact: true }).click();

  await onPage("Save");
  await press("Save");
  await press("Update");
  await press("Save changes");

  await onPage("Terms of save");
  // Leaving early asks first.
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await press("Save");

  await onPage("Save as");
  await dialog.getByRole("radio", { name: "Very saved" }).click();
  await press("Save");
  await press("Update instead");
  await press("Update");
  await press("Keep my other save");
  await dialog.getByRole("textbox", { name: "Type SAVE" }).fill("save");
  await press("Save");
  await press("Save update");
  await press("Update save");
  await press("Approve my save");
  for (const left of [3, 2, 1]) await press(`Save (${left})`);
  await onPage("Last one");
  await press("Save");
  await onPage("Last one, really");
  await press("Save");

  await onPage("Saved");
  await expect(dialog).toContainText(
    "Saved in 17 clicks. Nothing had changed, so nothing was saved.",
  );
  // Done, so Escape closes it without asking.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("offers nothing new to someone who can only look", async ({ browser }) => {
  const page = await pageAs(browser, ["readonly"]);
  try {
    await page.goto("/");
    const { menu, input } = await openCommandMenu(page);
    await expect(menu.getByRole("option", { name: "Sign out" })).toBeAttached();
    await expect(menu.getByRole("group", { name: "Actions" })).toHaveCount(0);
    await input.fill("new quote");
    await expect(menu.getByRole("option", { name: "New quote" })).toHaveCount(0);
  } finally {
    await page.context().close();
  }
});

test("“logout” signs out", async ({ page }) => {
  // Its own session: signing out revokes it, and the shared one is in use by other tests.
  await signIn(page.request);
  await page.goto("/");
  await runFromMenu(page, "logout", "Sign out");
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in/);
});
