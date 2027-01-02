import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { newStyle, stubPrint } from "./print-helpers.ts";
import { rpc, testCode } from "./quotes-helpers.ts";
import { type Finding, finish, measureSizes } from "./sideways.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Board sourcing decisions: the office sends a job for a decision, whoever holds
 * `purchasing.decide` chooses stock sheets or an order and from which supplier, and the office
 * processes it: raises the board PO, or prints the job sheet with the stock sheet. ZZ data only.
 */

/**
 * A ZZ grade a mill sells at $100/MSF, a 48" x 96" stock sheet of it with 500 free, and two
 * jobs for 700 off a spec on it: an 18 5/16" x 46" blank two out across a 37 5/8" x 46" sheet
 * (350 sheets), or four up on the stock sheet (175 sheets).
 */
async function twoJobsOnOneGrade(
  request: APIRequestContext,
  /** More of the spec's design, e.g. a second component's blank. */
  design: Record<string, unknown> = {},
) {
  const code = testCode(8);
  const mill = { code: testCode(10), name: `ZZ Mill ${code}` };
  await rpc(request, "createSupplier", mill);
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${code} C`,
    description: "ZZ e2e decision board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill.code,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const stockPartNo = `ZZE2E-${testCode(8)}`;
  const stock = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo: stockPartNo,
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
    reasonText: "ZZ e2e board decision",
  });
  await rpc(request, "createCustomer", { code, name: `ZZ Decision ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ decision carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: price.id,
    ...design,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const job = async () => {
    const created = await rpc<{ line: { worksOrderNo: number | null } }>(
      request,
      "createOrderFromSpec",
      { specNo: spec.specNo, quantity: 700, price: 1.5, dueOn: businessDaysFromToday(10) },
    );
    const woNo = created.line.worksOrderNo;
    if (woNo === null) throw new Error("the order line raised no works order");
    return woNo;
  };
  return {
    mill,
    stockPartNo,
    stockSheet: `ZZ ${code} C · 48 × 96 in`,
    stockPartId: stock.id,
    grade: `ZZ ${code} C`,
    materialId: grade.id,
    stockJob: await job(),
    orderJob: await job(),
  };
}

/** A job's row on Board decisions. */
const decisionRow = (page: Page, woNo: number) =>
  page.getByRole("row", { name: `Board decision for job ${woNo}` });

/** The decision on the job's own page. */
const decisionOnJob = (page: Page, woNo: number) =>
  page.getByRole("article", { name: `Board decision for job ${woNo}` });

