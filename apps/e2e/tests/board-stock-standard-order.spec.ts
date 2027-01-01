import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Board stock's stock sheet re-order (Trello card 66): the quantity typed as sheets or MSF, the
 * price per MSF and per sheet with the line total, "No price on file" without one, and each
 * size's standard order, set through its settings (gear) and used when it is re-ordered.
 * ZZ data only.
 */

/**
 * A ZZ grade and a 48 × 80.5 in stock sheet of it (26.833 ft²) with a minimum of 100 and none
 * on hand, sold by a ZZ mill at `bands` (none: the mill has no price for it).
 */
async function sheetSoldBy(
  request: APIRequestContext,
  bands: ReadonlyArray<{ fromFt2: number; toFt2: number; pricePerMsf: number }> | null,
) {
  const code = testCode(8);
  const mill = { code: testCode(10), name: `ZZ Mill ${code}` };
  await rpc(request, "createSupplier", { code: mill.code, name: mill.name });
  const grade = `ZZ ${code} C`;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e stock board",
    ect: 32,
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: mill.code,
    ...(bands ? { bands } : {}),
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 768,
    chop16ths: 1288,
    isStockBoard: true,
    sheetCost: 2.5,
    minStock: 100,
  });
  return { grade, mill, partId: sheet.id, label: `${grade} 48 × 80.5 in` };
}

test("orders a stock sheet by MSF or sheets, with its price and a standard order", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  // $100/MSF under 5,000 ft², $90/MSF from there.
  const { grade, mill, partId, label } = await sheetSoldBy(request, [
    { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
    { fromFt2: 5000, toFt2: 999999, pricePerMsf: 90 },
  ]);

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  const row = page.getByTestId(`board-${partId}`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  const standard = page.getByTestId(`standard-${partId}`);
  await expect(standard).toHaveText("—");

  // The standard order, through the size's gear: 5 MSF is 186.3 sheets, so 187.
  await row.getByRole("button", { name: `Settings for ${label}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Re-order settings" });
  await dialog.getByLabel("Standard order MSF").fill("5");
  await expect(dialog.getByLabel("Sheets", { exact: true })).toHaveValue("187");
  // 187 sheets = 5.018 MSF, in the mill's $90 break.
  const stdPrice = dialog.getByTestId("standard-order-price");
  await expect(stdPrice).toContainText("$90.00 / MSF");
  await expect(stdPrice).toContainText("$451.60");
  await dialog.getByLabel("Supplier", { exact: true }).click();
  await page.getByRole("option", { name: mill.name, exact: true }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(standard).toContainText("187 sh · 5.02 MSF");
  // Its value and supplier have a column each on a wide screen, and the tooltip on any.
  await expect(standard).toHaveAttribute("title", `$451.60 · ${mill.name}`);
  await page.setViewportSize({ width: 2200, height: 1000 });
  await expect(row.getByRole("cell", { name: "$451.60", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: mill.name, exact: true })).toBeVisible();

  // Re-ordering the size starts from its standard order.
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const size = page.getByTestId(`reorder-${partId}`);
  const details = page.getByTestId(`reorder-${partId}-detail`);
  const sheets = size.getByLabel(`Sheets of ${label}`);
  const msf = size.getByLabel(`MSF of ${label}`);
  await expect(sheets).toHaveValue("187");
  await expect(msf).toHaveValue("5.018");
  await expect(size.getByRole("combobox", { name: `Supplier for ${label}` })).toContainText(
    mill.name,
  );
  const price = details.getByTestId("sheet-price");
  await expect(price).toContainText("$90.00 / MSF");

  // Typed as MSF: 2 MSF is 74.5 sheets, so 75, at $100/MSF ($2.68 a sheet) = $201.25.
  await msf.fill("2");
  await expect(sheets).toHaveValue("75");
  await expect(price).toContainText("$100.00 / MSF · $2.68 / sheet");
  await expect(price).toContainText("$201.25");
  // Typed as sheets: the MSF follows.
  await sheets.fill("100");
  await expect(msf).toHaveValue("2.683");
  await expect(price).toContainText("$268.33");
});

test("says when a supplier has no price on file for a stock sheet", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { grade, partId, label } = await sheetSoldBy(request, null);

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  const row = page.getByTestId(`board-${partId}`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const size = page.getByTestId(`reorder-${partId}`);
  const details = page.getByTestId(`reorder-${partId}-detail`);
  await expect(details.getByTestId("sheet-price")).toHaveText("No price on file");
  await expect(details.getByRole("list", { name: `Notes on ${label}` })).toContainText(
    "has no price on file for this grade",
  );
  // A price typed over it prices the line.
  await size.getByLabel(`Price per MSF for ${label}`).fill("120");
  await expect(details.getByTestId("sheet-price")).toContainText("$120.00 / MSF");

  // Once a PO has been raised at it, the next order starts from the last price paid.
  await size.getByLabel(`Sheets of ${label}`).fill("40");
  await page.getByRole("button", { name: "Raise board PO" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Raised:" })).toBeVisible();
  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  await expect(details.getByTestId("sheet-price")).toContainText("$120.00 / MSF");
  await expect(details.getByTestId("sheet-price")).toContainText("Last price paid");
  await size.getByLabel(`Price per MSF for ${label}`).fill("125");
  await expect(details.getByTestId("sheet-price")).toContainText("$125.00 / MSF");
  await expect(details.getByTestId("sheet-price")).not.toContainText("Last price paid");
});
