import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newStyle } from "./print-helpers.ts";
import { rpc, testCode } from "./quotes-helpers.ts";
import { showEveryColumn } from "./table-helpers.ts";

// Wide enough for a line's price and due date to be on its row: a laptop puts them in its details.
test.use({ storageState: STAFF_STATE, viewport: { width: 2200, height: 1000 } });

/**
 * Job board proposals (go-live questionnaire U1, U2): RL One proposes the board for each job
 * that needs sheets, the buyer reviews the hints, changes what they need, ticks and confirms.
 * ZZ data only.
 */

async function newSupplier(request: APIRequestContext, label: string) {
  const code = testCode(10);
  const name = `ZZ Mill ${label} ${code}`;
  await rpc(request, "createSupplier", { code, name });
  return { code, name };
}

/**
 * A ZZ grade sold by two mills (A: $100/MSF under 5,000 ft², $80 from there; B: $95), and a
 * job for 700 off a spec on mill A's grade: an 18 5/16" x 46" blank two out across the deckle
 * with 1" trim, so 350 sheets of 37 5/8" x 46" (4,206.7 ft²).
 */
async function jobNeedingBoard(
  request: APIRequestContext,
  /** More of the spec's design, e.g. a second component's blank. */
  design: Record<string, unknown> = {},
) {
  const millA = await newSupplier(request, "A");
  const millB = await newSupplier(request, "B");
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} C`,
    description: "ZZ e2e board",
  });
  const priceA = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: millA.code,
    bands: [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 99999, pricePerMsf: 80 },
    ],
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: millB.code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 95 }],
  });
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Board ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ board carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: priceA.id,
    ...design,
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
  return { woNo, millA, millB, gradeId: grade.id };
}

/** 2 is the sheet of the spec's second component, "sleeve" a laminated item's inner sleeve. */
type Component = 1 | 2 | "sleeve";

const tagOf = (woNo: number, component: Component = 1) =>
  component === 1 ? `${woNo}` : `${woNo}-${component}`;

/** A job's row on Board to order. */
const proposal = (page: Page, woNo: number, component?: Component) =>
  page
    .getByRole("table", { name: "Board to order" })
    .getByTestId(`proposal-${tagOf(woNo, component)}`);

/** Opens a job's row to its details: the hints in full, and mill scores. */
const openDetails = async (page: Page, woNo: number) => {
  await proposal(page, woNo)
    .getByRole("button", { name: `Details for job ${woNo}` })
    .click();
  return page.getByTestId(`proposal-${woNo}-detail`);
};

test("proposes a job's board with hints and raises the PO the buyer confirms", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { woNo, millA, millB } = await jobNeedingBoard(request);

  await page.goto("/board-to-order");
  await expect(page.getByRole("heading", { name: "Board to order", level: 1 })).toBeVisible();
  const line = proposal(page, woNo);
  await expect(line).toBeVisible({ timeout: 30_000 });
  await showEveryColumn(page);

  // Exactly the sheets the job needs, from the spec's mill, at its price for that area.
  await expect(page.getByTestId(`needs-${woNo}`)).toHaveText("350");
  await expect(line).toContainText("37.625 × 46 in");
  await expect(line.getByLabel(`Sheets for job ${woNo}`)).toHaveValue("350");
  await expect(line.getByRole("combobox", { name: `Supplier for job ${woNo}` })).toContainText(
    millA.name,
  );
  await expect(line.getByTestId(`value-${woNo}`)).toHaveText("$420.67");

  // The hints: the mill's 5 MSF minimum, a price break, a cheaper mill, the ±10% tolerance.
  await expect(page.getByTestId(`check-${woNo}`)).toContainText("Under minimum");
  const details = await openDetails(page, woNo);
  const hints = details.getByRole("list", { name: `Hints for job ${woNo}` });
  await expect(hints).toContainText(`under ${millA.name}'s 5 MSF minimum`);
  await expect(hints).toContainText("+67 sheets (417) reaches the next price break");
  await expect(hints).toContainText(`${millB.name} is $21.04 cheaper`);
  await expect(hints).toContainText("may ship ±10%: 315 to 385 sheets");

  // Nothing is ordered until the buyer confirms: take the price break, tick, raise.
  await hints
    .getByRole("listitem")
    .filter({ hasText: "price break" })
    .getByRole("button", { name: "Order 417" })
    .click();
  await expect(line.getByLabel(`Sheets for job ${woNo}`)).toHaveValue("417");
  await expect(line.getByTestId(`value-${woNo}`)).toHaveText("$400.96");
  await expect(hints).not.toContainText("minimum");

  const raise = page.getByRole("button", { name: "Raise board PO" });
  await expect(raise).toBeDisabled();
  await line.getByRole("checkbox", { name: `Order board for job ${woNo}` }).click();
  await expect(page.getByText(`${millA.name}: 1 line`)).toBeVisible();
  await raise.click();

  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toBeVisible({ timeout: 30_000 });
  await expect(proposal(page, woNo)).toHaveCount(0);
  await raised.getByRole("link", { name: /^PO \d+$/ }).click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  await page.getByRole("tab", { name: "Notes, 1" }).click({ timeout: 30_000 });
  await expect(page.getByText(`Board for job ${woNo}.`)).toBeVisible();
  await expect(page.getByText(/the supplier may ship ±10%/)).toBeVisible();
});

