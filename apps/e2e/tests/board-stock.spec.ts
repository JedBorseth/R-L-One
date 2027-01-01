import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { cellUnder } from "./long-table.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Board stock (OrderlineBOX `PCKm007` with the minimum stock rule): stock sheet sizes on their
 * own page, each against its minimum, and re-ordering the ones that are short. ZZ data only.
 */

/**
 * A ZZ 32 ECT grade a ZZ mill sells at $90/MSF, and a 48 × 80.5 in stock sheet of it with a
 * minimum of 100 sheets and 30 in stock: 70 short.
 */
async function sheetBelowMinimum(request: APIRequestContext) {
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
    bands: [{ fromFt2: 0, toFt2: 999999, pricePerMsf: 90 }],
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
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: sheet.id,
    quantityDelta: 30,
    reasonText: "ZZ e2e board stock",
  });
  return { grade, mill, materialId: material.id, partId: sheet.id };
}

test("shows a stock sheet below its minimum and raises the board PO for it", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { grade, mill, partId } = await sheetBelowMinimum(request);
  const size = "48 × 80.5 in";

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  await expect(page.getByRole("heading", { name: "Board inventory", level: 1 })).toBeVisible();
  const row = page.getByTestId(`board-${partId}`);
  await expect(row).toBeVisible({ timeout: 30_000 });

  // The size in inches with its grade's test, its figures and the minimum it is short of.
  await expect(row).toContainText(grade);
  await expect(row).toContainText("32 ECT");
  await expect(row).toContainText(size);
  await expect(row).toContainText("Below min");
  await expect(await cellUnder(page, "Board inventory", row, "Available")).toHaveText("30");
  await expect(await cellUnder(page, "Board inventory", row, "Min")).toHaveText("100");

  // Tick it: the re-order brings it back to its minimum, from the mill that sells the grade.
  await row.getByRole("checkbox", { name: `Order ${grade} ${size}` }).check();
  const reorder = page.getByRole("table", { name: "Sizes to order" });
  await expect(reorder.getByLabel(`Sheets of ${grade} ${size}`)).toHaveValue("70");
  await expect(
    reorder.getByRole("combobox", { name: `Supplier for ${grade} ${size}` }),
  ).toContainText(mill.name);
  // 70 sheets of 26.833 ft² = 1.878 MSF at $90.
  await expect(reorder).toContainText("$169.05");

  await page.getByRole("button", { name: "Raise board PO" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toContainText(mill.name);
  await expect(raised.getByRole("link", { name: /^PO \d+$/ })).toBeVisible();

  // The order counts towards the minimum: on order 70, available 100, no longer short.
  await expect(await cellUnder(page, "Board inventory", row, "On order")).toHaveText("70");
  await expect(row).toContainText("In stock");
});

test("a job that needs more stock sheets than there are is on the list to buy, as on Board to order", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { grade, mill, partId } = await sheetBelowMinimum(request);
  // No minimum: only the job's need can put it on the list.
  await rpc(request, "updatePart", { id: partId, minStock: 0 });
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Sheets ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ stock sheet carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    stockBoardPartId: partId,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 200, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const { line } = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 200,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });

  // 30 on hand, 200 needed: what Board to order's own list of board says too.
  const [reported] = await rpc<ReadonlyArray<{ required: number; available: number }>>(
    request,
    "materialStockList",
    { kind: "board", search: grade },
  );
  expect(reported).toMatchObject({ required: 200, available: -170 });
  await page.goto("/board-to-order");
  await page.getByRole("link", { name: "Re-order stock sheets" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/stock\/board\?reorder=true$/);
  const row = page.getByTestId(`board-${partId}`);
  await page.getByLabel("Search", { exact: true }).fill(grade);
  await expect(row).toContainText("Short for jobs", { timeout: 30_000 });
  await expect(row.getByRole("link", { name: String(line.worksOrderNo) })).toBeVisible();
  await expect(await cellUnder(page, "Board inventory", row, "Required")).toHaveText("200");
  await expect(await cellUnder(page, "Board inventory", row, "Available")).toHaveText("-170");

  await row.getByRole("checkbox").check();
  const sheets = page.getByLabel(new RegExp(`^Sheets of ${grade}`));
  await expect(sheets).toHaveValue("170");
  await page.getByRole("button", { name: "Raise board PO" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Raised:" })).toContainText(mill.name);
  // Covered by what is on order, it is off the list.
  await expect(row).toHaveCount(0);
});

test("shows only the sizes with sheets on hand", async ({ page, request }) => {
  const { grade, materialId, partId } = await sheetBelowMinimum(request);
  // A second size of the grade with none on hand.
  const empty = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId,
    deckle16ths: 640,
    chop16ths: 960,
    isStockBoard: true,
    sheetCost: 2,
    minStock: 50,
  });

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  const stocked = page.getByTestId(`board-${partId}`);
  const none = page.getByTestId(`board-${empty.id}`);
  await expect(stocked).toBeVisible({ timeout: 30_000 });
  await expect(none).toBeVisible();

  // Sorted by a heading: sheets on hand, lowest first and then highest.
  const lines = page.getByRole("table", { name: "Board inventory" }).locator("tbody tr");
  const onHand = page.getByRole("button", { name: "On hand", exact: true });
  await onHand.click();
  await expect(lines.first()).toHaveAttribute("data-testid", `board-${empty.id}`);
  await onHand.click();
  await expect(lines.first()).toHaveAttribute("data-testid", `board-${partId}`);

  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^board-inventory-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await file.path()) ?? "", "utf8");
  expect(csv).toContain("Grade,Flute,Test,Width × Length (in),On hand,Allocated,On order,Required");
  expect(csv.split("\r\n")[1]).toContain(`${grade},`);

  await page.getByLabel("On hand only").check();
  await expect(page).toHaveURL(/onhand=true/);
  await expect(stocked).toBeVisible();
  await expect(none).toBeHidden();

  await page.getByLabel("On hand only").uncheck();
  await expect(none).toBeVisible();

  // A size finds its sheets with or without the spaces.
  for (const size of ["48x80.5", "48 x 80 1/2"]) {
    await page.getByLabel("Search", { exact: true }).fill(`${size} ${grade}`);
    await expect(none).toBeHidden();
    await expect(stocked).toBeVisible();
  }
});
