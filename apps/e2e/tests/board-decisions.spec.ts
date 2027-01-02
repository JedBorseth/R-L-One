import type { Page } from "@playwright/test";
import { boardJob, jobBoardPo, openReceipt, stockBoard } from "./buying-records.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { downloadPdf, prints, squashed } from "./pdf-text.ts";
import { newStyle, stubPrint } from "./print-helpers.ts";
import { closeWith, millGrade, orderItem } from "./records.ts";
import {
  contains,
  openDialog,
  openPage,
  pickAction,
  press,
  rowLinking,
  rowWith,
  says,
} from "./screen.ts";
import { type Finding, finish, measureSizes } from "./sideways.ts";
import { testCode } from "./test-codes.ts";

/**
 * Board sourcing decisions: the office sends a job for a decision, whoever holds
 * `purchasing.decide` chooses stock sheets or an order and from which supplier, and the office
 * processes it: raises the board PO, or prints the job sheet with the stock sheet. ZZ data only.
 */

/**
 * A mill's grade at $100/MSF, a 48" x 96" stock sheet of it with 500 free, and two jobs for 700 of
 * an item of it (`boardJob`): 350 sheets each, or four up on the stock sheet, which is 175.
 */
async function twoJobsOnOneGrade(
  rpc: Rpc,
  /** More of the item's design, e.g. a second component's blank. */
  design: Parameters<typeof boardJob>[2] = {},
) {
  const board = await millGrade(rpc);
  const stock = await stockBoard(rpc, board.materialId, {
    partNo: testCode("E2E-", 14),
    quantity: 500,
  });
  const { specNo, woNo: stockJob } = await boardJob(rpc, board.supplierMaterialId, design);
  const { woNo: orderJob } = await orderItem(rpc, specNo, 700, { price: 1.5 });
  return { ...board, stockPartNo: stock.partNo, stockPartId: stock.partId, stockJob, orderJob };
}

/** A job's row on Board decisions. */
const decisionRow = (page: Page, woNo: number) =>
  page.getByRole("row", { name: `Board decision for job ${woNo}` });

/** Opens "Decide" on a job's row. */
const openDecide = (page: Page, woNo: number) =>
  openDialog(decisionRow(page, woNo), "Decide", `Board for job ${woNo}`, { timeout: 30_000 });

/** What is decided for a job, on its row. */
const decided = (page: Page, woNo: number) =>
  decisionRow(page, woNo).getByTestId(`decision-${woNo}`);