test("sends jobs for a board decision, decides stock and order, and processes both", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { mill, stockPartNo, stockSheet, stockJob, orderJob } = await twoJobsOnOneGrade(request);
  await stubPrint(page);

  // The office sends the first job from its page, the second through the API.
  await page.goto(`/production/${stockJob}`);
  await expect(page.getByRole("heading", { name: `Job ${stockJob}` })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Send for board decision" }).click();
  const send = page.getByRole("dialog", { name: `Send job ${stockJob} for a board decision?` });
  await send.getByLabel("Note for the decider (optional)").fill("Customer wants it Friday");
  await send.getByRole("button", { name: "Send for decision" }).click();
  await expect(send).toBeHidden();
  const onJob = decisionOnJob(page, stockJob);
  await expect(onJob).toContainText("Waiting for a decision", { timeout: 30_000 });
  await expect(onJob).toContainText("Customer wants it Friday");
  await expect(page.getByRole("button", { name: "Send for board decision" })).toHaveCount(0);
  await rpc(request, "sendForBoardDecision", { woNo: orderJob });

  // The decider: stock sheets for the first job.
  await page.goto("/board-decisions?view=decide");
  await expect(page.getByRole("heading", { name: "Board decisions", level: 1 })).toBeVisible();
  const first = decisionRow(page, stockJob);
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.getByRole("button", { name: "Decide" }).click();
  let decide = page.getByRole("dialog", { name: `Board for job ${stockJob}` });
  await decide.getByRole("radio", { name: "Use stock sheets" }).click();
  // The picker starts on the best sheet of the item's own board, with the % of it used.
  await expect(decide.getByRole("radio", { name: `Stock sheet ${stockPartNo}` })).toBeChecked();
  const row = decide.getByTestId(`stock-sheet-${stockPartNo}`);
  await expect(row).toContainText("4 up");
  // The whole table, the cost included, without scrolling sideways.
  const table = decide.getByRole("table", { name: "Stock sheets on hand" });
  await expect(table.getByRole("columnheader", { name: "Cost" })).toBeInViewport({ ratio: 1 });
  await expect(row).toContainText("73.1%");
  await expect(row).not.toContainText("Not the item's board");
  await expect(decide).toContainText("% used is the area of the blanks cut from one sheet");
  await expect(decide.getByTestId("chosen-stock-sheet")).toHaveText(
    `${stockSheet}: 4 up, 73.1% of the sheet used, 175 sheets`,
  );
  await expect(decide.getByLabel("Sheets to use")).toHaveValue("175");
  await decide.getByRole("button", { name: "Use stock sheets" }).click();
  await expect(decide).toBeHidden();

  // An order for the second, from the mill, with a few sheets over.
  const second = decisionRow(page, orderJob);
  await second.getByRole("button", { name: "Decide" }).click();
  decide = page.getByRole("dialog", { name: `Board for job ${orderJob}` });
  await expect(decide.getByRole("radio", { name: "Order board" })).toBeChecked();
  await expect(decide.getByRole("combobox", { name: "Supplier" })).toContainText(mill.name);
  await expect(decide.getByLabel("Sheets", { exact: true })).toHaveValue("350");
  await decide.getByLabel("Sheets", { exact: true }).fill("360");
  await decide.getByLabel("Note for the office (optional)").fill("Ten spare for set-up");
  await decide.getByRole("button", { name: "Order board" }).click();
  await expect(decide).toBeHidden();

  // The office processes both: the order raises the board PO.
  await page.goto("/board-decisions?view=process");
  const ordered = decisionRow(page, orderJob);
  await expect(ordered.getByTestId(`decision-${orderJob}`)).toContainText(
    `Order 360 sheets of 37.625 × 46 in, 2 up, from ${mill.name}`,
    { timeout: 30_000 },
  );
  await expect(ordered).toContainText("Ten spare for set-up");
  // What the list is read for shows whole at every width, on two lines if it must.
  for (const width of [1280, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        ordered.getByTestId(`decision-${orderJob}`).evaluate((el) => {
          const cell = el.closest("td") as HTMLElement;
          const text = el.getBoundingClientRect();
          return getComputedStyle(cell).overflowX === "hidden"
            ? "may be cut"
            : text.right <= cell.getBoundingClientRect().right;
        }),
      )
      .toBe(true);
  }
  await ordered.getByRole("button", { name: "Raise board PO" }).click();
  await expect(page.getByText(new RegExp(`Board PO \\d+ raised for job ${orderJob}`))).toBeVisible({
    timeout: 30_000,
  });
  await expect(ordered).toHaveCount(0);

  // The stock decision prints the job sheet with the stock sheet on it.
  const fromStock = decisionRow(page, stockJob);
  await expect(fromStock.getByTestId(`decision-${stockJob}`)).toContainText(
    `Stock sheets: 175 of 48 × 96 in, 4 up (${stockPartNo})`,
  );
  await fromStock.getByRole("button", { name: "Process and print" }).click();
  const process = page.getByRole("dialog", { name: `Process job ${stockJob}` });
  await process.getByRole("button", { name: "Print docket without issuing" }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${stockJob}/print$`), { timeout: 30_000 });
  // The part code as Inter sets it: its "x" between figures prints as "×".
  const sheet = squashed((await downloadPdf(page)).text).replace(/×/g, "x");
  expect(sheet).toContain(squashed(stockPartNo).replace(/×/g, "x"));
  expect(sheet).toContain(squashed("Sheets needed 175 (4 out)"));

  // Both jobs keep the history; the ordered one links its PO.
  await page.goto(`/production/${orderJob}`);
  const history = decisionOnJob(page, orderJob);
  await expect(history).toContainText("Processed", { timeout: 30_000 });
  await expect(history.getByRole("link", { name: /^PO \d+$/ })).toBeVisible();
  await expect(
    history.getByRole("list", { name: `History of the board decision for job ${orderJob}` }),
  ).toContainText("Sent for a decision");
});

test("keeps what too few stock sheets leave short on Board to order", async ({ page, request }) => {
  test.setTimeout(90_000);
  await stubPrint(page);
  const { stockPartNo, stockJob } = await twoJobsOnOneGrade(request);
  await page.goto("/board-to-order");
  await page
    .getByRole("button", { name: `Use stock board for job ${stockJob}` })
    .click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: `Use stock board for job ${stockJob}` });
  await expect(dialog.getByLabel("Sheets to use")).toHaveValue("175");
  await expect(dialog.getByTestId("stock-shortfall")).toHaveCount(0);
  await dialog.getByLabel("Sheets to use").fill("35");
  await expect(dialog.getByTestId("stock-shortfall")).toHaveText(
    "35 sheets make 140 of the 700 blanks needed: 560 short. The rest stays on Board to order.",
  );
  await dialog.getByRole("button", { name: "Use stock sheets" }).click();
  await expect(dialog).toBeHidden();

  // Still listed, for the 280 sheets of its own board that make the other 560.
  await page.getByRole("button", { name: `Details for job ${stockJob}` }).click();
  await expect(page.getByTestId(`stock-decided-${stockJob}`)).toContainText(
    `35 stock sheets of ${stockPartNo} are decided for this job and make 140.`,
  );
  await page.goto(`/production/${stockJob}/print`);
  const sheet = squashed((await downloadPdf(page)).text);
  expect(sheet).toContain(squashed("Sheets needed 35 (4 out)"));
  expect(sheet).toContain(squashed("And its own board 280 sheets of"));
});

test("counts a partition's sheets from its pieces and shows the working", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  await stubPrint(page);
  // Kept as the old system did: the 24 x 70 sheet as the blank, one out.
  const { orderJob, stockJob, stockPartId } = await twoJobsOnOneGrade(request, {
    blankWidth16ths: 24 * 16,
    blankLength16ths: 70 * 16,
    numberOutDeckle: 1,
    trimDeckle16ths: 0,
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
  const working = "6 partitions a sheet (3 rows of 2 long + 4 short). 700 ÷ 6 = 117 sheets";
  await rpc(request, "sendForBoardDecision", { woNo: orderJob });
  await page.goto("/board-decisions?view=decide");
  await decisionRow(page, orderJob)
    .getByRole("button", { name: "Decide" })
    .click({ timeout: 30_000 });
  const decide = page.getByRole("dialog", { name: `Board for job ${orderJob}` });
  await expect(decide.getByTestId("partition-working")).toHaveText(working);
  await expect(decide.getByLabel("Sheets", { exact: true })).toHaveValue("117");
  await page.goto(`/production/${orderJob}/print`);
  expect(squashed((await downloadPdf(page)).text)).toContain(squashed(working));

  // Too few stock sheets for the other job: the top box and the Board box give the same sheets.
  await rpc(request, "useStockBoardForJob", { woNo: stockJob, stockPartId, sheets: 20 });
  await page.goto(`/production/${stockJob}/print`);
  const docket = squashed((await downloadPdf(page)).text);
  const [, rest] =
    /20sheetsmake\d+of700\.Theother\d+÷6=(\d+)sheetsofitsownboard/.exec(docket) ?? [];
  expect(docket).toContain(`Anditsownboard${rest}sheets`);
  expect(docket).toContain(
    `Toissue${21 + Number(rest)}(20fromstock+5%=21,and${rest}ofitsownboard)`,
  );
});

test("issues a stock decision's board before its docket prints", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { stockPartId, stockJob } = await twoJobsOnOneGrade(request);
  await stubPrint(page);
  await rpc(request, "useStockBoardForJob", { woNo: stockJob, stockPartId, sheets: 175 });

  await page.goto("/board-decisions?view=process");
  const row = decisionRow(page, stockJob);
  await row.getByRole("button", { name: "Process and print" }).click({ timeout: 30_000 });
  const process = page.getByRole("dialog", { name: `Process job ${stockJob}` });
  // The 175 sheets the job needs and the usual 5%, from the one lot there is.
  const quantity = process.getByLabel("Sheets to issue");
  await expect(quantity).toHaveValue("184", { timeout: 30_000 });
  await expect(process.getByTestId("sheets-from")).toContainText("184 from");

  // More than there is: it says so, and neither processes the decision nor opens the docket.
  await quantity.fill("501");
  await process.getByRole("button", { name: "Issue board and print docket" }).click();
  await expect(process.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/board-decisions/);

  await quantity.fill("184");
  await process.getByRole("button", { name: "Issue board and print docket" }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${stockJob}/print$`), { timeout: 30_000 });
  const docket = squashed((await downloadPdf(page)).text);
  expect(docket).toContain(squashed("Sheets needed 175 (4 out)"));
  expect(docket).toContain(squashed("Issued 184"));

  // The sheets are off stock.
  await page.goto(`/stock/${stockPartId}`);
  await expect(page.getByText("316").first()).toBeVisible({ timeout: 30_000 });
});

