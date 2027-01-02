import { expect, type Locator, type Page } from "@playwright/test";

/** What staff do on a screen again and again. `scope` is the page, or the part of it to look in. */

type Scope = Page | Locator;
type Name = string | RegExp;

const pageOf = (scope: Scope) => ("page" in scope ? scope.page() : scope);

/** The table row that says `text`. */
export const rowWith = (scope: Scope, text: Name) =>
  scope.getByRole("row").filter({ hasText: text });

/** Presses a button. */
export const press = (
  scope: Scope,
  button: Name,
  { exact = false, ...click }: { exact?: boolean; timeout?: number } = {},
) => scope.getByRole("button", { name: button, exact }).click(click);

/** Presses `button` and returns the dialog it opens. */
export async function openDialog(
  scope: Scope,
  button: Name,
  dialog?: Name,
  how?: Parameters<typeof press>[2],
) {
  await press(scope, button, how);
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
  await press(scope, button);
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
  await press(scope, button);
  await expect(scope.getByRole("alert")).toContainText(why);
}

/** What `part` of the screen says: each of these texts. */
export async function says(part: Locator, ...texts: ReadonlyArray<Name>) {
  for (const text of texts) await expect(part).toContainText(text);
}

/** The texts `part` of the screen shows: each can be seen. */
export async function shows(part: Scope, ...texts: ReadonlyArray<Name>) {
  for (const text of texts) await expect(part.getByText(text)).toBeVisible();
}

/** Where a link leads. */
export const linksTo = (
  scope: Scope,
  link: Name,
  href: Name,
  { exact = false }: { exact?: boolean } = {},
) => expect(scope.getByRole("link", { name: link, exact })).toHaveAttribute("href", href);

/** Opens a page and waits for its title. */
export async function openPage(page: Page, path: string, title: Name) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

/** What a PDF, a CSV file or any other text holds: each of these. */
export function contains(text: string | undefined, ...parts: ReadonlyArray<string>) {
  for (const part of parts) expect(text).toContain(part);
}
