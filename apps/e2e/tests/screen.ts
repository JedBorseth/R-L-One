import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";

/** What staff do on a screen again and again. `scope` is the page, or the part of it to look in. */

type Scope = Page | Locator;
type Name = string | RegExp;

const pageOf = (scope: Scope) => ("page" in scope ? scope.page() : scope);

/** The table row that says `text`. */
export const rowWith = (scope: Scope, text: Name) =>
  scope.getByRole("row").filter({ hasText: text });

/** The table row of a job, an order or a PO: the one that links to its number. */
export const rowLinking = (page: Page, no: number) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: String(no), exact: true }) });

/** The panel of a page with this heading; `exact` when another heading starts the same. */
export const panelNamed = (page: Page, heading: Name, { exact = false } = {}) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact }) });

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

/** Presses `button` (its name, or the button) and reads the file it saves: its name, text and lines. */
export async function savedFile(page: Page, button: Name | Locator, { exact = false } = {}) {
  const named = typeof button === "string" || button instanceof RegExp;
  const saved = page.waitForEvent("download");
  await (named ? page.getByRole("button", { name: button, exact }) : button).click();
  const file = await saved;
  const text = (await readFile(await file.path(), "utf8")).replace(/^\uFEFF/, "");
  return { name: file.suggestedFilename(), text, lines: text.trimEnd().split(/\r?\n/) };
}

/** The page is no wider than the screen: nothing of it scrolls sideways. */
export async function fitsWidth(page: Page) {
  const tooWide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(tooWide).toBeLessThanOrEqual(0);
}

/** A picture of one pixel called `name`, for a file box: what a phone's camera would hand over. */
export const photo = (name: string) => ({
  name,
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
});

/** Signs on a signature pad: a squiggle across it. */
export async function signOn(pad: Locator) {
  const { mouse } = pad.page();
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error("no signature pad");
  await mouse.move(box.x + 30, box.y + box.height / 2);
  await mouse.down();
  await mouse.move(box.x + 90, box.y + 30, { steps: 5 });
  await mouse.move(box.x + 160, box.y + box.height - 30, { steps: 5 });
  await mouse.up();
}
