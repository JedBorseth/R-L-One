import type { Locator } from "@playwright/test";

/** What is asked of line `ref` when less than is left of it ships: nothing is picked for you. */
export const restChoice = (dialog: Locator, ref: string) =>
  dialog.getByRole("radiogroup", { name: new RegExp(`line ${ref} ships short$`) });

/** Says the rest of line `ref` will follow, so the line stays open. */
export const restFollows = (dialog: Locator, ref: string) =>
  restChoice(dialog, ref)
    .getByRole("radio", { name: /^The rest will follow/ })
    .click();
