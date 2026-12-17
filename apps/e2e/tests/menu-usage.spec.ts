import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { openCommandMenu } from "./command-menu.ts";

/**
 * The ⌘K menu's "Most used" group. Uses are kept in the browser, so every test starts with
 * none. How they are scored is in apps/web/test/menu-usage.test.ts.
 */

test.use({ storageState: STAFF_STATE });

/** Opens the menu, and finds its "Most used" group. */
async function openMenu(page: Page) {
  const { menu, input } = await openCommandMenu(page);
  const mostUsed = menu.getByRole("group", { name: "Most used" });
  const option = (name: string) => menu.getByRole("option", { name, exact: true });
  const close = async () => {
    await page.keyboard.press("Escape");
    // Gone, not just closing: the next call would take a closing menu for an open one.
    await expect(input).toBeHidden();
  };
  return { menu, input, mostUsed, option, close };
}

/**
 * Loads a page and waits until it is hydrated, which the menu opening shows. Before that, a
 * sidebar link loads the whole page, and arriving that way isn't counted.
 */
async function start(page: Page) {
  await page.goto("/connect-claude");
  const { option, mostUsed, close } = await openMenu(page);
  await expect(option("Customers")).toBeAttached();
  await expect(mostUsed).toHaveCount(0);
  await close();
}

/** Goes to each screen in turn by its sidebar link. Their page headings match their links. */
async function visit(page: Page, ...screens: ReadonlyArray<string>) {
  const sidebar = page.getByRole("navigation", { name: "Main" });
  for (const screen of screens) {
    await sidebar.getByRole("link", { name: screen, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: screen, exact: true })).toBeVisible();
  }
}

test("lists a screen visited twice first, and only there", async ({ page }) => {
  test.slow(); // Several screens, each compiled on its first visit.
  await start(page);
  await visit(page, "Customers", "Samples", "CRM tasks");
  // Going back to Samples isn't a second use of it.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Samples", exact: true })).toBeVisible();
  await visit(page, "Customers", "CRM tasks");

  const expectCustomersFirst = async () => {
    const opened = await openMenu(page);
    // Samples, gone to once, isn't listed.
    await expect(opened.mostUsed.getByRole("option")).toHaveText(["Customers"]);
    await expect(opened.option("Customers")).toHaveCount(1);
    const first = opened.menu.getByRole("option").first();
    await expect(first).toHaveText("Customers");
    await expect(first).toHaveAttribute("aria-selected", "true");
    return opened;
  };
  await (await expectCustomersFirst()).close();

  await page.reload();
  const { input } = await expectCustomersFirst();
  await page.keyboard.press("Enter");
  await expect(input).toBeHidden();
  await expect(page).toHaveURL(/\/customers$/);
});

test("lists an action run twice, but not the screen already open", async ({ page }) => {
  test.slow(); // Several screens, each compiled on its first visit.
  await start(page);
  await visit(page, "Customers", "Samples", "Customers");

  for (let run = 0; run < 2; run++) {
    const { input, option } = await openMenu(page);
    await option("New sample request").click();
    await expect(input).toBeHidden();
    const form = page.getByRole("dialog", { name: "New sample request", exact: true });
    await expect(form).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(form).toBeHidden();
  }

  const onCustomers = await openMenu(page);
  await expect(onCustomers.mostUsed.getByRole("option")).toHaveText(["New sample request"]);
  await expect(onCustomers.option("New sample request")).toHaveCount(1);
  // Still in its own group.
  await expect(onCustomers.option("Customers")).toHaveCount(1);
  await onCustomers.close();

  // From another screen it is listed too. Of two used equally often, the latest comes first.
  await visit(page, "CRM tasks");
  const elsewhere = await openMenu(page);
  await expect(elsewhere.mostUsed.getByRole("option")).toHaveText([
    "New sample request",
    "Customers",
  ]);
});
