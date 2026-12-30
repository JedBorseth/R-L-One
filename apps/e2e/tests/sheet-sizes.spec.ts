import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Die-cut sheet sizes (Trello card 101): the die size, press sheet and order sheet on Edit item,
 * Setup > Supplier sheet limits, and the check between them. Made-up ZZ suppliers only.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 150_000 });

const s = (inches: number) => Math.round(inches * 16);

/** Two made-up board suppliers: one that makes short sheets, one whose minimum length is 30". */
async function suppliersWithLimits(request: APIRequestContext) {
  const code = testCode(6);
  const shortOk = { code: `ZZA${code}`.slice(0, 10), name: `ZZ Mill A ${code}` };
  const longOnly = { code: `ZZB${code}`.slice(0, 10), name: `ZZ Mill B ${code}` };
  for (const supplier of [shortOk, longOnly]) await rpc(request, "createSupplier", supplier);
  await rpc(request, "saveSupplierSheetLimit", {
    supplierCode: shortOk.code,
    minWidth16ths: s(7),
    minLength16ths: s(22.5),
    maxWidth16ths: s(109),
    maxLength16ths: s(200),
  });
  await rpc(request, "saveSupplierSheetLimit", {
    supplierCode: longOnly.code,
    minWidth16ths: s(13),
    minLength16ths: s(30),
    maxWidth16ths: s(96),
    maxLength16ths: s(200),
  });
  return { shortOk, longOnly };
}

