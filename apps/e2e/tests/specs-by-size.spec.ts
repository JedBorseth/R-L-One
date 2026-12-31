import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newStyle, rpc, testCode } from "./print-helpers.ts";
import { newQuote, openQuote } from "./quotes-helpers.ts";

/**
 * Search Items By Size (OrderlineBOX PCKe027): items of any customer within a tolerance of a
 * length, width and depth, closest first, and the quotes not yet made into items (in
 * OrderlineBOX a quote is a spec, so its search finds both). Made-up ZZ customers, items and
 * quotes only.
 */

test.use({ storageState: STAFF_STATE });

async function newItem(
  request: APIRequestContext,
  customerCode: string,
  description: string,
  [length, width, depth]: readonly [number, number, number],
  design: Record<string, unknown> = {},
) {
  return rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description,
    length16ths: length * 16,
    width16ths: width * 16,
    depth16ths: depth * 16,
    ...design,
  });
}

test("finds items within an inch of a size unless told otherwise, closest first", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sizes ${code}` });
  // The farthest first, so the newest item isn't what puts the closest on top.
  const far = await newItem(request, code, `ZZ far ${code}`, [8, 8, 3]);
  const near = await newItem(request, code, `ZZ near ${code}`, [8, 6.75, 3]);
  const exact = await newItem(request, code, `ZZ exact ${code}`, [8, 6, 3]);

  await page.goto("/specs/by-size");
  await expect(page.getByRole("heading", { name: "Search items by size", level: 1 })).toBeVisible();
  await expect(page.getByText("Enter a length, width and depth to search.")).toBeVisible();
  await expect(page.getByText("Left blank, the tolerance is 1 inch")).toBeVisible();

  // The search lives in the URL. The matches load in the browser only: once they show, React
  // has hydrated and the fields respond to typing.
  const query = new URLSearchParams({ l: "8", w: "6", d: "3", customer: code });
  await page.goto(`/specs/by-size?${query.toString()}`);
  await expect(page.getByLabel("Length")).toHaveValue("8");
  await expect(page.getByRole("combobox", { name: "Customer" })).toContainText(code);

  const table = page.getByRole("table");
  const row = (item: { specNo: string }) => table.getByRole("row").filter({ hasText: item.specNo });
  await expect(row(exact)).toContainText(`ZZ exact ${code}`, { timeout: 30_000 });
  await expect(row(near)).toContainText(`ZZ near ${code}`);
  await expect(row(near)).toContainText("8 × 6.75 × 3");
  await expect(row(near)).toContainText('0.75"');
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
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sizes ${code}` });
  // newStyle names the style and its flute alike.
  const style = await newStyle(request, []);
  const flute = style.styleNo;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ECT32 ${flute}`,
    description: "ZZ e2e board",
  });
  await rpc(request, "createSupplier", { code, name: `ZZ Mill ${code}` });
  const board = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const item = await newItem(request, code, `ZZ board ${code}`, [18.3125, 12.5, 10.5], {
    styleId: style.id,
    supplierMaterialId: board.id,
  });

  // Wide enough that the table leaves no column out: the cells are found by their place.
  await page.setViewportSize({ width: 1600, height: 900 });
  const query = new URLSearchParams({ l: "18.3125", w: "12.5", d: "10 1/2", customer: code });
  await page.goto(`/specs/by-size?${query.toString()}&tol=0`);
  const table = page.getByRole("table");
  const row = table.getByRole("row").filter({ hasText: item.specNo });
  await expect(row).toBeVisible({ timeout: 30_000 });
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
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sizes ${code}` });
  const item = await newItem(request, code, `ZZ on file ${code}`, [14, 9, 5], {
    altRef: `ZZ-ALT-${code}`,
  });
  // Two box quotes: one the size searched for, one half an inch longer. A third is far off.
  const quote = (title: string, L: number) =>
    rpc<{ quoteNo: number; reference: string }>(request, "createQuote", {
      quoteType: "slotted",
      customerCode: code,
      title,
      inputs: { L, W: 9, D: 5 },
    });
  const close = await quote(`ZZ close ${code}`, 14.5);
  const same = await quote(`ZZ same ${code}`, 14);
  const far = await quote(`ZZ far ${code}`, 30);

  // Wide enough that neither table leaves a column out.
  await page.setViewportSize({ width: 1600, height: 900 });
  const query = new URLSearchParams({ l: "14", w: "9", d: "5", customer: code });
  await page.goto(`/specs/by-size?${query.toString()}`);

  const items = page.getByRole("region", { name: "Items", exact: true });
  const itemRow = items.getByRole("row").filter({ hasText: item.specNo });
  await expect(itemRow).toBeVisible({ timeout: 30_000 });
  await expect(items.getByRole("columnheader", { name: "Alt ref" })).toBeVisible();
  await expect(items.getByRole("columnheader", { name: "Stock" })).toBeVisible();
  await expect(items.getByRole("columnheader", { name: "Created" })).toBeVisible();
  await expect(itemRow).toContainText(`ZZ-ALT-${code}`);

  // The quotes, closest first, each a link to its quote.
  const quotes = page.getByRole("region", { name: "Quotes not yet made into items" });
  const rows = quotes.getByRole("row");
  await expect(rows.nth(1)).toContainText(same.reference);
  await expect(rows.nth(1)).toContainText(`ZZ same ${code}`);
  // What the quote worked out, beside its title: the style and the size.
  await expect(rows.nth(1)).toContainText("RSC 14 × 9 × 5");
  await expect(rows.nth(1).getByRole("cell").nth(7)).toHaveText("14 × 9 × 5");
  await expect(rows.nth(1)).toContainText("Draft");
  await expect(rows.nth(2)).toContainText(close.reference);
  await expect(rows.nth(2)).toContainText('0.5"');
  await expect(quotes.getByText(far.reference)).toHaveCount(0);

  await quotes.getByRole("link", { name: same.reference }).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${same.quoteNo}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: `Quote ${same.reference}` }),
  ).toBeVisible();

  // A size no quote has.
  await page.goto(`/specs/by-size?l=90&w=9&d=5&customer=${code}`);
  await expect(page.getByText("No quotes within the tolerance.")).toBeVisible({ timeout: 30_000 });
});