test("warns that a job's board is due after the job runs, before and after it is ordered", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { woNo, millA } = await jobNeedingBoard(request);
  const machineCode = testCode(6);
  await rpc(request, "createMachine", { code: machineCode, description: "ZZ late board press" });
  const operation = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
  });
  const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
    request,
    "planOperation",
    { operationId: operation.id, plannedOn: businessDaysFromToday(3) },
  );
  // The day the machine works, which a weekend can move.
  const runsOn = operations.find((o) => o.id === operation.id)?.plannedOn;
  if (!runsOn) throw new Error("the step was not planned");

  // Wanted by the day it runs, which is in time; a day later is not.
  await page.goto("/board-to-order");
  const line = proposal(page, woNo);
  const due = line.getByLabel(`Due date for job ${woNo}`);
  await expect(due).toHaveValue(shownDate(runsOn), { timeout: 30_000 });
  const checks = page.getByTestId(`check-${woNo}`);
  await expect(checks).not.toContainText("Due after the job runs");
  const late = addDays(runsOn, 1);
  await due.fill(late);
  await expect(checks).toContainText("Due after the job runs");
  await expect(line).toContainText(`The job runs ${shownDate(runsOn)}, before this.`);

  await line.getByRole("checkbox", { name: `Order board for job ${woNo}` }).click();
  await page.getByRole("button", { name: "Raise board PO" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await raised.getByRole("link", { name: /^PO \d+$/ }).click({ timeout: 30_000 });
  await expect(page.getByRole("columnheader", { name: "Job runs" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: String(woNo) })
      .first(),
  ).toContainText(`${shownDate(runsOn)}, before it is in`);

  // The same while a date is typed: on the PO's line, on a line added to it, and for the delivery.
  const warning = `The job runs ${shownDate(runsOn)}, before this.`;
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit line 1" });
  await expect(edit).toContainText(warning);
  await edit.getByLabel("Due", { exact: true }).fill(runsOn);
  await expect(edit).not.toContainText(warning);
  await edit.getByLabel("Due", { exact: true }).fill(late);
  await expect(edit).toContainText(warning);
  await edit.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Add line" }).click();
  const add = page.getByRole("dialog", { name: "Add line" });
  await add.getByLabel("Due", { exact: true }).fill(late);
  await expect(add).not.toContainText(warning);
  await add.getByLabel("Job", { exact: true }).fill(String(woNo));
  await expect(add).toContainText(warning);

  const poNo = new URL(page.url()).pathname.split("/").pop();
  await page.goto(`/expected-deliveries?supplier=${millA.code}`);
  await page
    .getByRole("button", { name: new RegExp(`^Change ETA of PO ${poNo}/1`) })
    .click({ timeout: 30_000 });
  const eta = page.getByRole("dialog", { name: `Change ETA: PO ${poNo}/1` });
  await expect(eta).toContainText(warning);
  await eta.getByLabel("Expected on").fill(runsOn);
  await expect(eta).not.toContainText(warning);
  await eta.getByLabel("Expected on").fill(addDays(late, 1));
  await expect(eta).toContainText(warning);
});

test("starts with the grade's preferred supplier instead of the item's own", async ({
  page,
  request,
}) => {
  const { woNo, millA, millB, gradeId } = await jobNeedingBoard(request);
  await rpc(request, "saveBoardSupplierRule", {
    materialId: gradeId,
    supplierCode: millB.code,
    minWidth16ths: null,
    maxWidth16ths: null,
    minLength16ths: null,
    maxLength16ths: null,
    minMsf: null,
    maxMsf: null,
    customerCode: null,
    notes: "",
  });
  await page.goto("/board-to-order");
  const supplier = proposal(page, woNo).getByRole("combobox", { name: `Supplier for job ${woNo}` });
  await expect(supplier).toHaveText(millB.name, { timeout: 30_000 });
  await supplier.click();
  await expect(
    page.getByRole("option", { name: `${millB.name} (preferred supplier)` }),
  ).toBeVisible();
  await expect(page.getByRole("option", { name: `${millA.name} (item's supplier)` })).toBeVisible();
});

