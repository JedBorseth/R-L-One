import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { cellUnder } from "./long-table.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Re-ordering stock sheets with MSF, price breaks and a quantity suggested from usage, on Board
 * stock's Re-order panel and on a board PO's line form. ZZ data only.
 */

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A ZZ grade a ZZ mill sells at $100/MSF under 5,000 ft² and $90/MSF from there (5 MSF minimum,
 * $40 under it), and a 48 × 80.5 in stock sheet (26.833 ft²) of it with a minimum of 100: 230
 * put in stock and 200 of them issued to a job, so it has usage and 30 left, 70 short.
 */
async function usedSheet(request: APIRequestContext) {
  const code = testCode(8);
  const mill = { code: testCode(10), name: `ZZ Mill ${code}` };
  await rpc(request, "createSupplier", { code: mill.code, name: mill.name });
  await rpc(request, "updateSupplier", { code: mill.code, boardSmallOrderPremium: 40 });
  const grade = `ZZ ${code} C`;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e stock board",
    ect: 32,
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: mill.code,
    bands: [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 999999, pricePerMsf: 90 },
    ],
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 768,
    chop16ths: 1288,
    isStockBoard: true,
    sheetCost: 2.5,
    minStock: 100,
  });
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: sheet.id,
    quantityDelta: 230,
    reasonText: "ZZ e2e board stock",
  });
  await rpc(request, "createCustomer", { code, name: `ZZ Reorder ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ re-order carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    stockBoardPartId: sheet.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 200, totalCostPer1000: 900, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 200, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc(request, "issueMaterial", { woNo, palletId: pallet.id, quantity: 200 });
  return { grade, mill, partId: sheet.id, partNo: sheet.partNo };
}

/** The sheets a quantity button would order, from its accessible name. */
async function sheetsOf(page: Page, name: RegExp) {
  const label = await page.getByRole("button", { name }).getAttribute("aria-label");
  const sheets = Number(/: (\d+) sheets$/.exec(label ?? "")?.[1]);
  expect(sheets).toBeGreaterThan(0);
  return sheets;
}

test("re-orders a stock sheet with its usage, price breaks and the supplier's minimum", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { grade, mill, partId } = await usedSheet(request);
  const label = `${grade} 48 × 80.5 in`;

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  const row = page.getByTestId(`board-${partId}`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  // Usage and weeks of cover sit beside the minimum.
  await expect(await cellUnder(page, "Board inventory", row, "Use / week")).not.toHaveText("—");
  await expect(await cellUnder(page, "Board inventory", row, "Weeks cover")).not.toHaveText("—");

  await row.getByRole("checkbox", { name: `Order ${label}` }).check();
  const size = page.getByTestId(`reorder-${partId}`);
  const details = page.getByTestId(`reorder-${partId}-detail`);
  const sheets = size.getByLabel(`Sheets of ${label}`);
  await expect(sheets).toHaveValue("70");
  // 70 sheets of 26.833 ft² = 1.878 MSF, in the first of the mill's two price tiers.
  await expect(size.getByLabel(`MSF of ${label}`)).toHaveValue("1.878");
  await expect(details.getByTestId("sheet-price")).toContainText("$100.00 / MSF");
  const summary = details.getByLabel(`Summary of ${grade}`);
  await expect(summary).toContainText("Held for jobs");
  await expect(summary).toContainText("Weeks of cover");
  await expect(summary).toContainText("1 of 2 · $100.00 / MSF");
  await expect(summary).toContainText("Last ordered");
  const notes = details.getByRole("list", { name: `Notes on ${label}` });
  await expect(notes).toContainText(
    "reaches the next price break: saves $10.00 / MSF ($18.78 on this order)",
  );
  // The PO is under the mill's 5 MSF minimum.
  const pos = page.getByRole("list", { name: "Board POs" });
  await expect(pos).toContainText(`${mill.name}: 1 line, 1.88 MSF in all`);
  await expect(pos).toContainText("under");
  await expect(pos).toContainText("$40.00 set-up / small-order premium");

  // One click orders up to the next break: 5,000 ft² is 186.3 sheets, so 187.
  await page.getByRole("button", { name: `Order to next break for ${label}: 187 sheets` }).click();
  await expect(sheets).toHaveValue("187");
  await expect(summary).toContainText("2 of 2 · $90.00 / MSF");
  await expect(pos).toContainText("5.02 MSF in all");
  await expect(pos).not.toContainText("under");

  // The quantity suggested from usage, beside the next break.
  const suggested = await sheetsOf(page, new RegExp(`^Use suggested for ${escapeRegExp(label)}`));
  await page
    .getByRole("button", { name: new RegExp(`^Use suggested for ${escapeRegExp(label)}`) })
    .click();
  await expect(sheets).toHaveValue(String(suggested));

  // A bundle of 50: the suggestion rounds up to whole bundles.
  await page.getByRole("button", { name: `Re-order settings for ${label}` }).click();
  const dialog = page.getByRole("dialog", { name: "Re-order settings" });
  await expect(dialog).toContainText("From usage: minimum");
  await dialog.getByLabel("Sheets per bundle").fill("50");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(
      async () =>
        (await sheetsOf(page, new RegExp(`^Use suggested for ${escapeRegExp(label)}`))) % 50,
    )
    .toBe(0);

  // Back to the re-order level (under the break whatever the usage suggested), then up to it.
  await page
    .getByRole("button", { name: new RegExp(`^Use re-order level for ${escapeRegExp(label)}`) })
    .click();
  await expect(summary).toContainText("1 of 2 · $100.00 / MSF");
  await page.getByRole("button", { name: /^Order to next break for/ }).click();
  await expect(summary).toContainText("2 of 2 · $90.00 / MSF");
  await page.getByRole("button", { name: "Raise board PO" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toContainText(mill.name);
});

test("reviews a stock sheet line added to a board PO by hand", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { grade, mill } = await usedSheet(request);
  const po = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode: mill.code,
  });

  await page.goto(`/purchasing/${po.poNo}`);
  await expect(page.getByRole("heading", { name: /^PO \d+/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add line" }).click();
  const dialog = page.getByRole("dialog", { name: "Add line" });
  await dialog.getByPlaceholder("Search size, part number or grade").fill(`${grade} 48 x 80.5`);
  // Enter takes the only match, and goes on to the sheets.
  const match = dialog.getByRole("button", { name: `${grade} · 48 × 80.5 in` });
  await expect(match).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(match).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByLabel("Sheets", { exact: true })).toBeFocused();
  await dialog.getByLabel("Sheets", { exact: true }).fill("70");
  // The MSF follows the sheets, and typing MSF sets the sheets (rounded up).
  const msf = dialog.getByLabel("MSF", { exact: true });
  await expect(msf).toHaveValue("1.878");
  await msf.fill("1.9");
  await expect(dialog.getByLabel("Sheets", { exact: true })).toHaveValue("71");
  await dialog.getByLabel("Sheets", { exact: true }).fill("70");

  const review = dialog.getByTestId("stock-sheet-review");
  await expect(review).toContainText("1.88 MSF at $100.00 / MSF · price tier 1 of 2");
  await expect(review).toContainText("Use / week");
  await expect(review).toContainText("under");
  await review
    .getByRole("button", { name: `Order to next break for ${grade}: 187 sheets` })
    .click();
  await expect(dialog.getByLabel("Sheets", { exact: true })).toHaveValue("187");
  await expect(review).toContainText("price tier 2 of 2");

  await dialog.getByRole("button", { name: "Add line" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: grade })).toContainText("187");
});
