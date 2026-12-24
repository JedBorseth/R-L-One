import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { createTestMachine, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Picking the roll when planning a job (Trello card 99): 1,000 sheets 24" x 30" off a 48" roll
 * fill in 1,250 linear feet, held on the roll; booking the run takes the feet used off the roll
 * with no separate entry on Roll stock. ZZ data only.
 */

interface RollOnHand {
  readonly palletId: number;
  readonly grade: string;
  readonly widthIn: number;
  readonly linFt: number;
  readonly heldLinFt: number;
}

const rollsOf = async (request: Parameters<typeof rpc>[0], grade: string) =>
  (await rpc<{ rolls: ReadonlyArray<RollOnHand> }>(request, "rollStock", null)).rolls.filter(
    (r) => r.grade === grade,
  );

test("picks the roll on a job with the linear feet filled in, and uses it when the run is booked", async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const code = testCode(8);
  const grade = `ZZR${code.slice(-6)}`;
  await rpc(request, "createSupplier", { code, name: `ZZ Roll mill ${code}` });
  await rpc(request, "upsertRollGrade", {
    code: grade,
    lbPerMsf: 125,
    supplierCode: code,
    widths: [
      { widthIn: 42, minRolls: 0, rollLbs: 2000 },
      { widthIn: 48, minRolls: 0, rollLbs: 2000 },
    ],
  });
  // A 48" and a 42" roll of 2,000 lb each: 4,000 and 4,571 lin ft.
  const po = await rpc<{
    poNo: number;
    lines: ReadonlyArray<{ id: number; partNo: string | null }>;
  }>(request, "raiseRollStockOrder", {
    supplierCode: code,
    lines: [
      { grade, widthIn: 48, rolls: 1 },
      { grade, widthIn: 42, rolls: 1 },
    ],
    pricePerTon: 800,
  });
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: po.lines.map((l) => ({
      poLineId: l.id,
      quantity: 2000,
      markComplete: true,
      pallets: [{ quantity: 2000 }],
    })),
  });
  const roll48 = (await rollsOf(request, grade)).find((r) => r.widthIn === 48)!;
  expect(roll48.linFt).toBe(4000);

  // An item of the grade cut one up from a 24" x 30" sheet, and an order for 1,000.
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade,
    description: "ZZ e2e chipboard",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 50 }],
  });
  await rpc(request, "createCustomer", { code, name: `ZZ Roll customer ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ chipboard pad",
    length16ths: 480,
    width16ths: 384,
    depth16ths: 32,
    blankWidth16ths: 384,
    blankLength16ths: 480,
    sheetDeckle16ths: 384,
    sheetChop16ths: 480,
    numberOutDeckle: 1,
    numberOutChop: 1,
    supplierMaterialId: price.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 0.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 0.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo!;
  const machineCode = await createTestMachine(request, { description: "ZZ test sheeter" });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });

  // Planning the job: the 48" roll wastes least and the feet fill in at 1,250.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  const panel = page.getByTestId("job-roll");
  await expect(panel).toContainText("No roll picked yet", { timeout: 30_000 });
  await expect(async () => {
    await page.getByRole("button", { name: "Pick roll" }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const pick = page.getByRole("dialog", { name: `Pick the roll for job ${woNo}` });
  await expect(pick.getByRole("radio", { name: `Roll #${roll48.palletId}` })).toBeChecked();
  await expect(pick.getByLabel("Linear feet")).toHaveValue("1250");
  await expect(pick.getByTestId("worked-feet")).toContainText("2 across, 500 cuts");
  await pick.getByRole("button", { name: "Plan roll" }).click();
  await expect(pick).toBeHidden();
  const row = panel.getByRole("row").filter({ hasText: `roll #${roll48.palletId}` });
  await expect(row).toContainText("1,250 lin ft");
  await expect(row).toContainText("Held");
  // The feet are held on the roll.
  expect(
    (await rollsOf(request, grade)).find((r) => r.palletId === roll48.palletId)!.heldLinFt,
  ).toBe(1250);

  // The planner can change the feet.
  await panel.getByRole("button", { name: `Change roll #${roll48.palletId}` }).click();
  const change = page.getByRole("dialog", {
    name: `Change roll #${roll48.palletId} for job ${woNo}`,
  });
  await change.getByLabel("Linear feet").fill("1300");
  await change.getByRole("button", { name: "Save roll" }).click();
  await expect(change).toBeHidden();
  await expect(row).toContainText("1,300 lin ft");
  await expect(row).toContainText("typed");

  // Booking the run: the planned feet fill in to confirm or change; 1,280 were used.
  await page.getByRole("button", { name: "Book production" }).first().click();
  const book = page.getByRole("dialog");
  await expect(book.getByRole("heading", { name: "Book production" })).toBeVisible();
  const used = book.getByLabel(`Linear feet used off roll #${roll48.palletId}`);
  await expect(used).toHaveValue("1300");
  await used.fill("1280");
  await book.getByRole("spinbutton", { name: "Good" }).fill("500");
  // A partial run: the step stays open.
  const complete = book.getByRole("checkbox", { name: "Operation complete" });
  await expect(complete).toBeChecked();
  await complete.click();
  await expect(complete).not.toBeChecked();
  await book.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book).toBeHidden();
  await expect(panel).toContainText(`Used 1,280 lin ft off 48" roll #${roll48.palletId}`);

  // Roll stock is down by the feet used, with nothing booked there.
  const after = (await rollsOf(request, grade)).find((r) => r.palletId === roll48.palletId)!;
  expect([after.linFt, after.heldLinFt]).toEqual([4000 - 1280, 0]);
});