test("holds free sheets of a job's own size for it instead of buying them again", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { woNo, gradeId } = await jobNeedingBoard(request);
  const leftover = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo: `ZZE2E-${testCode(8)}`,
    description: "ZZ e2e leftover sheets",
    materialId: gradeId,
    deckle16ths: 602,
    chop16ths: 736,
    // As board bought for a job is: left out, the part would be a stock sheet.
    isStockBoard: false,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: leftover.id,
    quantityDelta: 400,
    reasonText: "ZZ e2e leftover board",
  });

  await page.goto("/board-to-order");
  const line = proposal(page, woNo);
  await expect(line.getByRole("checkbox", { name: `Order board for job ${woNo}` })).toBeDisabled({
    timeout: 30_000,
  });
  await expect(await openDetails(page, woNo)).toContainText(
    "350 free sheets of this size are in stock",
  );
  await line.getByRole("button", { name: `Hold free sheets for job ${woNo}` }).click();
  await expect(page.getByText(`350 sheets held for job ${woNo}`)).toBeVisible({ timeout: 30_000 });
  await expect(proposal(page, woNo)).toHaveCount(0);
});

test("orders a job's sheets with the item's mill scores or plain, and the PO prints which", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  // Trello card 86: the item's mill scores are 5 7/8", 4 3/8", 5 7/8"; ordering with them is
  // the default.
  const { woNo, millA } = await jobNeedingBoard(request, { millScores16ths: [94, 70, 94] });
  const scores = "5.875 – 4.375 – 5.875″";

  await page.goto("/board-to-order");
  const line = proposal(page, woNo);
  await expect(line).toBeVisible({ timeout: 30_000 });
  const details = await openDetails(page, woNo);
  const withScores = details.getByRole("checkbox", { name: `With mill scores for job ${woNo}` });
  await expect(withScores).toBeChecked();
  await expect(details).toContainText(`With mill scores (${scores})`);

  // The buyer orders plain sheets this time.
  await withScores.click();
  await expect(withScores).not.toBeChecked();
  await expect(details).toContainText('the PO says "No mill scores"');
  await line.getByRole("checkbox", { name: `Order board for job ${woNo}` }).click();
  await expect(page.getByText(`${millA.name}: 1 line`)).toBeVisible();
  await page.getByRole("button", { name: "Raise board PO" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toBeVisible({ timeout: 30_000 });
  await raised.getByRole("link", { name: /^PO \d+$/ }).click();
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(page.getByTestId("line-mill-scores-1")).toHaveText("No mill scores", {
    timeout: 30_000,
  });

  // Still unprinted, so the line can go back to ordering with the scores.
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit line 1" });
  const tick = dialog.getByRole("checkbox", { name: `With mill scores (${scores})` });
  await expect(tick).not.toBeChecked();
  await tick.click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("line-mill-scores-1")).toHaveText(`Mill scores ${scores}`);

  // The printed PO shows the scores the supplier is to put on the sheets.
  await page.goto(`/purchasing/${poNo}/print`);
  expect((await downloadPdf(page)).text).toContain(`Mill scores ${scores}`);
});

