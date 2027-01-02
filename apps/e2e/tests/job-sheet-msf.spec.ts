import { expect, type Rpc, test } from "./fixtures.ts";
import { pdfSaying } from "./pdf-text.ts";
import { testCode } from "./quotes-helpers.ts";
import { addStock, millGrade, orderedItem, TWO_OUT } from "./records.ts";

/**
 * The MSF of a job's board, on its page and its printed job sheet, while its board is still to
 * be decided and once it is decided onto stock sheets. ZZ data only.
 */

/**
 * A ZZ grade a mill sells, a 48" x 96" stock sheet of it with 500 free, and a job for 700 off
 * a spec on it: an 18 5/16" x 46" blank two out across a 37 5/8" x 46" sheet (350 sheets).
 */
async function jobOnMillBoard(rpc: Rpc) {
  const { materialId, supplierMaterialId } = await millGrade(rpc);
  const stock = await rpc.createPart({
    kind: "board",
    partNo: `ZZE2E-${testCode()}`,
    description: "ZZ e2e stock sheet",
    materialId,
    deckle16ths: 48 * 16,
    chop16ths: 96 * 16,
    isStockBoard: true,
  });
  await addStock(rpc, stock.id, 500);
  const item = { ...TWO_OUT, supplierMaterialId };
  const { woNo } = await orderedItem(rpc, "ZZ MSF", { quantity: 700, ...item });
  return { woNo, stockPartId: stock.id };
}

test("shows the MSF of a job's board before and after it is decided onto stock sheets", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { woNo, stockPartId } = await jobOnMillBoard(rpc);

  // Not decided yet: 350 sheets of 37 5/8" x 46" (12.02 ft² each), 4.21 MSF.
  await page.goto(`/production/${woNo}`);
  const needed = page.getByTestId("job-board-needed");
  await expect(needed.getByTestId("job-board-msf")).toHaveText("4.21 MSF");
  await expect(needed).toContainText("350 sheets");
  await page.goto(`/production/${woNo}/print`);
  await pdfSaying(page, "MSF 4.21 MSF");

  // Decided onto 175 of the 48" x 96" stock sheets (32 ft² each): 5.6 MSF.
  const sent = await rpc.sendForBoardDecision({ woNo });
  await rpc.decideBoardSourcing({ id: sent.id, choice: "stock", stockPartId, sheets: 175 });
  await page.reload();
  await pdfSaying(page, "MSF 5.6 MSF");
  await page.goto(`/production/${woNo}`);
  await expect(needed.getByTestId("job-board-msf")).toHaveText("5.6 MSF");
  await expect(needed).toContainText("175 sheets");
});