/** A job's docket, without the spaces. */
async function docketOf(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}/print`);
  return squashed((await downloadPdf(page)).text);
}

/** The decision on the job's own page. */
const decisionOnJob = (page: Page, woNo: number) =>
  page.getByRole("article", { name: `Board decision for job ${woNo}` });

test("sends jobs for a board decision, decides stock and order, and processes both", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const { millName, grade, stockPartNo, stockJob, orderJob } = await twoJobsOnOneGrade(rpc);
  await stubPrint(page);

  // The office sends the first job from its page, the second through the API.
  await page.goto(`/production/${stockJob}`);
  await expect(page.getByRole("heading", { name: `Job ${stockJob}` })).toBeVisible();
  const send = await openDialog(
    page,
    "Send for board decision",
    `Send job ${stockJob} for a board decision?`,
  );
  await send.getByLabel("Note for the decider (optional)").fill("Customer wants it Friday");
  await closeWith(send, "Send for decision");
  const onJob = decisionOnJob(page, stockJob);
  await says(onJob, "Waiting for a decision", "Customer wants it Friday");
  await expect(page.getByRole("button", { name: "Send for board decision" })).toHaveCount(0);
  await rpc.sendForBoardDecision({ woNo: orderJob });

  // The decider: stock sheets for the first job.
  await openPage(page, "/board-decisions?view=decide", "Board decisions");
  let decide = await openDecide(page, stockJob);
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
    `${grade} · 48 × 96 in: 4 up, 73.1% of the sheet used, 175 sheets`,
  );
  await expect(decide.getByLabel("Sheets to use")).toHaveValue("175");
  await closeWith(decide, "Use stock sheets");

  // An order for the second, from the mill, with a few sheets over.
  decide = await openDecide(page, orderJob);
  const sheets = decide.getByLabel("Sheets", { exact: true });
  await expect(decide.getByRole("radio", { name: "Order board" })).toBeChecked();
  await expect(decide.getByRole("combobox", { name: "Supplier" })).toContainText(millName);
  await expect(sheets).toHaveValue("350");
  await sheets.fill("360");
  await decide.getByLabel("Note for the office (optional)").fill("Ten spare for set-up");
  await closeWith(decide, "Order board");

  // The office processes both: the order raises the board PO.
  await page.goto("/board-decisions?view=process");
  const ordered = decisionRow(page, orderJob);
  await expect(decided(page, orderJob)).toContainText(
    `Order 360 sheets of 37.625 × 46 in, 2 up, from ${millName}`,
  );
  await expect(ordered).toContainText("Ten spare for set-up");
  // What the list is read for shows whole at every width, on two lines if it must.
  for (const width of [1280, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        decided(page, orderJob).evaluate((el) => {
          const cell = el.closest("td") as HTMLElement;
          const text = el.getBoundingClientRect();
          return getComputedStyle(cell).overflowX === "hidden"
            ? "may be cut"
            : text.right <= cell.getBoundingClientRect().right;
        }),
      )
      .toBe(true);
  }
  await press(ordered, "Raise board PO");
  await expect(
    page.getByText(new RegExp(`Board PO \\d+ raised for job ${orderJob}`)),
  ).toBeVisible();
  await expect(ordered).toHaveCount(0);

  // The stock decision prints the job sheet with the stock sheet on it.
  await expect(decided(page, stockJob)).toContainText(
    `Stock sheets: 175 of 48 × 96 in, 4 up (${stockPartNo})`,
  );
  const process = await openDialog(
    decisionRow(page, stockJob),
    "Process and print",
    `Process job ${stockJob}`,
  );
  await press(process, "Print docket without issuing");
  await expect(page).toHaveURL(new RegExp(`/production/${stockJob}/print$`));
  // The part code as Inter sets it: its "x" between figures prints as "×".
  const sheet = squashed((await downloadPdf(page)).text).replace(/×/g, "x");
  expect(sheet).toContain(squashed(stockPartNo).replace(/×/g, "x"));
  expect(sheet).toContain(squashed("Sheets needed 175 (4 out)"));

  // Both jobs keep the history; the ordered one links its PO.
  await page.goto(`/production/${orderJob}`);
  const history = decisionOnJob(page, orderJob);
  await expect(history).toContainText("Processed");
  await expect(history.getByRole("link", { name: /^PO \d+$/ })).toBeVisible();
  await says(
    history.getByRole("list", { name: `History of the board decision for job ${orderJob}` }),
    "Sent for a decision",
  );
});

test("keeps what too few stock sheets leave short on Board to order", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  await stubPrint(page);
  const { stockPartNo, stockJob } = await twoJobsOnOneGrade(rpc);
  await page.goto("/board-to-order");
  const dialog = await openDialog(
    page,
    `Use stock board for job ${stockJob}`,
    `Use stock board for job ${stockJob}`,
    { timeout: 30_000 },
  );
  await expect(dialog.getByLabel("Sheets to use")).toHaveValue("175");
  await expect(dialog.getByTestId("stock-shortfall")).toHaveCount(0);
  await dialog.getByLabel("Sheets to use").fill("35");
  await expect(dialog.getByTestId("stock-shortfall")).toHaveText(
    "35 sheets make 140 of the 700 blanks needed: 560 short. The rest stays on Board to order.",
  );
  await closeWith(dialog, "Use stock sheets");

  // Still listed, for the 280 sheets of its own board that make the other 560.
  await press(page, `Details for job ${stockJob}`);
  await says(
    page.getByTestId(`stock-decided-${stockJob}`),
    `35 stock sheets of ${stockPartNo} are decided for this job and make 140.`,
  );
  prints(
    await docketOf(page, stockJob),
    "Sheets needed 35 (4 out)",
    "And its own board 280 sheets of",
  );
});

test("counts a partition's sheets from its pieces and shows the working", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  await stubPrint(page);
  // Kept as the old system did: the 24 x 70 sheet as the blank, one out.
  const { orderJob, stockJob, stockPartId } = await twoJobsOnOneGrade(rpc, {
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
  await rpc.sendForBoardDecision({ woNo: orderJob });
  await page.goto("/board-decisions?view=decide");
  const decide = await openDecide(page, orderJob);
  await expect(decide.getByTestId("partition-working")).toHaveText(working);
  await expect(decide.getByLabel("Sheets", { exact: true })).toHaveValue("117");
  expect(await docketOf(page, orderJob)).toContain(squashed(working));

  // Too few stock sheets for the other job: the top box and the Board box give the same sheets.
  await rpc.useStockBoardForJob({ woNo: stockJob, stockPartId, sheets: 20 });
  const docket = await docketOf(page, stockJob);
  const [, rest] =
    /20sheetsmake\d+of700\.Theother\d+÷6=(\d+)sheetsofitsownboard/.exec(docket) ?? [];
  contains(
    docket,
    `Anditsownboard${rest}sheets`,
    `Toissue${21 + Number(rest)}(20fromstock+5%=21,and${rest}ofitsownboard)`,
  );
});

test("issues a stock decision's board before its docket prints", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  const { stockPartId, stockJob } = await twoJobsOnOneGrade(rpc);
  await stubPrint(page);
  await rpc.useStockBoardForJob({ woNo: stockJob, stockPartId, sheets: 175 });

  await page.goto("/board-decisions?view=process");
  const process = await openDialog(
    decisionRow(page, stockJob),
    "Process and print",
    `Process job ${stockJob}`,
    { timeout: 30_000 },
  );
  // The 175 sheets the job needs and the usual 5%, from the one lot there is.
  const quantity = process.getByLabel("Sheets to issue");
  await expect(quantity).toHaveValue("184");
  await expect(process.getByTestId("sheets-from")).toContainText("184 from");

  // More than there is: it says so, and neither processes the decision nor opens the docket.
  await quantity.fill("501");
  await press(process, "Issue board and print docket");
  await expect(process.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/board-decisions/);

  await quantity.fill("184");
  await press(process, "Issue board and print docket");
  await expect(page).toHaveURL(new RegExp(`/production/${stockJob}/print$`));
  const docket = squashed((await downloadPdf(page)).text);
  prints(docket, "Sheets needed 175 (4 out)", "Issued 184");

  // The sheets are off stock.
  await page.goto(`/stock/${stockPartId}`);
  await expect(page.getByText("316").first()).toBeVisible();
});

test("a finished job keeps the stock sheets it was cut from", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  const { stockPartId, stockPartNo, stockJob } = await twoJobsOnOneGrade(rpc);
  await rpc.useStockBoardForJob({ woNo: stockJob, stockPartId, sheets: 175 });
  await rpc.issueMaterial({ woNo: stockJob, partId: stockPartId, quantity: 175 });

  await page.goto(`/production/${stockJob}`);
  const board = decisionOnJob(page, stockJob);
  await expect(board).toContainText(`Stock sheets: 175 of 48 × 96 in, 4 up (${stockPartNo})`);
  await rpc.completeWorksOrder({ woNo: stockJob, reason: "ZZ all made" });
  await page.reload();
  await expect(page.getByRole("heading", { name: `Job ${stockJob}` })).toContainText("Complete");
  await says(board, "Processed", `Stock sheets: 175 of 48 × 96 in, 4 up (${stockPartNo})`);

  // Its docket still says what was run.
  const docket = await docketOf(page, stockJob);
  prints(docket, "Sheets needed 175 (4 out)", "Issued 175");
});

test("shows stock sheets promised to another job, and orders the second component with the first", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  // The item's insert: a 12 1/2" x 18 3/4" blank, 3 x 2 out, so 117 sheets of 37 1/2" square.
  const style = await newStyle(rpc, [
    { description: "Box", quantity: 1 },
    { description: "Insert", quantity: 1 },
  ]);
  const { millName, stockPartNo, stockPartId, stockJob, orderJob } = await twoJobsOnOneGrade(rpc, {
    styleId: style.id,
    blank2Width16ths: 200,
    blank2Length16ths: 300,
    numberOutDeckle2: 3,
    numberOutChop2: 2,
  });
  await rpc.useStockBoardForJob({ woNo: stockJob, stockPartId, sheets: 400 });
  await rpc.sendForBoardDecision({ woNo: orderJob });

  // 400 of the 500 sheets are the first job's: 100 are left for this one.
  await page.goto("/board-decisions?view=decide");
  const decide = await openDecide(page, orderJob);
  await decide.getByRole("radio", { name: "Use stock sheets" }).click();
  await expect(decide.getByRole("columnheader", { name: "Promised" })).toBeVisible();
  const sheet = decide.getByTestId(`stock-sheet-${stockPartNo}`);
  await expect(sheet.getByRole("cell", { name: "400", exact: true })).toBeVisible();

  // The insert is named, and ordered on the same PO unless the decider unticks it.
  await decide.getByRole("radio", { name: "Order board" }).click();
  const others = decide.getByRole("region", { name: "The job's other components" });
  await says(others, "Component 2: 117 sheets of 37.5 × 37.5 in", `117 to order from ${millName}`);
  await expect(
    others.getByRole("checkbox", { name: "Order this too when the office processes it" }),
  ).toBeChecked();
  await closeWith(decide, "Order board");

  await page.goto("/board-decisions?view=process");
  await expect(decided(page, orderJob)).toContainText("its other components' board is ordered too");
  await closeWith(decisionRow(page, orderJob), "Raise board PO");
  await page.goto(`/production/${orderJob}`);
  await says(
    decisionOnJob(page, orderJob).getByRole("list", {
      name: `History of the board decision for job ${orderJob}`,
    }),
    /Board PO (\d+) raised; component 2 on board PO \1/,
  );
});

test("sends a job back with a question, the office answers it from the dashboard, and the decider sees it", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const { orderJob } = await twoJobsOnOneGrade(rpc);
  const due = businessDaysFromToday(10);
  await rpc.sendForBoardDecision({ woNo: orderJob });
  const question = `Can the customer take 44 ECT? ${testCode()}`;

  // The decider sees the customer's due date beside when the board is needed: nothing is
  // planned for the job, so that is an estimate.
  await page.goto("/board-decisions?view=decide");
  const card = decisionRow(page, orderJob);
  await expect(card.getByTestId("customer-due")).toHaveText(shownDate(due));
  await expect(card.getByTestId("board-needed-by")).toContainText("est.");

  // Whether the docket is printed, and the docket itself, without leaving the queue.
  await expect(card.getByTestId(`job-sheet-${orderJob}`)).toContainText("Not printed yet");
  const docket = await openDialog(card, "View job sheet", `Job sheet ${orderJob}`);
  await expect(docket).toContainText("Sheets needed");
  await closeWith(docket, "Close");

  // Send back needs the question.
  await pickAction(card, `More for job ${orderJob}`, "Send back");
  const back = page.getByRole("dialog", { name: `Send job ${orderJob} back to the office?` });
  await press(back, "Send back");
  await expect(back.getByRole("alert")).toHaveText("Enter the question or reason.");
  await back.getByLabel("Question or reason").fill(question);
  await closeWith(back, "Send back");
  await expect(card).toHaveCount(0);

  // The office's dashboard lists it with the question and the customer's due date.
  await page.goto("/?dashboard=sales");
  const row = rowLinking(page, orderJob);
  await says(row, question, shownDate(due));
  const answer = await openDialog(
    row,
    `Answer job ${orderJob}`,
    `Answer and send job ${orderJob} for a board decision again?`,
  );
  await expect(answer).toContainText(question);
  await answer.getByLabel("Answer (optional)").fill("Yes, 44 ECT is fine");
  await closeWith(answer, "Send again");
  await expect(row).toHaveCount(0);

  // Back with the decider, the question and the answer together.
  await page.goto("/board-decisions?view=decide");
  const thread = decisionRow(page, orderJob).getByRole("list", {
    name: `Questions and answers on the board decision for job ${orderJob}`,
  });
  await says(thread, question, "Yes, 44 ECT is fine");
});

test("puts a second job's board on the supplier's open PO, and prints only the POs ticked", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const { mill, stockJob: firstJob, orderJob: secondJob } = await twoJobsOnOneGrade(rpc);
  const decideToOrder = async (woNo: number) => {
    const { id } = await rpc.sendForBoardDecision({ woNo });
    await rpc.decideBoardSourcing({ id, choice: "order", supplierCode: mill, sheets: 350 });
    return id;
  };
  const { purchaseOrder } = await rpc.processBoardDecision({ id: await decideToOrder(firstJob) });
  const { poNo } = purchaseOrder!;
  await decideToOrder(secondJob);

  await page.goto("/board-decisions?view=process");
  const row = decisionRow(page, secondJob);
  const ask = await openDialog(row, "Raise board PO", `Order board for job ${secondJob}`, {
    timeout: 30_000,
  });
  await press(ask, `Add to PO ${poNo}`);
  await expect(page.getByText(`Job ${secondJob}'s board added to PO ${poNo}`)).toBeVisible();
  await expect(row).toHaveCount(0);

  // The one PO has both jobs, and can be ticked to print without the rest of the tab.
  await page.goto(`/purchasing/board-orders?tab=job&supplier=${mill}`);
  const order = rowWith(page, String(poNo));
  await says(order, String(firstJob), String(secondJob));
  await order.getByRole("checkbox", { name: `Select PO ${poNo}` }).check();
  await page.getByRole("link", { name: "Print selected (1)" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 order to print");
});