test("proposes a second component's sheet as its own line and orders it", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  // A box and two inserts: the insert's 12 1/2" x 18 3/4" blank, 3 x 2 out, so 700 boxes take
  // 234 sheets of 37 1/2" square besides the box's 350.
  const style = await newStyle(request, [
    { description: "Box", quantity: 1 },
    { description: "Insert", quantity: 2 },
  ]);
  const { woNo, millA } = await jobNeedingBoard(request, {
    styleId: style.id,
    blank2Width16ths: 200,
    blank2Length16ths: 300,
    numberOutDeckle2: 3,
    numberOutChop2: 2,
  });
  const name = `job ${woNo} component 2`;

  await page.goto("/board-to-order");
  const box = proposal(page, woNo);
  const insert = proposal(page, woNo, 2);
  await expect(insert).toBeVisible({ timeout: 30_000 });
  await showEveryColumn(page);
  await expect(box.getByTestId(`needs-${woNo}`)).toHaveText("350");
  await expect(insert).toContainText("Component 2");
  await expect(insert.getByTestId(`needs-${woNo}-2`)).toHaveText("234");
  await expect(insert.getByRole("cell", { name: "37.5 × 37.5 in", exact: true })).toBeVisible();
  await expect(insert.getByRole("cell", { name: "6", exact: true })).toBeVisible(); // up
  await expect(insert.getByLabel(`Sheets for ${name}`, { exact: true })).toHaveValue("234");
  await expect(insert.getByRole("combobox", { name: `Supplier for ${name}` })).toContainText(
    millA.name,
  );

  // Raising the second component's line leaves the box's own sheet to order.
  await insert.getByRole("checkbox", { name: `Order board for ${name}`, exact: true }).click();
  await expect(page.getByText(`${millA.name}: 1 line`)).toBeVisible();
  await page.getByRole("button", { name: "Raise board PO" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Raised:" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(proposal(page, woNo, 2)).toHaveCount(0);
  await expect(page.getByTestId(`needs-${woNo}`)).toHaveText("350");
});

test("proposes a laminated job's inner sleeve on its own grade", async ({ page, request }) => {
  test.setTimeout(90_000);
  // The sleeve is bought from its own mill on its own grade, cut to the outer's scores: flap,
  // depth 14 1/16", flap across the 18 5/16" blank, glue tab and four panels along its 46".
  const sleeveMill = await newSupplier(request, "S");
  const sleeveGrade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} B`,
    description: "ZZ e2e sleeve board",
  });
  const sleevePrice = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: sleeveGrade.id,
    supplierCode: sleeveMill.code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 90 }],
  });
  const { woNo, millA } = await jobNeedingBoard(request, {
    innerSleeve: true,
    innerSupplierMaterialId: sleevePrice.id,
    millScores16ths: [34, 225, 34],
    crossScores16ths: [20, 194, 162, 194, 166],
  });
  const name = `job ${woNo} inner sleeve`;

  await page.goto("/board-to-order");
  const outer = proposal(page, woNo);
  const sleeve = proposal(page, woNo, "sleeve");
  await expect(sleeve).toBeVisible({ timeout: 30_000 });
  await showEveryColumn(page);
  await expect(outer.getByTestId(`needs-${woNo}`)).toHaveText("350");
  await expect(outer.getByRole("combobox", { name: `Supplier for job ${woNo}` })).toContainText(
    millA.name,
  );
  // One sleeve a box: 700 sheets, one up, of the sleeve's grade from its mill.
  await expect(sleeve).toContainText("Inner sleeve");
  await expect(sleeve.getByTestId(`needs-${woNo}-sleeve`)).toHaveText("700");
  await expect(sleeve).toContainText("× 46 in");
  await expect(sleeve.getByRole("cell", { name: "1", exact: true })).toBeVisible(); // up
  await expect(sleeve.getByLabel(`Sheets for ${name}`, { exact: true })).toHaveValue("700");
  await expect(sleeve.getByRole("combobox", { name: `Supplier for ${name}` })).toContainText(
    sleeveMill.name,
  );
});

test("keeps a supplier's board minimum and shipping tolerance", async ({ page, request }) => {
  const mill = await newSupplier(request, "C");
  await page.goto(`/suppliers/${mill.code}`);
  await expect(page.getByText("5 MSF minimum, ships ±10%")).toBeVisible({ timeout: 30_000 });
  await rpc(request, "updateSupplier", {
    code: mill.code,
    boardMinMsf: 3,
    boardSmallOrderPremium: 45,
    boardTolerancePct: 8,
  });
  await page.reload();
  await expect(page.getByText("3 MSF minimum ($45.00 under it), ships ±8%")).toBeVisible({
    timeout: 30_000,
  });
});

test("puts a job on stock board of another grade instead of ordering it", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { woNo } = await jobNeedingBoard(request);
  // A stock sheet of another ZZ grade and flute, 50" x 100" with 300 free: the 18 5/16" x 46"
  // blank goes 4 up, using 67.4% of the sheet, so the 700 blanks take 175 sheets.
  const flute = testCode(6);
  await rpc(request, "upsertFlute", { code: flute, description: "ZZ e2e flute" });
  const otherGrade = `ZZ ${testCode(8)}`;
  const other = await rpc<{ id: number }>(request, "createMaterial", {
    grade: otherGrade,
    fluteCode: flute,
    description: "ZZ e2e other stock board",
  });
  const stockPartNo = `ZZE2E-${testCode(8)}`;
  const stock = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo: stockPartNo,
    description: "ZZ e2e other stock sheet",
    materialId: other.id,
    deckle16ths: 50 * 16,
    chop16ths: 100 * 16,
    isStockBoard: true,
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: stock.id,
    quantityDelta: 300,
    reasonText: "ZZ e2e stock board",
  });

  await page.goto("/board-to-order");
  const line = proposal(page, woNo);
  await expect(line).toBeVisible({ timeout: 30_000 });
  await line.getByRole("button", { name: `Use stock board for job ${woNo}` }).click();
  const dialog = page.getByRole("dialog", { name: `Use stock board for job ${woNo}` });

  // Every stock board is offered; the flute filter narrows it, and the sheet says it is not
  // the item's board.
  await dialog.getByRole("combobox", { name: "Flute" }).click();
  await page.getByRole("option", { name: `${flute} flute` }).click();
  const row = dialog.getByTestId(`stock-sheet-${stockPartNo}`);
  await expect(row).toContainText("4 up");
  await expect(row).toContainText("67.4%");
  await expect(row).toContainText("175");
  await expect(row).toContainText("Not the item's board");
  await dialog.getByRole("radio", { name: `Stock sheet ${stockPartNo}` }).check();
  await expect(dialog.getByTestId("chosen-stock-sheet")).toContainText(
    `${otherGrade} · 50 × 100 in: 4 up, 67.4% of the sheet used, 175 sheets`,
  );
  await expect(dialog.getByLabel("Sheets to use")).toHaveValue("175");
  await dialog.getByLabel("Note for the office (optional)").fill("Use up the other flute");
  await dialog.getByRole("button", { name: "Use stock sheets" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  // The job leaves Board to order at once, decided on the stock sheet for the office.
  await expect(proposal(page, woNo)).toHaveCount(0, { timeout: 30_000 });
  await page.goto("/board-decisions?view=process");
  const decided = page.getByRole("row", { name: `Board decision for job ${woNo}` });
  await expect(decided.getByTestId(`decision-${woNo}`)).toContainText(
    `Stock sheets: 175 of 50 × 100 in, 4 up (${stockPartNo})`,
    { timeout: 30_000 },
  );
  await expect(decided).toContainText("Use up the other flute");
});

/** A ZZ grade at $80/MSF from its mill, with 1,500 stock sheets of 48" x 40" free. */
async function gradeWithStockSheets(request: APIRequestContext) {
  const mill = async (pricePerMsf: number, materialId: number) => {
    const code = testCode(10);
    await rpc(request, "createSupplier", { code, name: `ZZ Mill ${code}` });
    const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
      materialId,
      supplierCode: code,
      bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf }],
    });
    return { code, priceId: price.id };
  };
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} C`,
    description: "ZZ e2e board",
  });
  const { code, priceId } = await mill(80, grade.id);
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 768,
    chop16ths: 640,
    isStockBoard: true,
  });
  const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
    request,
    "createPurchaseOrder",
    {
      type: "board",
      supplierCode: code,
      lines: [{ partId: sheet.id, quantity: 1500, price: 36 }],
    },
  );
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 1500 }],
  });
  return priceId;
}

