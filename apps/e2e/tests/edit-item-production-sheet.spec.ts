import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Edit item plans the sheet the item's jobs run on: a stock sheet size with the blanks laid out
 * on it (number up, trim, waste, sheets needed), which the job and Board to order then use.
 * Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/** A mill grade with a 50" x 82" stock sheet of it in stock, and a pending 24" x 40" blank on it. */
async function itemOnMillBoard(request: APIRequestContext) {
  const code = testCode(8);
  const mill = { code: testCode(10), name: `ZZ Mill ${code}` };
  await rpc(request, "createSupplier", mill);
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${code} C`,
    description: "ZZ e2e production sheet board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill.code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const stock = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo: `ZZE2E-${testCode(8)}`,
    description: "ZZ e2e stock sheet",
    materialId: grade.id,
    deckle16ths: 50 * 16,
    chop16ths: 82 * 16,
    isStockBoard: true,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: stock.id,
    quantityDelta: 400,
    reasonText: "ZZ e2e production sheet",
  });
  await rpc(request, "createCustomer", { code, name: `ZZ Sheet ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ sheet plan ${code}`,
    blankWidth16ths: 24 * 16,
    blankLength16ths: 40 * 16,
    supplierMaterialId: price.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 1.5 }],
  });
  return { specNo: spec.specNo, grade: `ZZ ${code} C` };
}

test("runs an item on a stock sheet size, and its jobs and Board to order use it", async ({
  page,
  request,
}) => {
  const { specNo, grade } = await itemOnMillBoard(request);
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const plan = sheet.getByTestId("production-sheet");

  // Worked out from the blank at first: one up, no trim, a sheet a box.
  await expect(plan.getByTestId("sheet-figures")).toContainText("24″ × 40″");
  await expect(plan.getByTestId("sheets-needed")).toHaveText("1,000 sheets (1 up, no overs)");

  // Run it on the 50" x 82" stock size: two across and two along, two inches trim each way.
  await plan.getByLabel("Run on a stock sheet size").click();
  await page.getByRole("option", { name: `50″ × 82″ · ${grade} · 4 up · 400 free` }).click();
  const figures = plan.getByTestId("sheet-figures");
  await expect(figures).toContainText("50″ × 82″");
  await expect(figures).toContainText("4 (2 across × 2 along)");
  await expect(figures).toContainText("2″ width · 2″ length");
  await expect(figures).toContainText("6.3% of the sheet");
  await expect(plan.getByTestId("sheets-needed")).toHaveText("250 sheets (4 up, no overs)");
  await expect(sheet.getByTestId("calc-Sheet size")).toContainText("Manual");
  await plan.getByLabel("Sheets for").fill("1001");
  await expect(plan.getByTestId("sheets-needed")).toHaveText("251 sheets (4 up, no overs)");

  // A different number up on the same sheet: the blanks no longer fit.
  await sheet.getByLabel("Number out along", { exact: true }).fill("3");
  await expect(plan.getByRole("alert")).toContainText("The blanks do not fit");
  await plan.getByRole("button", { name: "Lay out on this sheet" }).click();
  await expect(sheet.getByLabel("Number out along", { exact: true })).toHaveValue("2");

  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  expect(await rpc<Record<string, unknown>>(request, "getSpec", { specNo })).toMatchObject({
    sheetDeckle16ths: 800,
    sheetChop16ths: 1312,
    numberOutDeckle: 2,
    numberOutChop: 2,
    trimDeckle16ths: 32,
    trimChop16ths: 32,
    sheetCustom: false,
    sheetManual: true,
  });

  // A job of 1,000 needs 250 of those sheets, on its screen and on Board to order.
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await page.goto(`/production/${woNo}`);
  await expect(page.getByTestId("job-board-needed")).toContainText("250 sheets", {
    timeout: 30_000,
  });
  await page.goto("/board-to-order");
  const line = page.getByTestId(`proposal-${woNo}`);
  await expect(line).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(`needs-${woNo}`)).toHaveText("250");
  await expect(line).toContainText("50 × 82 in");
});

test("counts whole partitions on the sheet of a partition, not its long pieces", async ({
  page,
  request,
}) => {
  const code = testCode(8);
  await rpc(request, "createCustomer", { code, name: `ZZ Partition ${code}` });
  const { specNo } = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ partition plan ${code}`,
    blankWidth16ths: 8 * 16,
    blankLength16ths: 15 * 16,
    sheetDeckle16ths: 24 * 16,
    sheetChop16ths: 70 * 16,
    sheetManual: true,
    partitionPieces: {
      cells: "6 cell - 2 x 3",
      method: "slotted",
      together: true,
      dieTrimIn: 0,
      pieces: [
        { key: "long", label: "Long pieces", perUnit: 1, heightIn: 8, lengthIn: 15, slots: 2 },
        { key: "short", label: "Short pieces", perUnit: 2, heightIn: 8, lengthIn: 10, slots: 1 },
      ],
      sheets: [],
    },
  });
  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const plan = sheet.getByTestId("production-sheet");

  // Six come off it, which six long pieces side by side would not.
  await sheet.getByLabel("Number out across", { exact: true }).fill("6");
  await sheet.getByLabel("Number out along", { exact: true }).fill("1");
  await expect(plan.getByTestId("sheet-figures")).toContainText("6 (6 across × 1 along)");
  await expect(plan.getByRole("alert")).toHaveCount(0);

  await sheet.getByLabel("Number out across", { exact: true }).fill("41");
  await expect(plan.getByRole("alert")).toContainText(
    "41 whole partitions a sheet is more than the layout fits, 6",
  );
  // Laid out, it is the six whole partitions, not the twelve long pieces it would hold.
  await plan.getByRole("button", { name: "Lay out on this sheet" }).click();
  await expect(plan.getByTestId("sheet-figures")).toContainText("6 (3 across × 2 along)");
});
