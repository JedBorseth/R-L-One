import type { Page } from "@playwright/test";
import { newSupplier } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newStyle } from "./print-helpers.ts";
import { newQuote, openQuote, referenceOf, sees, sellsAt, typeIn } from "./quotes-helpers.ts";
import { customerNamed } from "./records.ts";
import { choose, linksTo, openPage, rowWith, says, shows } from "./screen.ts";

const newItem = (
  rpc: Rpc,
  customerCode: string,
  description: string,
  [length, width, depth]: readonly [number, number, number],
  design: Record<string, unknown> = {},
) =>
  rpc.createSpec({
    customerCode,
    description,
    length16ths: length * 16,
    width16ths: width * 16,
    depth16ths: depth * 16,
    ...design,
  });

/** Searches a customer's items by size, in the URL. */
const searchSize = (page: Page, customer: string, [l, w, d]: ReadonlyArray<string>, more = "") =>
  page.goto(
    `/specs/by-size?${new URLSearchParams({ l: `${l}`, w: `${w}`, d: `${d}`, customer })}${more}`,
  );

test("finds items within an inch of a size unless told otherwise, closest first", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Sizes");
  // The farthest first, so the newest item isn't what puts the closest on top.
  const far = await newItem(rpc, code, `ZZ far ${code}`, [8, 8, 3]);
  const near = await newItem(rpc, code, `ZZ near ${code}`, [8, 6.75, 3]);
  const exact = await newItem(rpc, code, `ZZ exact ${code}`, [8, 6, 3]);

  await openPage(page, "/specs/by-size", "Search items by size");
  await shows(
    page,
    "Enter a length, width and depth to search.",
    "Left blank, the tolerance is 1 inch",
  );

  // The search lives in the URL. The matches load in the browser only: once they show, React
  // has hydrated and the fields respond to typing.
  await searchSize(page, code, ["8", "6", "3"]);
  await expect(page.getByLabel("Length")).toHaveValue("8");
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(code);

  const table = page.getByRole("table");
  const row = (item: { specNo: string }) => rowWith(table, item.specNo);
  await expect(row(exact)).toContainText(`ZZ exact ${code}`);
  await says(row(near), `ZZ near ${code}`, "8 × 6.75 × 3", '0.75"');
  // 2" wider: past the default of 1".
  await expect(row(far)).toHaveCount(0);
  await expect(table.getByRole("row").nth(1)).toContainText(exact.specNo);
  await expect(table.getByRole("row").nth(2)).toContainText(near.specNo);

  // 0 is an exact search; a wider tolerance takes in the far one too.
  const tolerance = page.getByLabel("Tolerance (default 1)");
  await tolerance.fill("0");
  await expect(row(near)).toHaveCount(0);
  await expect(row(exact)).toBeVisible();
  await tolerance.fill("2");
  await expect(page).toHaveURL(/tol=(%22)?2(%22)?(&|$)/);
  await expect(row(far)).toBeVisible();
  await expect(table.getByRole("row").nth(3)).toContainText(far.specNo);
});

test("takes decimals or fractions, and shows the style and the board in their own columns", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Sizes");
  // newStyle names the style and its flute alike.
  const style = await newStyle(rpc, []);
  const flute = style.styleNo;
  const material = await rpc.createMaterial({
    grade: `ZZ ECT32 ${flute}`,
    description: "ZZ e2e board",
  });
  const mill = await newSupplier(rpc);
  const board = await sellsAt(rpc, mill.code, material.id, 100);
  const item = await newItem(rpc, code, `ZZ board ${code}`, [18.3125, 12.5, 10.5], {
    styleId: style.id,
    supplierMaterialId: board.id,
  });

  // Wide enough that the table leaves no column out: the cells are found by their place.
  await page.setViewportSize({ width: 1600, height: 900 });
  await searchSize(page, code, ["18.3125", "12.5", "10 1/2"], "&tol=0");
  const table = page.getByRole("table");
  const row = rowWith(table, item.specNo);
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell").nth(5)).toHaveText(style.styleNo);
  // The flute, then the grade without repeating it.
  await expect(row.getByRole("cell").nth(6)).toHaveText(`${flute}ZZ ECT32`);

  // The same size typed as a fraction, and one a sixteenth off.
  await page.getByLabel("Length").fill("18 5/16");
  await expect(page).toHaveURL(/l=18(\+|%20)5%2F16/);
  await expect(row).toBeVisible();
  await page.getByLabel("Length").fill("18 3/8");
  await expect(page.getByText("No items within the tolerance.")).toBeVisible();
});