test("warns on the order of late board, and sets aside board of the wrong size until accepted", async ({
  page,
  rpc,
}) => {
  test.setTimeout(120_000);
  const { mill, orderJob: woNo } = await twoJobsOnOneGrade(rpc);
  const { poNo, lines } = await jobBoardPo(rpc, woNo, mill);
  // The order line is due in 10 working days, the board now in 15.
  const late = businessDaysFromToday(15);
  await rpc.setExpectedDeliveryEta({
    poLineIds: [lines[0]!.id],
    etaOn: late,
    etaPart: null,
    note: "ZZ mill down",
  });
  const { orderNo } = await rpc.getWorksOrder({ woNo });
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByTestId("board-after-due")).toContainText(
    `but the board for ${woNo} is expected ${shownDate(late)}`,
  );

  const receive = await openReceipt(page, poNo);
  await press(receive, "Receive all");
  await expect(receive).toContainText("350 sheets");
  await receive.getByLabel("Not what was ordered on line 1").fill("ZZ came 36 x 46");
  await closeWith(receive, "Book receipt");

  await page.goto(`/production/${woNo}`);
  const notice = page.getByTestId("set-aside-board");
  await expect(notice).toContainText("not what was ordered: ZZ came 36 x 46");
  // The issue dialog doesn't offer those sheets, and says why.
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  await expect(issue).toContainText(`350 sheets on PO ${poNo} can't be issued`);
  await expect(issue.getByText(/350 (in stock|available)/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  const accept = await openDialog(notice, "Accept board", "Accept");
  await closeWith(accept, "Accept board");
  await expect(notice).toHaveCount(0);
});

test("shows a custom sheet jobs are short of the same on Board to order and Board inventory", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { grade, materialId, stockPartId, orderJob } = await twoJobsOnOneGrade(rpc);
  // The size both jobs' blanks are bought as: 350 sheets each, none on hand or on order.
  const { partId: customId, partNo: customNo } = await stockBoard(rpc, materialId, {
    partNo: testCode("E2E-", 14),
    deckle16ths: 602,
    chop16ths: 736,
    isStockBoard: false,
  });
  await page.goto("/board-to-order");
  const inventory = page.getByRole("table", { name: "Board inventory" });
  // Shortest first: a long list draws its first rows only, and other tests' board is in it.
  await press(inventory, "Available", { timeout: 30_000 });
  const needed = rowWith(inventory, customNo);
  await expect(needed.getByRole("cell", { name: "700", exact: true })).toBeVisible();
  await expect(needed.getByRole("cell", { name: "-700", exact: true })).toBeVisible();

  await page.goto(`/stock/board?q=${encodeURIComponent(grade)}`);
  await expect(page.getByTestId(`board-${stockPartId}`)).toBeVisible();
  await expect(page.getByTestId(`board-${customId}`)).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Include custom sheets" }).click();
  const row = page.getByTestId(`board-${customId}`);
  await expect(row.getByRole("cell", { name: "700", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "-700", exact: true })).toBeVisible();
  // It is bought for its jobs, on Board to order, not ticked here as stock.
  await expect(row).toContainText("Short for jobs");
  await expect(row.getByRole("checkbox")).toBeDisabled();
  const findings: Array<Finding> = [];
  await measureSizes(page, "/stock/board (custom sheet short for jobs)", findings);
  finish("custom-sheets", findings);
  await row.getByRole("link", { name: "Board to order" }).click();
  await expect(page.getByTestId(`proposal-${orderJob}`)).toBeVisible();
});