/** A pending item on a grade bought from `supplierCode`, with one break of 10,000. */
async function itemFrom(request: APIRequestContext, supplierCode: string) {
  const code = testCode(8);
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${code} C`,
    description: "ZZ e2e die-cut board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  await rpc(request, "createCustomer", { code, name: `ZZ Die cut ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ nested die ${code}`,
    blankWidth16ths: s(8),
    blankLength16ths: s(10),
    supplierMaterialId: price.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 10000, priceEach: 0.5 }],
  });
  return spec.specNo;
}

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("dialog").getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

test("works out the press sheet from the die, suggests an order sheet and checks it", async ({
  page,
  request,
}) => {
  const { shortOk, longOnly } = await suppliersWithLimits(request);
  try {
    const specNo = await itemFrom(request, longOnly.code);
    await page.goto(`/specs/${specNo}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const sheet = page.getByRole("dialog");

    // A full die cut starts with 1" trim each way; the die size plus trim is the press sheet.
    await choose(page, "Die cut", "Full die cut");
    await expect(sheet.getByLabel("Width trim (in)")).toHaveValue("1");
    await expect(sheet.getByLabel("Length trim (in)")).toHaveValue("1");
    await sheet.getByLabel("Number out across", { exact: true }).fill("2");
    await sheet.getByLabel("Number out along", { exact: true }).fill("2");
    await sheet.getByLabel("Finished size width (in)").fill("18");
    await sheet.getByLabel("Finished size length (in)").fill("22.5");
    await expect(sheet.getByLabel("Sheet size width (in)")).toHaveValue("19");
    await expect(sheet.getByLabel("Sheet size length (in)")).toHaveValue("23.5");

    // Typing the press sheet gives the die size back.
    await sheet.getByLabel("Sheet size length (in)").fill("24.5");
    await expect(sheet.getByLabel("Finished size length (in)")).toHaveValue("23.5");
    await sheet.getByLabel("Sheet size length (in)").fill("23.5");
    await expect(sheet.getByLabel("Finished size length (in)")).toHaveValue("22.5");

    // Trim on one side only.
    await sheet.getByRole("radio", { name: "Width only" }).click();
    await expect(sheet.getByLabel("Length trim (in)")).toHaveValue("0");
    await expect(sheet.getByLabel("Sheet size length (in)")).toHaveValue("22.5");
    await sheet.getByRole("radio", { name: "Width and length" }).click();
    await expect(sheet.getByLabel("Sheet size length (in)")).toHaveValue("23.5");

    // Bought as it is, the 19" x 23.5" sheet is too short for supplier B.
    const order = sheet.getByTestId("order-sheet");
    await expect(order.getByTestId("order-sheet-size")).toHaveText("19″ × 23.5″");
    await expect(order.getByTestId("sheet-limit-check")).toContainText(
      `${longOnly.code} can't make this order sheet: too short (minimum length 30")`,
    );
    await expect(order.getByTestId("sheet-limit-check")).toContainText(shortOk.code);

    // Two across and two along: 38" x 47", 625 order sheets for 10,000, which B can make.
    await order.getByRole("button", { name: /Use 2 across × 2 along, 38″ × 47″/ }).click();
    await expect(order.getByTestId("order-sheet-size")).toHaveText("38″ × 47″");
    await expect(order.getByTestId("order-sheets-needed")).toContainText(
      "625 order sheets for 10,000, cut down to 2,500 press sheets",
    );
    await expect(order.getByTestId("sheet-limit-check")).toContainText(
      `Within ${longOnly.code}'s sheet limits.`,
    );
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();

    expect(await rpc<Record<string, unknown>>(request, "getSpec", { specNo })).toMatchObject({
      dieCut: true,
      dieCutType: "full",
      dieWidth16ths: s(18),
      dieLength16ths: s(22.5),
      trimDeckle16ths: 16,
      trimChop16ths: 16,
      sheetDeckle16ths: s(19),
      sheetChop16ths: s(23.5),
      orderAcross: 2,
      orderAlong: 2,
    });
    await expect(page.getByText("Finished size (die) 18″ × 22.5″ (W × L) · 4 up")).toBeVisible();
    await expect(
      page.getByText("Order sheet 38″ × 47″ (W × L) · 2 × 2 press sheets"),
    ).toBeVisible();

    // Setup: lower B's minimum length to 23" and its warning on the 19" x 23.5" sheet clears.
    await page.goto("/setup/sheet-limits");
    const row = page.getByRole("row").filter({ hasText: longOnly.code });
    await row.getByRole("button", { name: `Edit ${longOnly.name}` }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Min length (in)").fill("23");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("23″");

    await page.goto(`/specs/${specNo}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await sheet.getByLabel("Press sheets across").fill("1");
    await sheet.getByLabel("Press sheets along").fill("1");
    await expect(order.getByTestId("order-sheet-size")).toHaveText("19″ × 23.5″");
    await expect(order.getByTestId("sheet-limit-check")).toContainText(
      `Within ${longOnly.code}'s sheet limits.`,
    );
  } finally {
    for (const supplier of [shortOk, longOnly]) {
      await rpc(request, "removeSupplierSheetLimit", { supplierCode: supplier.code });
    }
  }
});

test("a box with die-cut hand holes runs on its blank, with no trim", async ({ page, request }) => {
  const code = testCode(8);
  await rpc(request, "createCustomer", { code, name: `ZZ Hand holes ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ hand-hole box ${code}`,
    blankWidth16ths: s(20),
    blankLength16ths: s(50),
    trimDeckle16ths: 16,
    trimChop16ths: 16,
  });
  await page.goto(`/specs/${spec.specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await choose(page, "Die cut", "Box with die-cut features");
  await expect(sheet.getByLabel("Width trim (in)")).toHaveValue("0");
  await expect(sheet.getByLabel("Length trim (in)")).toHaveValue("0");
  await expect(sheet.getByLabel("Finished size width (in)")).toBeHidden();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  expect(
    await rpc<Record<string, unknown>>(request, "getSpec", { specNo: spec.specNo }),
  ).toMatchObject({
    dieCutType: "features",
    trimDeckle16ths: 0,
    trimChop16ths: 0,
    sheetDeckle16ths: s(20),
    sheetChop16ths: s(50),
  });
});
