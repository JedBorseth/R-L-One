import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newStyle, rpc, testCode } from "./print-helpers.ts";

/**
 * Search Items By Size (OrderlineBOX PCKe027): items of any customer within a tolerance of a
 * length, width and depth, closest first. Made-up ZZ customers and items only.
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
  await expect(page.getByLabel("Customer code")).toHaveValue(code);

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

  // Nothing within the default tolerance of a size no item has.
  await tolerance.fill("");
  await page.getByLabel("Length").fill("90");
  await expect(page.getByText("No items within the tolerance.")).toBeVisible();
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

  const query = new URLSearchParams({ l: "18.3125", w: "12.5", d: "10 1/2", customer: code });
  await page.goto(`/specs/by-size?${query.toString()}&tol=0`);
  const table = page.getByRole("table");
  const row = table.getByRole("row").filter({ hasText: item.specNo });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Difference",
    "Item",
    "Customer",
    "Customer ref",
    "Description",
    "Style",
    "Board",
    "Size (L × W × D)",
    "Status",
  ]);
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
