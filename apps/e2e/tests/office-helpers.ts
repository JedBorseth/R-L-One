import { press } from "./screen.ts";
import { expect, type Locator, type Page } from "@playwright/test";
import type { Rpc } from "./fixtures.ts";
import { addCode } from "./records.ts";
import { testCode } from "./test-codes.ts";

/** What the office's, the stock's and the setup screens' tests share. Made-up ZZ data only. */

type Scope = Page | Locator;
type Sent<Name extends keyof Rpc> = Parameters<Rpc[Name]>[0];

const pageOf = (scope: Scope) => ("page" in scope ? scope.page() : scope);

/** Waits until every placeholder of the page has made way for its records. */
export const loaded = (page: Page) => expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

/** Opens a page and waits for its records, which load once the page runs. */
export async function openLoaded(page: Page, path: string) {
  await page.goto(path);
  await loaded(page);
}

/** The sidebar. */
export const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main" });

/** The queues of a dashboard. */
export const queuesOf = (page: Page) => page.getByRole("list", { name: "Waiting on you" });

/** Picks `option` in the select called exactly `label`, and waits until its list has closed. */
export async function pick(scope: Scope, label: string, option: string | RegExp) {
  const page = pageOf(scope);
  await scope.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

/** What the boxes with these labels hold. */
export async function holds(
  scope: Scope,
  boxes: Readonly<Record<string, string | RegExp>>,
  { exact = false }: { exact?: boolean } = {},
) {
  for (const [label, value] of Object.entries(boxes)) {
    await expect(scope.getByLabel(label, { exact })).toHaveValue(value);
  }
}

/** The tab called `name` is the one that is open. */
export const tabIsOpen = (scope: Scope, name: string | RegExp, { exact = false } = {}) =>
  expect(scope.getByRole("tab", { name, exact })).toHaveAttribute("aria-selected", "true");

/**
 * Presses `button` until `opened` shows, and returns it. A page is drawn on the server first, and a
 * press before React has it does nothing.
 */
export async function pressUntil(
  scope: Scope,
  button: string | RegExp,
  opened: Locator,
  { exact = false }: { exact?: boolean } = {},
) {
  await expect(async () => {
    if (!(await opened.isVisible())) await press(scope, button, { exact, timeout: 5_000 });
    await expect(opened).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return opened;
}

/** A supplier called `name` and its code. Returns the code. */
export async function supplierNamed(
  rpc: Rpc,
  name: string,
  more: Partial<Sent<"createSupplier">> = {},
) {
  const code = testCode("", 10);
  await rpc.createSupplier({ code, name: `${name} ${code}`, ...more });
  return code;
}

type PoLines = Sent<"createPurchaseOrder">["lines"];

/** A sundry PO with these lines, to a supplier of its own. `lineIds` are its lines'. */
export async function sundryPo(rpc: Rpc, name: string, ...lines: NonNullable<PoLines>) {
  const supplierCode = await supplierNamed(rpc, name);
  const po = await rpc.createPurchaseOrder({ type: "sundry", supplierCode, lines });
  const lineIds = po.lines.map((line) => line.id);
  return { supplierCode, supplierName: `${name} ${supplierCode}`, poNo: po.poNo, lineIds };
}

/** A location of Setup > Codes. Returns its code. */
export async function newBay(rpc: Rpc) {
  const code = testCode("", 10);
  await addCode(rpc, "location", code, `ZZ e2e bay ${code}`);
  return code;
}

/** A part that is bought, such as tape: what Inventory calls a material. */
export const boughtPart = (rpc: Rpc, description = "ZZ e2e widget") =>
  rpc.createPart({ kind: "other", partNo: testCode("P-", 12), description });

/** Puts `quantity` of a part in a bay, on a pallet of its own. Returns the pallet. */
export const stockIn = (rpc: Rpc, locationCode: string, partId: number, quantity: number) =>
  rpc.adjustStock({
    partId,
    quantityDelta: quantity,
    locationCode,
    reasonText: "ZZ e2e opening stock",
    confirmSharedStock: true,
  });

/** Sheets of a grade, 30 x 60 in unless `size` says otherwise, at 1.25 each. None are in stock. */
export const sheetOf = (rpc: Rpc, materialId: number, size: Partial<Sent<"createPart">> = {}) =>
  rpc.createPart({
    kind: "board",
    materialId,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
    ...size,
  });

/** A file for a file box: a PDF with nothing on it. */
export const pdfFile = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n% ZZ test drawing\n"),
});

/** Makes `count` records, ten at a time; `make` is told which one it makes, from 0. */
export async function makeMany(count: number, make: (i: number) => Promise<unknown>) {
  for (let from = 0; from < count; from += 10) {
    await Promise.all(Array.from({ length: 10 }, (_, k) => make(from + k)));
  }
}