test("a finished job keeps the stock sheets it was cut from", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { stockPartId, stockPartNo, stockJob } = await twoJobsOnOneGrade(request);
  await rpc(request, "useStockBoardForJob", { woNo: stockJob, stockPartId, sheets: 175 });
  await rpc(request, "issueMaterial", { woNo: stockJob, partId: stockPartId, quantity: 175 });

  await page.goto(`/production/${stockJob}`);
  const board = decisionOnJob(page, stockJob);
  await expect(board).toContainText(`Stock sheets: 175 of 48 × 96 in, 4 up (${stockPartNo})`, {
    timeout: 30_000,
  });
  await rpc(request, "completeWorksOrder", { woNo: stockJob, reason: "ZZ all made" });
  await page.reload();
  await expect(page.getByRole("heading", { name: `Job ${stockJob}` })).toContainText("Complete", {
    timeout: 30_000,
  });
  await expect(board).toContainText("Processed");
  await expect(board).toContainText(`Stock sheets: 175 of 48 × 96 in, 4 up (${stockPartNo})`);

  // Its docket still says what was run.
  await page.goto(`/production/${stockJob}/print`);
  const docket = squashed((await downloadPdf(page)).text);
  expect(docket).toContain(squashed("Sheets needed 175 (4 out)"));
  expect(docket).toContain(squashed("Issued 175"));
});

