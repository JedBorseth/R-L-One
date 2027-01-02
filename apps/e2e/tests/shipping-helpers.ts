import type { Locator, Page } from "@playwright/test";
import { openDialog } from "./screen.ts";

/** What is asked of line `ref` when less than is left of it ships: nothing is picked for you. */
export const restChoice = (dialog: Locator, ref: string) =>
  dialog.getByRole("radiogroup", { name: new RegExp(`line ${ref} ships short$`) });

/** Says the rest of line `ref` will follow, so the line stays open. */
export const restFollows = (dialog: Locator, ref: string) =>
  restChoice(dialog, ref)
    .getByRole("radio", { name: /^The rest will follow/ })
    .click();

/** Ticks these lines of a customer on the Shipping page and opens Create BOL for them. */
export async function createShipment(page: Page, code: string, ...refs: ReadonlyArray<string>) {
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  for (const ref of refs) {
    await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  }
  return openDialog(page, "Create shipment…", "Create BOL");
}
