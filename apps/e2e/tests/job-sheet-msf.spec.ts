import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * The MSF of a job's board, on its page and its printed job sheet, while its board is still to
 * be decided and once it is decided onto stock sheets. ZZ data only.
 */

/**
 * A ZZ grade a mill sells, a 48" x 96" stock sheet of it with 500 free, and a job for 700 off
 * a spec on it: an 18 5/16" x 46" blank two out across a 37 5/8" x 46" sheet (350 sheets).
 */
async function jobOnMillBoard(request: APIRequestContext) {
  const code = testCode(8);
  const mill = { code: testCode(10), name: `ZZ Mill ${code}` };
  await rpc(request, "createSupplier", mill);
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${code} C`,
    description: "ZZ e2e MSF board",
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
    deckle16ths: 48 * 16,
    chop16ths: 96 * 16,
    isStockBoard: true,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: stock.id,
    quantityDelta: 500,
    reasonText: "ZZ e2e job sheet MSF",
  });
  await rpc(request, "createCustomer", { code, name: `ZZ MSF ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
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
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 700, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  return { woNo, stockPartId: stock.id };
}

test("shows the MSF of a job's board before and after it is decided onto stock sheets", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { woNo, stockPartId } = await jobOnMillBoard(request);

  // Not decided yet: 350 sheets of 37 5/8" x 46" (12.02 ft² each), 4.21 MSF.
  await page.goto(`/production/${woNo}`);
  const needed = page.getByTestId("job-board-needed");
  await expect(needed.getByTestId("job-board-msf")).toHaveText("4.21 MSF", { timeout: 30_000 });
  await expect(needed).toContainText("350 sheets");
  await page.goto(`/production/${woNo}/print`);
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet.getByTestId("job-sheet-msf")).toHaveText("4.21 MSF", { timeout: 30_000 });

  // Decided onto 175 of the 48" x 96" stock sheets (32 ft² each): 5.6 MSF.
  const sent = await rpc<{ id: number }>(request, "sendForBoardDecision", { woNo });
  await rpc(request, "decideBoardSourcing", {
    id: sent.id,
    choice: "stock",
    stockPartId,
    sheets: 175,
  });
  await page.reload();
  await expect(sheet.getByTestId("job-sheet-msf")).toHaveText("5.6 MSF", { timeout: 30_000 });
  await page.goto(`/production/${woNo}`);
  await expect(needed.getByTestId("job-board-msf")).toHaveText("5.6 MSF", { timeout: 30_000 });
  await expect(needed).toContainText("175 sheets");
});