test("shows stock sheets promised to another job, and orders the second component with the first", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  // The item's insert: a 12 1/2" x 18 3/4" blank, 3 x 2 out, so 117 sheets of 37 1/2" square.
  const style = await newStyle(request, [
    { description: "Box", quantity: 1 },
    { description: "Insert", quantity: 1 },
  ]);
  const { mill, stockPartNo, stockPartId, stockJob, orderJob } = await twoJobsOnOneGrade(request, {
    styleId: style.id,
    blank2Width16ths: 200,
    blank2Length16ths: 300,
    numberOutDeckle2: 3,
    numberOutChop2: 2,
  });
  await rpc(request, "useStockBoardForJob", { woNo: stockJob, stockPartId, sheets: 400 });
  await rpc(request, "sendForBoardDecision", { woNo: orderJob });

  // 400 of the 500 sheets are the first job's: 100 are left for this one.
  await page.goto("/board-decisions?view=decide");
  await decisionRow(page, orderJob).getByRole("button", { name: "Decide" }).click();
  const decide = page.getByRole("dialog", { name: `Board for job ${orderJob}` });
  await decide.getByRole("radio", { name: "Use stock sheets" }).click();
  await expect(decide.getByRole("columnheader", { name: "Promised" })).toBeVisible();
  const sheet = decide.getByTestId(`stock-sheet-${stockPartNo}`);
  await expect(sheet.getByRole("cell", { name: "400", exact: true })).toBeVisible();

  // The insert is named, and ordered on the same PO unless the decider unticks it.
  await decide.getByRole("radio", { name: "Order board" }).click();
  const others = decide.getByRole("region", { name: "The job's other components" });
  await expect(others).toContainText("Component 2: 117 sheets of 37.5 × 37.5 in");
  await expect(others).toContainText(`117 to order from ${mill.name}`);
  await expect(
    others.getByRole("checkbox", { name: "Order this too when the office processes it" }),
  ).toBeChecked();
  await decide.getByRole("button", { name: "Order board" }).click();
  await expect(decide).toBeHidden();

  await page.goto("/board-decisions?view=process");
  const ordered = decisionRow(page, orderJob);
  await expect(ordered.getByTestId(`decision-${orderJob}`)).toContainText(
    "its other components' board is ordered too",
    { timeout: 30_000 },
  );
  await ordered.getByRole("button", { name: "Raise board PO" }).click();
  await expect(ordered).toHaveCount(0, { timeout: 30_000 });
  await page.goto(`/production/${orderJob}`);
  await expect(
    decisionOnJob(page, orderJob).getByRole("list", {
      name: `History of the board decision for job ${orderJob}`,
    }),
  ).toContainText(/Board PO (\d+) raised; component 2 on board PO \1/, { timeout: 30_000 });
});

