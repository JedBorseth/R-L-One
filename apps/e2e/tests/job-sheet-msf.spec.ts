import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { pdfSaying } from "./pdf-text.ts";
import { testCode } from "./quotes-helpers.ts";

/**
 * The MSF of a job's board, on its page and its printed job sheet, while its board is still to
 * be decided and once it is decided onto stock sheets. ZZ data only.
 */

/**
 * A ZZ grade a mill sells, a 48" x 96" stock sheet of it with 500 free, and a job for 700 off
 * a spec on it: an 18 5/16" x 46" blank two out across a 37 5/8" x 46" sheet (350 sheets).
 */
async function jobOnMillBoard(rpc: Rpc) {
  const code = testCode(8);
  const mill = { code: testCode(10), name: `ZZ Mill ${code}` };
  await rpc.createSupplier(mill);
  const grade = await rpc.createMaterial({
    grade: `ZZ ${code} C`,
    description: "ZZ e2e MSF board",
  });
  const price = await rpc.upsertSupplierMaterial({
    materialId: grade.id,
    supplierCode: mill.code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const stock = await rpc.createPart({
    kind: "board",
    partNo: `ZZE2E-${testCode(8)}`,
    description: "ZZ e2e stock sheet",
    materialId: grade.id,
    deckle16ths: 48 * 16,
    chop16ths: 96 * 16,
    isStockBoard: true,
  });
  await rpc.adjustStock({
    confirmSharedStock: true,
    partId: stock.id,
    quantityDelta: 500,
    reasonText: "ZZ e2e job sheet MSF",
  });
  await rpc.createCustomer({ code, name: `ZZ MSF ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ MSF carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: price.id,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 700,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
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
  await rpc.decideBoardSourcing({
    id: sent.id,
    choice: "stock",
    stockPartId,
    sheets: 175,
  });
  await page.reload();
  await pdfSaying(page, "MSF 5.6 MSF");
  await page.goto(`/production/${woNo}`);
  await expect(needed.getByTestId("job-board-msf")).toHaveText("5.6 MSF");
  await expect(needed).toContainText("175 sheets");
});
