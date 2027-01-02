import { expect, type Page } from "@playwright/test";
import { press } from "./screen.ts";

/**
 * Opens the ⌘K menu on a staff page. The shell is server-rendered, so this retries until a
 * click lands after hydration. It clicks the button because that only ever opens the menu:
 * ⌘K toggles it, and a retry on a slow machine closed a menu that had just opened.
 *
 * `input` is found in the page, not through the dialog role, so `expect(input).toBeHidden()`
 * waits until the menu has left the page. A form the menu opens is modal: it hides the menu from
 * role lookups while the menu is still fading out. For a moment after such a form appears the
 * closing menu still takes Escape, and does nothing with it, so a test that pressed Escape as
 * soon as the role lookup lost the menu left the form open.
 */
export async function openCommandMenu(page: Page) {
  const menu = page.getByRole("dialog");
  const input = page.getByPlaceholder(/^Search screens/);
  await expect(async () => {
    if (!(await input.isVisible())) {
      await press(page, /^Jump to/, { timeout: 1000 });
    }
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  return { menu, input };
}