test("sends a job back with a question, the office answers it from the dashboard, and the decider sees it", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { orderJob } = await twoJobsOnOneGrade(request);
  const due = businessDaysFromToday(10);
  await rpc(request, "sendForBoardDecision", { woNo: orderJob });
  const question = `Can the customer take 44 ECT? ${testCode()}`;

  // The decider sees the customer's due date beside when the board is needed: nothing is
  // planned for the job, so that is an estimate.
  await page.goto("/board-decisions?view=decide");
  const card = decisionRow(page, orderJob);
  await expect(card.getByTestId("customer-due")).toHaveText(shownDate(due), {
    timeout: 30_000,
  });
  await expect(card.getByTestId("board-needed-by")).toContainText("est.");

  // Whether the docket is printed, and the docket itself, without leaving the queue.
  await expect(card.getByTestId(`job-sheet-${orderJob}`)).toContainText("Not printed yet");
  await card.getByRole("button", { name: "View job sheet" }).click();
  const docket = page.getByRole("dialog", { name: `Job sheet ${orderJob}` });
  await expect(docket).toContainText("Sheets needed", { timeout: 30_000 });
  await docket.getByRole("button", { name: "Close" }).click();
  await expect(docket).toHaveCount(0);

  // Send back needs the question.
  await card.getByRole("button", { name: `More for job ${orderJob}` }).click();
  await page.getByRole("menuitem", { name: "Send back" }).click();
  const back = page.getByRole("dialog", { name: `Send job ${orderJob} back to the office?` });
  await back.getByRole("button", { name: "Send back" }).click();
  await expect(back.getByRole("alert")).toHaveText("Enter the question or reason.");
  await back.getByLabel("Question or reason").fill(question);
  await back.getByRole("button", { name: "Send back" }).click();
  await expect(back).toBeHidden();
  await expect(card).toHaveCount(0);

  // The office's dashboard lists it with the question and the customer's due date.
  await page.goto("/?dashboard=sales");
  const row = page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: String(orderJob), exact: true }) });
  await expect(row).toContainText(question, { timeout: 30_000 });
  await expect(row).toContainText(shownDate(due));
  await row.getByRole("button", { name: `Answer job ${orderJob}` }).click();
  const answer = page.getByRole("dialog", {
    name: `Answer and send job ${orderJob} for a board decision again?`,
  });
  await expect(answer).toContainText(question);
  await answer.getByLabel("Answer (optional)").fill("Yes, 44 ECT is fine");
  await answer.getByRole("button", { name: "Send again" }).click();
  await expect(answer).toBeHidden();
  await expect(row).toHaveCount(0);

  // Back with the decider, the question and the answer together.
  await page.goto("/board-decisions?view=decide");
  const thread = decisionRow(page, orderJob).getByRole("list", {
    name: `Questions and answers on the board decision for job ${orderJob}`,
  });
  await expect(thread).toContainText(question, { timeout: 30_000 });
  await expect(thread).toContainText("Yes, 44 ECT is fine");
});

