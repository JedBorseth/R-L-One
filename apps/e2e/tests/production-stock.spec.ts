import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * The Production list paged and searched on the server, jobs waiting to be booked to stock,
 * booking stock pallet by pallet, reversing a receipt, jobs for stock, and finishing a job at
 * the shop-floor tablet.
 */
test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

interface Job {
  readonly woNo: number;
  readonly partId: number;
  readonly partNo: string;
  readonly status: string;
  readonly operations: ReadonlyArray<{ readonly id: number }>;
  readonly receipts: ReadonlyArray<{
    readonly id: number;
    readonly quantity: number;
    readonly reason: string;
    readonly palletIds: ReadonlyArray<number>;
  }>;
  readonly pallets: ReadonlyArray<{ readonly producedQty: number }>;
}

const getJob = (request: APIRequestContext, woNo: number) =>
  rpc<Job>(request, "getWorksOrder", { woNo });

/** An operator to book with. */
async function operator(request: APIRequestContext, code: string) {
  const operatorCode = `ZZOP${code.slice(-4)}`;
  const name = `ZZ Operator ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: name,
  });
  return { operatorCode, name };
}

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
}

test("scrolls, searches and filters the job list on the server", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  const { partId } = await getJob(request, woNo);
  // 51 jobs for stock of the same part: with the order's job, more than loads at a time.
  const stockJobs: Array<number> = [];
  for (let batch = 0; batch < 51; batch += 17) {
    const created = await Promise.all(
      Array.from({ length: Math.min(17, 51 - batch) }, (_, i) =>
        rpc<{ woNo: number }>(request, "createStockWorksOrder", {
          partId,
          quantity: 100 + batch + i,
          dueOn: businessDaysFromToday(20),
        }),
      ),
    );
    stockJobs.push(...created.map((j) => j.woNo));
  }

  await page.goto("/production");
  await expect(page.getByText("To book to stock", { exact: true }).first()).toBeVisible();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page).toHaveURL(new RegExp(`q=${code}`));
  const count = page.getByTestId("list-count");
  // Earliest due first: the order's job is due before the stock jobs.
  await expect(page.getByRole("row").filter({ hasText: String(woNo) })).toBeVisible();
  await expect(count).toHaveText(/^(First 50|52) jobs$/);
  // The rest load as the list is scrolled.
  await count.scrollIntoViewIfNeeded();
  await expect(count).toHaveText("52 jobs");

  // A job number finds the one job.
  const last = stockJobs[stockJobs.length - 1]!;
  await page.getByRole("textbox", { name: "Search" }).fill(String(last));
  await expect(count).toHaveText("1 job");
  await expect(page.getByRole("row").filter({ hasText: String(last) })).toBeVisible();

  // Finished jobs are not outstanding; the Complete view shows them.
  // Nothing was booked on it, so completing asks for a reason.
  await rpc(request, "completeWorksOrder", { woNo: last, reason: "ZZ test" });
  await page.reload();
  await expect(count).toHaveText("0 jobs");
  await page.getByRole("combobox", { name: "Show" }).click();
  await page.getByRole("option", { name: "Complete" }).click();
  await expect(page).toHaveURL(/list=complete/);
  await expect(page.getByRole("row").filter({ hasText: String(last) })).toContainText("Complete");
});

test("lists a finished job to book to stock, prompts for it, and books uneven pallets", async ({
  page,
  request,
}) => {
  // An order for 1,000 whose spec puts 250 on a pallet.
  const { code, woNo } = await newJob(request);
  const { name } = await operator(request, code);
  await openJob(page, woNo);

  // Booking the whole quantity on the last step finishes the job and asks for its stock in
  // the same dialog; 0 leaves it to be booked later.
  await page.getByRole("button", { name: "Book production" }).first().click();
  const book = page.getByRole("dialog");
  await book.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name }).click();
  await book.getByRole("spinbutton", { name: "Good" }).fill("1000");
  const toStock = book.getByRole("spinbutton", { name: "Quantity to stock" });
  await expect(toStock).toHaveValue("1000");
  await toStock.fill("0");
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book).toBeHidden();
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toContainText("Complete");

  // The finished job is on the list of jobs to book to stock.
  await page.goto(`/production?list=to-stock&q=${code}`);
  const row = page.getByRole("row").filter({ hasText: String(woNo) });
  await expect(row.locator('td[data-col="toBook"]')).toHaveText("1,000");
  await row.click();
  const waiting = page.getByRole("status").filter({ hasText: "made and not booked to stock" });
  await expect(waiting).toContainText("1,000 made");
  await waiting.getByRole("button", { name: "Book to stock" }).click();

  // 600 is two full pallets of 250 and one of 100, as lines of the pallet breakdown; staff can
  // make them what they really are.
  const stock = page.getByRole("dialog");
  await stock.getByRole("spinbutton", { name: "Quantity" }).fill("600");
  const pallets = (line: number) =>
    stock.getByRole("spinbutton", { name: `No. pallets, line ${line}`, exact: true });
  const each = (line: number) =>
    stock.getByRole("spinbutton", { name: `Qty per pallet, line ${line}`, exact: true });
  await expect(pallets(1)).toHaveValue("2");
  await expect(each(1)).toHaveValue("250");
  await expect(pallets(2)).toHaveValue("1");
  await expect(each(2)).toHaveValue("100");
  await expect(pallets(3)).toHaveCount(0);
  await each(2).fill("90");
  const total = stock.getByTestId("pallet-total");
  await expect(total).toContainText("3 pallets");
  await expect(total).toContainText("590 of 600");
  // Not booked until it adds up.
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock.getByRole("alert")).toContainText("The pallets add up to 590, not 600");
  await stock.getByRole("button", { name: "Add line" }).click();
  await expect(pallets(3)).toHaveValue("1");
  await expect(each(3)).toHaveValue("10");
  await expect(total).toContainText("600 of 600");
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock).toBeHidden();
  await expect(waiting).toContainText("400 made");

  const job = await getJob(request, woNo);
  expect(job.pallets.map((p) => p.producedQty)).toEqual([250, 250, 90, 10]);
});

test("asks why before booking more to stock than the job made", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  await openJob(page, woNo);
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await stock.getByRole("spinbutton", { name: "Quantity" }).fill("500");
  await expect(stock.getByRole("status")).toContainText(
    "Nothing has been booked off the last machine yet.",
  );
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock.getByRole("alert")).toContainText("Say why this stock is going in.");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ counted on the floor");
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock).toBeHidden();
  const received = page.getByRole("table").filter({ hasText: "Reason given" });
  await expect(received).toContainText("ZZ counted on the floor");
  const [receipt] = (await getJob(request, woNo)).receipts;
  expect(receipt).toMatchObject({ quantity: 500, reason: "ZZ counted on the floor" });
});

test("reverses an untouched stock receipt, and refuses one whose pallet has moved", async ({
  page,
  request,
}) => {
  const { woNo } = await newJob(request);
  const { partId } = await getJob(request, woNo);
  await rpc(request, "bookToStock", { woNo, quantity: 100, reason: "ZZ test" });
  const moved = await rpc<{ palletIds: ReadonlyArray<number> }>(request, "bookToStock", {
    woNo,
    quantity: 200,
    reason: "ZZ test",
  });
  // Ten off the second receipt's pallet: it is no longer as the receipt left it.
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId,
    palletId: moved.palletIds[0],
    quantityDelta: -10,
    reasonText: "ZZ damaged",
  });

  await openJob(page, woNo);
  await page.getByRole("button", { name: "Reverse receipt of 100" }).click();
  const reverse = page.getByRole("dialog");
  await expect(reverse.getByRole("heading", { name: "Reverse this receipt?" })).toBeVisible();
  await reverse.getByRole("textbox", { name: "Reason" }).fill("ZZ booked to the wrong job");
  await reverse.getByRole("button", { name: "Reverse receipt" }).click();
  await expect(reverse).toBeHidden();
  const received = page.getByRole("table").filter({ hasText: "Reversal" });
  await expect(received).toContainText("ZZ booked to the wrong job");
  await expect(received).toContainText("Reversed");
  await expect(page.getByRole("button", { name: "Reverse receipt of 100" })).toHaveCount(0);

  await page.getByRole("button", { name: "Reverse receipt of 200" }).click();
  await reverse.getByRole("textbox", { name: "Reason" }).fill("ZZ wrong job too");
  await reverse.getByRole("button", { name: "Reverse receipt" }).click();
  await expect(reverse.getByRole("alert")).toContainText(
    `Pallet ${moved.palletIds[0]} has been moved, split, allocated, adjusted or counted`,
  );
  const job = await getJob(request, woNo);
  expect(job.receipts.map((r) => r.quantity).sort((a, b) => a - b)).toEqual([-100, 100, 200]);
});

test("raises a job for stock from Production", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  const { partNo } = await getJob(request, woNo);
  await page.goto("/production");
  // The job list renders in the browser only: once its row count shows, React has hydrated.
  await expect(page.getByTestId("list-count")).toBeVisible();
  await page.getByRole("button", { name: "New stock job" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Part" }).fill(partNo);
  await dialog.getByRole("list", { name: "Parts" }).getByRole("button", { name: partNo }).click();
  await dialog.getByRole("spinbutton", { name: "Quantity" }).fill("750");
  await dialog.getByRole("textbox", { name: "Job notes" }).fill("ZZ top up the shelf");
  await dialog.getByRole("button", { name: "Raise job" }).click();
  await expect(page).toHaveURL(/\/production\/\d+$/);
  const stockWoNo = Number(page.url().split("/").pop());
  await expect(page.getByRole("heading", { name: `Job ${stockWoNo}` })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Stock job");
  await page.getByRole("tab", { name: "Notes, 1" }).click();
  await expect(page.getByText("ZZ top up the shelf")).toBeVisible();
  const job = await getJob(request, stockWoNo);
  expect(job).toMatchObject({ partNo, status: "open" });
});

test.describe("at the tablet", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

  /** Plans an operation for today, or the machine's last working day before it. */
  async function planToday(request: APIRequestContext, operationId: number) {
    const today = businessToday();
    for (let back = 0; back < 10; back++) {
      const day = new Date(`${today}T00:00:00Z`);
      day.setUTCDate(day.getUTCDate() - back);
      const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
        request,
        "planOperation",
        { operationId, plannedOn: day.toISOString().slice(0, 10) },
      );
      const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
      if (plannedOn && plannedOn <= today) return;
    }
    throw new Error("the machine has no working day to plan on");
  }

  /**
   * An order for 100 of a spec cut from a stock sheet, 60 to a pallet, planned on a made-up
   * machine today; a pallet of 300 sheets in stock; and an operator.
   */
  async function boardJob(request: APIRequestContext) {
    const code = testCode();
    const material = await rpc<{ id: number }>(request, "createMaterial", {
      grade: `${code}B`,
      description: "ZZ e2e tablet board",
    });
    const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
      kind: "board",
      materialId: material.id,
      deckle16ths: 480,
      chop16ths: 960,
      sheetCost: 1.25,
    });
    const pallet = await rpc<{ id: number }>(request, "adjustStock", {
      confirmSharedStock: true,
      partId: sheet.id,
      quantityDelta: 300,
      reasonText: "ZZ e2e board",
    });
    await rpc(request, "createCustomer", { code, name: `ZZ Tablet ${code}` });
    const spec = await rpc<{ specNo: string }>(request, "createSpec", {
      customerCode: code,
      description: "ZZ tablet carton",
      length16ths: 293,
      width16ths: 200,
      depth16ths: 168,
      stockBoardPartId: sheet.id,
      palletQty: 60,
    });
    await rpc(request, "setSpecQtyBreaks", {
      specNo: spec.specNo,
      breaks: [{ quantity: 100, priceEach: 1.5 }],
    });
    await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
    const created = await rpc<{ line: { worksOrderNo: number | null } }>(
      request,
      "createOrderFromSpec",
      { specNo: spec.specNo, quantity: 100, price: 1.5, dueOn: businessDaysFromToday(10) },
    );
    const woNo = created.line.worksOrderNo;
    if (woNo === null) throw new Error("the order line raised no works order");
    const machineCode = `ZZ${code.slice(-4)}`;
    await rpc(request, "createMachine", { code: machineCode, description: "ZZ tablet press" });
    const operation = await rpc<{ id: number }>(request, "addJobOperation", {
      woNo,
      seq: 10,
      machineCode,
    });
    await planToday(request, operation.id);
    const { operatorCode } = await operator(request, code);
    return {
      woNo,
      machineCode,
      operationId: operation.id,
      operatorCode,
      palletId: pallet.id,
      sheetNo: sheet.partNo,
    };
  }

  test("issues board, books stock off a finished job and prints its labels", async ({
    page,
    request,
  }) => {
    test.slow();
    const { woNo, machineCode, operationId, operatorCode } = await boardJob(request);
    await page.goto(`/floor?machine=${machineCode}`);
    // The first visit to the tablet compiles the page on a cold dev server.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode, {
      timeout: 30_000,
    });
    await page.getByRole("region", { name: "To run now" }).getByRole("button").first().click();
    const job = page.getByRole("article", { name: `Job ${woNo}` });
    const controls = page.getByRole("complementary", { name: "Controls" });
    await expect(controls).toContainText("Issue it here first");

    // The board is issued at the machine, with the office's dialog.
    await controls.getByRole("button", { name: "Issue board" }).click();
    const issue = page.getByRole("dialog");
    // The job's board is the first line, by its size in inches; no pallet to choose.
    await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("30 × 60 in");
    await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("120");
    await issue.getByRole("button", { name: "Issue", exact: true }).click();
    await expect(issue).toBeHidden();
    // Stock board is to be issued with 5% more (105): beyond that is over.
    await expect(job).toContainText("100 needed + 5% = 105 sheets · 120 issued · 15 over");
    await expect(controls.getByRole("button", { name: "Start run" })).toBeVisible();

    // The run finishes the job; what is left at the machine is its stock and labels.
    await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
    await page.reload();
    await page.getByRole("button", { name: "Stop" }).click();
    const stop = page.getByRole("dialog");
    await stop.getByRole("textbox", { name: "Good" }).fill("100");
    await stop.getByRole("button", { name: "Stop and book" }).click();
    await expect(stop).toBeHidden();
    const finished = page.getByRole("region", { name: `Job ${woNo} finished` });
    await expect(finished).toContainText("100 to book to stock");
    await finished.getByRole("button", { name: "Book to stock" }).click();
    const stock = page.getByRole("dialog");
    await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("100");
    await expect(stock.getByRole("spinbutton", { name: "Qty per pallet, line 1" })).toHaveValue(
      "60",
    );
    await expect(stock.getByRole("spinbutton", { name: "Qty per pallet, line 2" })).toHaveValue(
      "40",
    );
    // The last of the job: the close-out checks ask for a reason when something is off.
    await expect(stock.getByRole("checkbox", { name: /The last of the job/ })).toBeChecked();
    await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ checked on the floor");
    await stock.getByRole("button", { name: "Book to stock" }).click();
    await expect(stock).toBeHidden();
    await expect(finished).toContainText("100 of 100 in stock");

    await finished.getByRole("link", { name: "Print labels" }).click();
    await expect(page).toHaveURL(new RegExp(`/production/${woNo}/labels`));
    expect((await getJob(request, woNo)).pallets.map((p) => p.producedQty)).toEqual([60, 40]);
    // The way back is to this machine's screen, not the office's job page.
    await page.getByRole("link", { name: "Back to the machine" }).click();
    await expect(page).toHaveURL(/\/floor$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  });
});