test("narrows to one style, and the quote editor names items of the size being quoted", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sizes ${code}` });
  const style = await newStyle(request, []);
  // A size of its own, so what earlier runs left behind doesn't match it.
  const side = () => 20 + Math.floor(Math.random() * 480) / 16;
  const dims = [side(), side(), 7.5] as const;
  const styled = await newItem(request, code, `ZZ styled ${code}`, dims, { styleId: style.id });
  const plain = await newItem(request, code, `ZZ plain ${code}`, dims);

  const [l, w, d] = dims.map(String) as [string, string, string];
  await page.goto(`/specs/by-size?${new URLSearchParams({ l, w, d, customer: code }).toString()}`);
  const row = (item: { specNo: string }) => page.getByRole("row").filter({ hasText: item.specNo });
  await expect(row(plain)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("combobox", { name: "Style" }).click();
  await page.getByRole("option", { name: new RegExp(style.styleNo) }).click();
  await expect(row(plain)).toHaveCount(0);
  await expect(row(styled)).toBeVisible();

  const quote = await newQuote(request, {
    quoteType: "slotted",
    customerCode: code,
    title: "ZZ same size",
  });
  await openQuote(page, quote);
  const hint = page.getByRole("region", { name: "Same size items" });
  await page.getByRole("textbox", { name: "Length" }).fill(l);
  await page.getByRole("textbox", { name: "Width" }).fill(w);
  await page.getByRole("textbox", { name: "Depth" }).fill(d);
  await expect(hint).toContainText(styled.specNo);
  await expect(hint).toContainText(plain.specNo);
  await expect(hint.getByRole("link", { name: "See same size items" })).toHaveAttribute(
    "href",
    /by-size/,
  );
});

test("a size no item has leads from the items search to sizes close to it", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sizes ${code}` });
  const near = await newItem(request, code, `ZZ near ${code}`, [71, 53, 37]);
  await page.goto(`/specs?q=${encodeURIComponent("71 x 53 x 37.0625")}`);
  await page.getByRole("link", { name: "Look for sizes close to it" }).click({ timeout: 30_000 });
  await expect(page.getByLabel("Depth")).toHaveValue("37.0625");
  await expect(page.getByRole("row").filter({ hasText: near.specNo })).toBeVisible();
});