test("puts a second job's board on the supplier's open PO, and prints only the POs ticked", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { mill, stockJob: firstJob, orderJob: secondJob } = await twoJobsOnOneGrade(request);
  const decided = async (woNo: number) => {
    const { id } = await rpc<{ id: number }>(request, "sendForBoardDecision", { woNo });
    await rpc(request, "decideBoardSourcing", {
      id,
      choice: "order",
      supplierCode: mill.code,
      sheets: 350,
    });
    return id;
  };
  const { purchaseOrder } = await rpc<{ purchaseOrder: { poNo: number } }>(
    request,
    "processBoardDecision",
    { id: await decided(firstJob) },
  );
  const poNo = purchaseOrder.poNo;
  await decided(secondJob);

  await page.goto("/board-decisions?view=process");
  const row = decisionRow(page, secondJob);
  await row.getByRole("button", { name: "Raise board PO" }).click({ timeout: 30_000 });
  const ask = page.getByRole("dialog", { name: `Order board for job ${secondJob}` });
  await ask.getByRole("button", { name: `Add to PO ${poNo}` }).click();
  await expect(page.getByText(`Job ${secondJob}'s board added to PO ${poNo}`)).toBeVisible({
    timeout: 30_000,
  });
  await expect(row).toHaveCount(0);

  // The one PO has both jobs, and can be ticked to print without the rest of the tab.
  await page.goto(`/purchasing/board-orders?tab=job&supplier=${mill.code}`);
  const order = page.getByRole("row").filter({ hasText: String(poNo) });
  await expect(order).toContainText(String(firstJob), { timeout: 30_000 });
  await expect(order).toContainText(String(secondJob));
  await order.getByRole("checkbox", { name: `Select PO ${poNo}` }).check();
  await page.getByRole("link", { name: "Print selected (1)" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print", {
    timeout: 30_000,
  });
});

test("warns on the order of late board, and sets aside board of the wrong size until accepted", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const { mill, orderJob: woNo } = await twoJobsOnOneGrade(request);
  const [po] = await rpc<ReadonlyArray<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>>(
    request,
    "raiseJobBoardPurchaseOrders",
    { lines: [{ worksOrderNo: woNo, component: 1, supplierCode: mill.code, quantity: 350 }] },
  );
  const { poNo, lines } = po!;
  // The order line is due in 10 working days, the board now in 15.
  const late = businessDaysFromToday(15);
  await rpc(request, "setExpectedDeliveryEta", {
    poLineIds: [lines[0]!.id],
    etaOn: late,
    etaPart: null,
    note: "ZZ mill down",
  });
  const { orderNo } = await rpc<{ orderNo: number }>(request, "getWorksOrder", { woNo });
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByTestId("board-after-due")).toContainText(
    `but the board for ${woNo} is expected ${shownDate(late)}`,
    { timeout: 30_000 },
  );

  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  await receive.getByRole("button", { name: "Receive all" }).click();
  await expect(receive).toContainText("350 sheets");
  await receive.getByLabel("Not what was ordered on line 1").fill("ZZ came 36 x 46");
  await receive.getByRole("button", { name: "Book receipt" }).click();
  await expect(receive).toBeHidden({ timeout: 30_000 });

  await page.goto(`/production/${woNo}`);
  const notice = page.getByTestId("set-aside-board");
  await expect(notice).toContainText("not what was ordered: ZZ came 36 x 46", { timeout: 30_000 });
  // The issue dialog doesn't offer those sheets, and says why.
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  await expect(issue).toContainText(`350 sheets on PO ${poNo} can't be issued`);
  await expect(issue.getByText(/350 (in stock|available)/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await notice.getByRole("button", { name: "Accept board" }).click();
  const accept = page.getByRole("dialog", { name: "Accept" });
  await accept.getByRole("button", { name: "Accept board" }).click();
  await expect(accept).toBeHidden({ timeout: 30_000 });
  await expect(notice).toHaveCount(0);
});

