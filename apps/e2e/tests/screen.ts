import { expect, type Locator, type Page } from "@playwright/test";

/** What staff do on a screen again and again. `scope` is the page, or the part of it to look in. */

type Scope = Page | Locator;
type Name = string | RegExp;

const pageOf = (scope: Scope) => ("page" in scope ? scope.page() : scope);

/** The table row that says `text`. */
export const rowWith = (scope: Scope, text: Name) =>
  scope.getByRole("row").filter({ hasText: text });

/** Presses `button` and returns the dialog it opens. */
export async function openDialog(
  scope: Scope,
  button: Name,
  dialog?: Name,
  { exact = false, ...click }: { exact?: boolean; timeout?: number } = {},
) {
  await scope.getByRole("button", { name: button, exact }).click(click);
  return pageOf(scope).getByRole("dialog", dialog === undefined ? {} : { name: dialog });
}

/** Picks `option` in the select called `label`; `exact` when other options start the same. */
export async function choose(
  scope: Scope,
  label: Name,
  option: Name,
  { exact = false }: { exact?: boolean } = {},
) {
  await scope.getByRole("combobox", { name: label }).click();
  await pageOf(scope).getByRole("option", { name: option, exact }).click();
}

/** Opens the menu `button` has, and picks `item` in it. */
export async function pickAction(scope: Scope, button: Name, item: Name) {
  await scope.getByRole("button", { name: button }).click();
  await pageOf(scope).getByRole("menuitem", { name: item }).click();
}

/** Types into the boxes with these labels, in this order. */
export async function fillIn(
  scope: Scope,
  boxes: Readonly<Record<string, string>>,
  { exact = false }: { exact?: boolean } = {},
) {
  for (const [label, value] of Object.entries(boxes)) {
    await scope.getByLabel(label, { exact }).fill(value);
  }
}

/** Presses `button`, which is refused: the alert says `why`. */
export async function isRefused(scope: Scope, button: Name, why: Name) {
  await scope.getByRole("button", { name: button }).click();
  await expect(scope.getByRole("alert")).toContainText(why);
}

/** What `part` of the screen says: each of these texts. */
export async function says(part: Locator, ...texts: ReadonlyArray<Name>) {
  for (const text of texts) await expect(part).toContainText(text);
}