/** A job for 1,000 boxes of `pieces` 40" x 40" blanks, one to a sheet. */
async function jobOfPieces(request: APIRequestContext, supplierMaterialId: number, pieces: number) {
  const customerCode = testCode();
  await rpc(request, "createCustomer", { code: customerCode, name: `ZZ Board ${customerCode}` });
  const style = await newStyle(request, [{ description: "Half box", quantity: pieces }]);
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    styleId: style.id,
    description: `ZZ ${pieces}-piece carton`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 640,
    blankLength16ths: 640,
    numberOutDeckle: 1,
    supplierMaterialId,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const { line } = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  return line.worksOrderNo;
}

test("offers stock sheets for a job only when there are enough for all its pieces", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const board = await gradeWithStockSheets(request);
  const onePiece = await jobOfPieces(request, board, 1);
  const twoPiece = await jobOfPieces(request, board, 2);

  await page.goto("/board-to-order");
  const hints = (woNo: number) => page.getByRole("list", { name: `Hints for job ${woNo}` });
  await expect(page.getByLabel(`Sheets for job ${onePiece}`)).toHaveValue("1000", {
    timeout: 60_000,
  });
  await expect(page.getByLabel(`Sheets for job ${twoPiece}`)).toHaveValue("2000");
  await openDetails(page, onePiece);
  await openDetails(page, twoPiece);
  await expect(hints(onePiece)).toContainText("1,000 of the 1,500 free sheets");
  // The two-piece box needs 2,000 sheets: 1,500 are not enough.
  await expect(hints(twoPiece)).toContainText("may ship");
  await expect(hints(twoPiece)).not.toContainText("free sheets");
});