test("shows a custom sheet jobs are short of the same on Board to order and Board inventory", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { grade, materialId, stockPartId, orderJob } = await twoJobsOnOneGrade(request);
  // The size both jobs' blanks are bought as: 350 sheets each, none on hand or on order.
  const customNo = `ZZE2E-${testCode(8)}`;
  const custom = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    partNo: customNo,
    description: "ZZ e2e custom sheet",
    materialId,
    deckle16ths: 602,
    chop16ths: 736,
    isStockBoard: false,
  });
  await page.goto("/board-to-order");
  const inventory = page.getByRole("table", { name: "Board inventory" });
  // Shortest first: a long list draws its first rows only, and other tests' board is in it.
  await inventory.getByRole("button", { name: "Available" }).click({ timeout: 30_000 });
  const needed = inventory.getByRole("row").filter({ hasText: customNo });
  await expect(needed.getByRole("cell", { name: "700", exact: true })).toBeVisible();
  await expect(needed.getByRole("cell", { name: "-700", exact: true })).toBeVisible();

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  await expect(page.getByTestId(`board-${stockPartId}`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(`board-${custom.id}`)).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Include custom sheets" }).click();
  const row = page.getByTestId(`board-${custom.id}`);
  await expect(row.getByRole("cell", { name: "700", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(row.getByRole("cell", { name: "-700", exact: true })).toBeVisible();
  // It is bought for its jobs, on Board to order, not ticked here as stock.
  await expect(row).toContainText("Short for jobs");
  await expect(row.getByRole("checkbox")).toBeDisabled();
  const findings: Array<Finding> = [];
  await measureSizes(page, "/stock/board (custom sheet short for jobs)", findings);
  finish("custom-sheets", findings);
  await row.getByRole("link", { name: "Board to order" }).click();
  await expect(page.getByTestId(`proposal-${orderJob}`)).toBeVisible({ timeout: 30_000 });
});

test("receives a whole delivery at once and issues its board to the jobs", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { mill, stockJob, orderJob } = await twoJobsOnOneGrade(request);
  const jobs = [stockJob, orderJob];
  // A PO for each job: one delivery brings both.
  for (const woNo of jobs) {
    await rpc(request, "raiseJobBoardPurchaseOrders", {
      lines: [{ worksOrderNo: woNo, component: 1, supplierCode: mill.code, quantity: 350 }],
    });
  }
  // The warehouse's tablet: the jobs the board goes to are on it, not under "Show them".
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`/goods-in/by-supplier?supplier=${mill.code}`);
  const quantities = page.getByLabel(/^Quantity received for PO/);
  await expect(quantities).toHaveCount(2, { timeout: 30_000 });
  for (const woNo of jobs) {
    await expect(page.getByRole("link", { name: String(woNo), exact: true })).toBeVisible();
  }
  // The jobs' column makes the list no wider than the office's screens.
  const findings: Array<Finding> = [];
  await measureSizes(page, "/goods-in/by-supplier (board for jobs)", findings);
  finish("receive-by-supplier", findings);
  await page.getByRole("button", { name: "Receive all" }).click();
  for (const i of [0, 1]) await expect(quantities.nth(i)).toHaveValue("350");
  const issue = page.getByRole("checkbox", { name: "Issue the board to its job now" });
  await expect(issue).not.toBeChecked();
  await issue.click();
  await page.getByRole("button", { name: "Book delivery" }).click();
  await expect(page.getByText(/^700 sheets issued to jobs/)).toBeVisible({ timeout: 30_000 });
  for (const woNo of jobs) {
    expect(await rpc(request, "getWorksOrder", { woNo })).toMatchObject({ issuedQty: 350 });
  }
});

test("issues a job's board to it as it is received, when asked", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { mill, orderJob: woNo } = await twoJobsOnOneGrade(request);
  const [po] = await rpc<ReadonlyArray<{ poNo: number }>>(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: woNo, component: 1, supplierCode: mill.code, quantity: 350 }],
  });
  await page.goto(`/purchasing/${po?.poNo}`);
  await page.getByRole("button", { name: "Receive goods" }).click({ timeout: 30_000 });
  const receive = page.getByRole("dialog", { name: "Receive goods" });
  await receive.getByRole("button", { name: "Receive all" }).click();
  // Nobody has asked for it yet, so it starts off.
  const issue = receive.getByRole("checkbox", { name: "Issue the board to its job now" });
  await expect(issue).not.toBeChecked();
  await issue.click();
  await receive.getByRole("button", { name: "Book receipt" }).click();
  await expect(receive).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(`350 sheets issued to job ${woNo}`)).toBeVisible({ timeout: 30_000 });
  expect(await rpc(request, "getWorksOrder", { woNo })).toMatchObject({ issuedQty: 350 });
});
