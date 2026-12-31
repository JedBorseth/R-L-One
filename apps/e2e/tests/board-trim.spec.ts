import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The job and stock screens load several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 150_000 });

/**
 * Board by the sheet, by PO, and trim at $0 (Trello cards 98 and 100; docs/departures.md,
 * "Board is tracked by the sheet, by PO" and "Trim is reused at $0"): a size on two POs is one
 * total, issuing picks the PO, a PO traces to the jobs that used it, a job's leftovers move to
 * trim at $0, trim that was never in RL One is added by hand, rack trim is marked with its PO,
 * and a finished pallet splits in two.
 */

interface Po {
  readonly poNo: number;
  readonly lines: ReadonlyArray<{ readonly id: number }>;
}

/**
 * A ZZ 30" × 60" stock sheet with 300 sheets received on a board PO and 100 more of PO
 * unknown (an adjustment).
 */
async function boardOnTwoPos(request: APIRequestContext) {
  const supplierCode = testCode("M", 10);
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const grade = await rpc<{ id: number; grade: string }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} B`,
    description: "ZZ e2e trim board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const part = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 480,
    chop16ths: 960,
    isStockBoard: true,
  });
  const po = await rpc<Po>(request, "createPurchaseOrder", {
    type: "board",
    supplierCode,
    lines: [{ partId: part.id, quantity: 300 }],
  });
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 300 }],
  });
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 100,
    reasonText: "ZZ e2e board, PO unknown",
  });
  return { part, grade, poNo: po.poNo };
}

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
}

test("issues board by PO, traces the PO to the job, and moves leftovers to trim at $0", async ({
  page,
  request,
}) => {
  const { part, grade, poNo } = await boardOnTwoPos(request);
  // 1,000 boxes two up: 500 sheets.
  const { woNo, orderNo } = await newJob(request, {
    stockBoardPartId: part.id,
    numberOutDeckle: 2,
  });

  // The part page shows one total with the sheets per PO underneath.
  await page.goto(`/stock/${part.id}`);
  // The lots table (the stock history table below also names the PO).
  const lots = page
    .getByRole("table")
    .filter({ hasText: `PO ${poNo}` })
    .filter({ hasText: "Cost / sheet" });
  await expect(lots).toContainText("PO unknown", { timeout: 30_000 });

  // Issue 100 from PO unknown, then the rest oldest PO first.
  await openJob(page, woNo);
  await page.getByRole("button", { name: "Issue material" }).first().click();
  let issue = page.getByRole("dialog", { name: "Issue material" });
  await issue.getByRole("button", { name: "None", exact: true }).click();
  await issue.getByRole("combobox", { name: "PO for line 1" }).click();
  await page.getByRole("option", { name: /^PO unknown/ }).click();
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("100");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();

  await page.getByRole("button", { name: "Issue material" }).first().click();
  issue = page.getByRole("dialog", { name: "Issue material" });
  await issue.getByRole("button", { name: "None", exact: true }).click();
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("250");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();

  const issued = page.getByRole("table").filter({ hasText: part.partNo }).first();
  await expect(issued).toContainText(`PO ${poNo}`);
  await expect(issued).toContainText("PO unknown");
  const panel = page.locator('[data-slot="panel"]').filter({ hasText: "Board POs and trim" });
  await expect(panel).toContainText(`PO ${poNo}`);

  // Move 60 leftover sheets to trim: the job keeps the board, the trim is $0.
  await panel.getByRole("button", { name: "Move leftovers to trim" }).click();
  const move = page.getByRole("dialog", { name: "Move to trim" });
  // It starts from the sheet the job ran on.
  await expect(move.getByRole("combobox", { name: "Grade" })).toContainText(grade.grade);
  await expect(move.getByLabel("Width (in)")).toHaveValue("30");
  await expect(move.getByLabel("Length (in)")).toHaveValue("60");
  await move.getByLabel("Width (in)").fill("20");
  await move.getByLabel("Length (in)").fill("30");
  await move.getByLabel("Trimmed sheets").fill("60");
  await move.getByLabel("Original PO").click();
  await page.getByRole("option", { name: `PO ${poNo}` }).click();
  await move.getByRole("button", { name: "Move to trim" }).click();
  await expect(move).toBeHidden();
  await expect(panel).toContainText(/60 × TRIM/);

  // Rack trim, with its PO: nothing is counted.
  await panel.getByRole("button", { name: "Used rack trim" }).click();
  const rack = page.getByRole("dialog", { name: "Used rack trim" });
  await rack.getByLabel("PO on the load tag").fill(`PO ${poNo}`);
  await rack.getByRole("button", { name: "Mark used rack trim" }).click();
  await expect(rack).toBeHidden();
  await expect(panel).toContainText("Used rack trim (not counted)");

  // The trim is on the Trim screen at $0, with its PO.
  await page.goto("/stock/trim");
  await expect(page.getByRole("heading", { name: "Trim", level: 1 })).toBeVisible();
  const trimRow = page
    .getByRole("row")
    .filter({ hasText: `PO ${poNo}` })
    .first();
  await expect(trimRow).toContainText("60", { timeout: 30_000 });
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: String(woNo) })
      .first(),
  ).toBeVisible();

  // Trace the PO from the load tag: the job, its order, as sheets and rack trim, and the trim.
  await page.goto(`/stock/board-trace?po=${poNo}`);
  const jobs = page.getByRole("row").filter({ hasText: String(woNo) });
  await expect(jobs.first()).toBeVisible({ timeout: 30_000 });
  await expect(jobs.filter({ hasText: String(orderNo) }).first()).toBeVisible();
  await expect(jobs.filter({ hasText: "Rack trim" })).toHaveCount(1);
  await expect(page.getByText("Moved or added to trim")).toBeVisible();
});

test("adds trim by hand with its PO, and names board by grade and inches to move to trim", async ({
  page,
  request,
}) => {
  const { part, grade } = await boardOnTwoPos(request);
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/stock/trim");
  await expect(page.getByRole("heading", { name: "Trim", level: 1 })).toBeVisible({
    timeout: 30_000,
  });

  // Move to trim: the board is found by its size in inches, and its part number is not shown.
  const move = page.getByRole("dialog", { name: "Move to trim" });
  await expect(async () => {
    await page.getByRole("button", { name: "Move stock board to trim" }).click({ timeout: 1000 });
    await expect(move).toBeVisible({ timeout: 2000 });
  }).toPass();
  await move.getByRole("combobox", { name: "Stock board" }).click();
  const search = page.getByPlaceholder("Search size or grade, e.g. 48 x 96…");
  await search.fill(`${grade.grade} 60 x 30`);
  await expect(page.getByText("No free stock board matches.")).toBeVisible();
  await search.fill(`${grade.grade} 30 x 60`);
  const option = page.getByRole("option", { name: `${grade.grade} · 30 × 60 in` });
  await expect(option).toContainText("400 free");
  await expect(option).not.toContainText(part.partNo);
  await option.click();
  await expect(move.getByRole("combobox", { name: "Stock board" })).toHaveText(
    `${grade.grade} · 30 × 60 in`,
  );
  await move.getByRole("button", { name: "Cancel" }).click();
  await expect(move).toBeHidden();

  // Add trim: under the cut-off it warns, and goes in only once told to track it anyway.
  const po = testCode("P", 10);
  await page.getByRole("button", { name: "Add trim" }).click();
  const add = page.getByRole("dialog", { name: "Add trim" });
  await expect(add).toContainText("go through Move to trim instead");
  await add.getByRole("combobox", { name: "Grade" }).click();
  await page.getByRole("option", { name: grade.grade }).click();
  await add.getByLabel("Width (in)").fill("20");
  await add.getByLabel("Length (in)").fill("30");
  await expect(add.getByTestId("add-trim-sheet")).toHaveText(`${grade.grade} · 20 × 30 in`);
  await add.getByLabel("Sheets", { exact: true }).fill("30");
  await add.getByLabel("PO on the load tag").fill(`PO ${po}`);
  await add.getByLabel("Reason").fill("Opening count");
  await expect(add).toContainText("30 sheets is under the trim cut-off");
  await add.getByRole("button", { name: "Add trim" }).click();
  await expect(add.getByRole("alert")).toContainText("Track it anyway");
  await add.getByLabel("Track it anyway").check();
  await add.getByRole("button", { name: "Add trim" }).click();
  await expect(add).toBeHidden();

  // In stock with its PO, and in the history with where it came from and who added it.
  const rows = page.getByRole("row").filter({ hasText: `PO ${po}` });
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  const added = rows.filter({ hasText: "Added by hand" });
  await expect(added).toContainText(`TRIM ${grade.grade} · 20 × 30 in`);
  await expect(added).toContainText("Opening count");
});

test("splits a finished pallet in two, keeping both in stock", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  const job = await rpc<{ partId: number; partNo: string }>(request, "getWorksOrder", { woNo });
  await rpc(request, "adjustStock", {
    partId: job.partId,
    quantityDelta: 100,
    reasonText: "ZZ e2e pallet to split",
  });

  await page.goto(`/stock/${job.partId}`);
  const split = page.getByRole("button", { name: /^Split pallet \d+$/ }).first();
  await expect(split).toBeVisible({ timeout: 30_000 });
  await split.click();
  const dialog = page.getByRole("dialog", { name: /^Split pallet #\d+$/ });
  await dialog.getByLabel("Boxes coming off").fill("100");
  await dialog.getByRole("button", { name: "Split pallet" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Boxes coming off").fill("40");
  await dialog.getByRole("button", { name: "Split pallet" }).click();
  const done = page.getByRole("dialog", { name: "Pallet split" });
  await expect(done).toContainText("60 stay on pallet");
  await expect(done).toContainText("40 are on new pallet");
  // The footer button, not the corner X (both are named Close).
  await done.getByRole("button", { name: "Close" }).first().click();

  // The split is in the part's history.
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: /Split pallet \d+/ })
      .first(),
  ).toBeVisible({
    timeout: 30_000,
  });
});
