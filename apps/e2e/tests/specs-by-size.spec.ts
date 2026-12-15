import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Search Items By Size (OrderlineBOX PCKe027): items of any customer within a tolerance of a
 * length, width and depth, closest first. Made-up ZZ customers and items only.
 */

test.use({ storageState: STAFF_STATE });

async function newItem(
  request: APIRequestContext,
  customerCode: string,
  description: string,
  [length16ths, width16ths, depth16ths]: readonly [number, number, number],
) {
  return rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description,
    length16ths,
    width16ths,
    depth16ths,
  });
}

test("finds items near a size, closest first, and leaves out those beyond the tolerance", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Sizes ${code}` });
  const exact = await newItem(request, code, `ZZ exact ${code}`, [293, 200, 168]);
  const near = await newItem(request, code, `ZZ near ${code}`, [301, 200, 168]);
  const far = await newItem(request, code, `ZZ far ${code}`, [400, 200, 168]);

  await page.goto("/specs/by-size");
  await expect(page.getByRole("heading", { name: "Search items by size", level: 1 })).toBeVisible();
  await expect(page.getByText("Enter a length, width and depth to search.")).toBeVisible();

  // The search lives in the URL, sizes typed as staff type them. The matches load in the
  // browser only: once they show, React has hydrated and the fields respond to typing.
  const query = new URLSearchParams({ l: "18 5/16", w: "12.5", d: "10 1/2", customer: code });
  await page.goto(`/specs/by-size?${query.toString()}`);
  await expect(page.getByLabel("Length")).toHaveValue("18 5/16");
  await expect(page.getByLabel("Customer code")).toHaveValue(code);

  const table = page.getByRole("table");
  const exactRow = table.getByRole("row").filter({ hasText: `ZZ exact ${code}` });
  const nearRow = table.getByRole("row").filter({ hasText: `ZZ near ${code}` });
  await expect(exactRow).toContainText(exact.specNo, { timeout: 30_000 });
  await expect(exactRow).toContainText('0"');
  await expect(exactRow).toContainText("18 5/16 × 12 1/2 × 10 1/2");
  await expect(nearRow).toContainText(near.specNo);
  await expect(nearRow).toContainText('1/2"');
  await expect(nearRow).toContainText("18 13/16 × 12 1/2 × 10 1/2");
  await expect(table.getByRole("row").filter({ hasText: far.specNo })).toHaveCount(0);
  // Closest first: the exact match is the first data row.
  await expect(table.getByRole("row").nth(1)).toContainText(`ZZ exact ${code}`);

  // A wider tolerance takes in the far one too (6.6875" longer).
  await page.getByLabel("Tolerance (default 3)").fill("7");
  await expect(page).toHaveURL(/tol=(%22)?7(%22)?(&|$)/);
  await expect(table.getByRole("row").filter({ hasText: `ZZ far ${code}` })).toContainText(
    '6 11/16"',
  );

  // Nothing within a tight tolerance of a size no item has.
  await page.getByLabel("Tolerance (default 3)").fill("");
  await page.getByLabel("Length").fill("90");
  await expect(page.getByText("No items within the tolerance.")).toBeVisible();
});
