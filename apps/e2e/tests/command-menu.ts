import { expect, type Page } from "@playwright/test";

/**
 * Opens the ⌘K menu on a staff page. The shell is server-rendered, so this retries until a
 * click lands after hydration. It clicks the button because that only ever opens the menu:
 * ⌘K toggles it, and a retry on a slow machine closed a menu that had just opened.
 */
export async function openCommandMenu(page: Page) {
  const menu = page.getByRole("dialog");
  const input = menu.getByPlaceholder(/^Search screens/);
  await expect(async () => {
    if (!(await input.isVisible())) {
      await page.getByRole("button", { name: /^Jump to/ }).click({ timeout: 1000 });
    }
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  return { menu, input };
}