test("receives a whole delivery at once and issues its board to the jobs", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { mill, stockJob, orderJob } = await twoJobsOnOneGrade(rpc);
  const jobs = [stockJob, orderJob];
  // A PO for each job: one delivery brings both.
  for (const woNo of jobs) await jobBoardPo(rpc, woNo, mill);
  // The warehouse's tablet: the jobs the board goes to are on it, not under "Show them".
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`/goods-in/by-supplier?supplier=${mill}`);
  const quantities = page.getByLabel(/^Quantity received for PO/);
  await expect(quantities).toHaveCount(2);
  for (const woNo of jobs) {
    await expect(page.getByRole("link", { name: String(woNo), exact: true })).toBeVisible();
  }
  // The jobs' column makes the list no wider than the office's screens.
  const findings: Array<Finding> = [];
  await measureSizes(page, "/goods-in/by-supplier (board for jobs)", findings);
  finish("receive-by-supplier", findings);
  await press(page, "Receive all");
  for (const i of [0, 1]) await expect(quantities.nth(i)).toHaveValue("350");
  const issue = page.getByRole("checkbox", { name: "Issue the board to its job now" });
  await expect(issue).not.toBeChecked();
  await issue.click();
  await press(page, "Book delivery");
  await expect(page.getByText(/^700 sheets issued to jobs/)).toBeVisible();
  for (const woNo of jobs) {
    expect(await rpc.getWorksOrder({ woNo })).toMatchObject({ issuedQty: 350 });
  }
});

test("issues a job's board to it as it is received, when asked", async ({ page, rpc }) => {
  test.setTimeout(90_000);
  const { mill, orderJob: woNo } = await twoJobsOnOneGrade(rpc);
  const { poNo } = await jobBoardPo(rpc, woNo, mill);
  const receive = await openReceipt(page, poNo);
  await press(receive, "Receive all");
  // Nobody has asked for it yet, so it starts off.
  const issue = receive.getByRole("checkbox", { name: "Issue the board to its job now" });
  await expect(issue).not.toBeChecked();
  await issue.click();
  await closeWith(receive, "Book receipt");
  await expect(page.getByText(`350 sheets issued to job ${woNo}`)).toBeVisible();
  expect(await rpc.getWorksOrder({ woNo })).toMatchObject({ issuedQty: 350 });
});
