import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { sheetOf } from "./office-helpers.ts";
import { addStock, closeWith, customerNamed, millGrade, orderItem } from "./records.ts";
import { choose, fillIn, openDialog, press, says } from "./screen.ts";

test.describe.configure({ timeout: 120_000 });

/** A mill grade with a 50" x 82" stock sheet of it in stock, and a pending 24" x 40" blank on it. */
async function itemOnMillBoard(rpc: Rpc) {
  const { materialId, grade, supplierMaterialId } = await millGrade(rpc);
  const stock = await sheetOf(rpc, materialId, {
    deckle16ths: 50 * 16,
    chop16ths: 82 * 16,
    isStockBoard: true,
  });
  await addStock(rpc, stock.id, 400);
  const { specNo } = await rpc.createSpec({
    customerCode: await customerNamed(rpc, "ZZ Sheet"),
    description: "ZZ sheet plan",
    blankWidth16ths: 24 * 16,
    blankLength16ths: 40 * 16,
    supplierMaterialId,
  });
  await rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 1000, priceEach: 1.5 }] });
  return { specNo, grade };
}

/** An item's design open to change, and its plan: the sheet it is cut from, and how many. */
async function openPlan(page: Page, specNo: string) {
  await page.goto(`/specs/${specNo}`);
  const sheet = await openDialog(page, "Edit", undefined, { exact: true });
  const plan = sheet.getByTestId("production-sheet");
  return {
    sheet,
    plan,
    figures: plan.getByTestId("sheet-figures"),
    needed: plan.getByTestId("sheets-needed"),
  };
}

test("runs an item on a stock sheet size, and its jobs and Board to order use it", async ({
  page,
  rpc,
}) => {
  const { specNo, grade } = await itemOnMillBoard(rpc);
  const { sheet, plan, figures, needed } = await openPlan(page, specNo);

  // Worked out from the blank at first: one up, no trim, a sheet a box.
  await expect(figures).toContainText("24″ × 40″");
  await expect(needed).toHaveText("1,000 sheets (1 up, no overs)");

  // Run it on the 50" x 82" stock size: two across and two along, two inches trim each way.
  await choose(plan, "Run on a stock sheet size", `50″ × 82″ · ${grade} · 4 up · 400 free`);
  await says(
    figures,
    "50″ × 82″",
    "4 (2 across × 2 along)",
    "2″ width · 2″ length",
    "6.3% of the sheet",
  );
  await expect(needed).toHaveText("250 sheets (4 up, no overs)");
  await expect(sheet.getByTestId("calc-Sheet size")).toContainText("Manual");
  await plan.getByLabel("Sheets for").fill("1001");
  await expect(needed).toHaveText("251 sheets (4 up, no overs)");

  // A different number up on the same sheet: the blanks no longer fit.
  await sheet.getByLabel("Number out along", { exact: true }).fill("3");
  await expect(plan.getByRole("alert")).toContainText("The blanks do not fit");
  await press(plan, "Lay out on this sheet");
  await expect(sheet.getByLabel("Number out along", { exact: true })).toHaveValue("2");

  await closeWith(sheet, "Save");
  expect(await rpc.getSpec({ specNo })).toMatchObject({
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
  await rpc.setSpecStatus({ specNo, status: "approved" });
  const { woNo } = await orderItem(rpc, specNo, 1000, { price: 1.5, dueIn: 10 });
  await page.goto(`/production/${woNo}`);
  await expect(page.getByTestId("job-board-needed")).toContainText("250 sheets");
  await page.goto("/board-to-order");
  const line = page.getByTestId(`proposal-${woNo}`);
  await expect(line).toBeVisible();
  await expect(page.getByTestId(`needs-${woNo}`)).toHaveText("250");
  await expect(line).toContainText("50 × 82 in");
});

test("counts whole partitions on the sheet of a partition, not its long pieces", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Partition");
  const { specNo } = await rpc.createSpec({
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
  const { sheet, plan, figures } = await openPlan(page, specNo);

  // Six come off it, which six long pieces side by side would not.
  await fillIn(sheet, { "Number out across": "6", "Number out along": "1" }, { exact: true });
  await expect(figures).toContainText("6 (6 across × 1 along)");
  await expect(plan.getByRole("alert")).toHaveCount(0);

  await sheet.getByLabel("Number out across", { exact: true }).fill("41");
  await expect(plan.getByRole("alert")).toContainText(
    "41 whole partitions a sheet is more than the layout fits, 6",
  );
  // Laid out, it is the six whole partitions, not the twelve long pieces it would hold.
  await press(plan, "Lay out on this sheet");
  await expect(figures).toContainText("6 (3 across × 2 along)");
});
