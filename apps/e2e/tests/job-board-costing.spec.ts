import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { boardName, testCode } from "./print-helpers.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Board issued costs the job (PCKt011; go-live questionnaire P7): a substitute board issued at
 * its own pallet cost changes what the job's finished stock goes in at, and the job page shows
 * the board planned against the board issued.
 */

/** A ZZ stock sheet at `sheetCost` with a pallet of `quantity` in stock at that cost. */
async function stockSheet(rpc: Rpc, code: string, sheetCost: number) {
  const material = await rpc.createMaterial({
    grade: code,
    description: "ZZ e2e costing board",
  });
  const sheet = await rpc.createPart({
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost,
  });
  const pallet = await rpc.adjustStock({
    confirmSharedStock: true,
    partId: sheet.id,
    quantityDelta: 200,
    reasonText: "ZZ e2e board",
  });
  return { partId: sheet.id, partNo: sheet.partNo, palletId: pallet.id };
}

test("costs a job's stock with the substitute board issued to it", async ({ page, rpc }) => {
  const code = testCode();
  // The item's own sheet at 1.25 a sheet, and a dearer sheet to stand in for it.
  const own = await stockSheet(rpc, `${code}A`, 1.25);
  const other = await stockSheet(rpc, `${code}S`, 2.05);
  await rpc.createCustomer({ code, name: `ZZ Costing ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ costing carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    stockBoardPartId: own.partId,
  });
  // One up, so a box takes a sheet; costed at 0.90 each.
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, totalCostPer1000: 900, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc.issueMaterial({ woNo, palletId: own.palletId, quantity: 50 });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  const costing = page.getByTestId("job-board-costing");
  await expect(costing.getByTestId("board-planned")).toContainText("100 sheets at $1.25 = $125.00");
  await expect(costing.getByTestId("board-planned")).toContainText("the sheet's register cost");
  await expect(costing.getByTestId("board-stock-cost")).toContainText("$0.90 each");
  await expect(costing.getByTestId("board-stock-cost")).toContainText("the cost price");

  // The rest of the board is a substitute, issued at its own pallet cost.
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  await expect(issue.getByRole("heading", { name: "Issue material" })).toBeVisible();
  // Swapping the first line's board for another makes it a substitute, shown on the line.
  await issue.getByRole("combobox", { name: "Board 1" }).click();
  await page.getByRole("option", { name: boardName(other.partNo) }).click();
  await expect(issue.getByText("Substitute", { exact: true })).toBeVisible();
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("50");
  await issue.getByRole("textbox", { name: "Notes" }).fill("ZZ item board ran out");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();

  // 50 at 1.25 and 50 at 2.05: 1.65 a sheet, 0.40 a box over plan.
  await expect(costing.getByTestId("board-issued")).toContainText("100 sheets at $1.65 = $165.00");
  await expect(costing.getByTestId("board-stock-cost")).toContainText("$1.30 each");
  await expect(costing.getByTestId("board-stock-cost")).toContainText(
    "cost price $0.90, board +$0.40 each",
  );
});