test("lists an item's alternate reference, stock and date, and finds quotes not yet items", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Sizes");
  const item = await newItem(rpc, code, `ZZ on file ${code}`, [14, 9, 5], {
    altRef: `ZZ-ALT-${code}`,
  });
  // Two box quotes: one the size searched for, one half an inch longer. A third is far off.
  const quote = (title: string, L: number) =>
    rpc.createQuote({ quoteType: "slotted", customerCode: code, title, inputs: { L, W: 9, D: 5 } });
  const close = await quote(`ZZ close ${code}`, 14.5);
  const same = await quote(`ZZ same ${code}`, 14);
  const far = await quote(`ZZ far ${code}`, 30);

  // Wide enough that neither table leaves a column out.
  await page.setViewportSize({ width: 1600, height: 900 });
  await searchSize(page, code, ["14", "9", "5"]);

  const items = page.getByRole("region", { name: "Items", exact: true });
  const itemRow = rowWith(items, item.specNo);
  await expect(itemRow).toBeVisible();
  await sees(items, "columnheader", "Alt ref", "Stock", "Created");
  await expect(itemRow).toContainText(`ZZ-ALT-${code}`);

  // The quotes, closest first, each a link to its quote.
  const quotes = page.getByRole("region", { name: "Quotes not yet made into items" });
  const rows = quotes.getByRole("row");
  await says(rows.nth(1), same.reference, `ZZ same ${code}`);
  // What the quote worked out, beside its title: the style and the size.
  await expect(rows.nth(1)).toContainText("RSC 14 × 9 × 5");
  await expect(rows.nth(1).getByRole("cell").nth(7)).toHaveText("14 × 9 × 5");
  await expect(rows.nth(1)).toContainText("Draft");
  await says(rows.nth(2), close.reference, '0.5"');
  await expect(quotes.getByText(far.reference)).toHaveCount(0);

  await quotes.getByRole("link", { name: same.reference }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${same.quoteNo}$`));
  expect(await referenceOf(page)).toBe(same.reference);

  // A size no quote has.
  await searchSize(page, code, ["90", "9", "5"]);
  await expect(page.getByText("No quotes within the tolerance.")).toBeVisible();
});

test("narrows to one style, and the quote editor names items of the size being quoted", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Sizes");
  const style = await newStyle(rpc, []);
  // A size of its own, so what earlier runs left behind doesn't match it.
  const side = () => 20 + Math.floor(Math.random() * 480) / 16;
  const dims = [side(), side(), 7.5] as const;
  const styled = await newItem(rpc, code, `ZZ styled ${code}`, dims, { styleId: style.id });
  const plain = await newItem(rpc, code, `ZZ plain ${code}`, dims);

  const [l, w, d] = dims.map(String) as [string, string, string];
  await searchSize(page, code, [l, w, d]);
  const row = (item: { specNo: string }) => rowWith(page, item.specNo);
  await expect(row(plain)).toBeVisible();
  await choose(page, "Style", new RegExp(style.styleNo));
  await expect(row(plain)).toHaveCount(0);
  await expect(row(styled)).toBeVisible();

  const quote = await newQuote(rpc, { quoteType: "slotted", customerCode: code });
  await openQuote(page, quote);
  const hint = page.getByRole("region", { name: "Same size items" });
  await typeIn(page, { Length: l, Width: w, Depth: d });
  await says(hint, styled.specNo, plain.specNo);
  await linksTo(hint, "See same size items", /by-size/);
});

test("a size no item has leads from the items search to sizes close to it", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Sizes");
  const near = await newItem(rpc, code, `ZZ near ${code}`, [71, 53, 37]);
  await page.goto(`/specs?q=${encodeURIComponent("71 x 53 x 37.0625")}`);
  await page.getByRole("link", { name: "Look for sizes close to it" }).click({ timeout: 30_000 });
  await expect(page.getByLabel("Depth")).toHaveValue("37.0625");
  await expect(rowWith(page, near.specNo)).toBeVisible();
});
