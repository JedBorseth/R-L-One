import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, fillIn, openDialog, openPage, press, rowWith, says } from "./screen.ts";

// The job and stock screens load several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 150_000 });

/**
 * Board by the sheet, by PO, and trim at $0 (Trello cards 98 and 100; docs/departures.md,
 * "Board is tracked by the sheet, by PO" and "Trim is reused at $0"): a size on two POs is one
 * total, issuing picks the PO, a PO traces to the jobs that used it, a job's leftovers move to
 * trim at $0, trim that was never in RL One is added by hand, rack trim is marked with its PO,
 * and a finished pallet splits in two.
 */

/**
 * A ZZ 30" × 60" stock sheet with 300 sheets received on a board PO and 100 more of PO
 * unknown (an adjustment).
 */
async function boardOnTwoPos(rpc: Rpc) {
  const supplierCode = testCode("M", 10);
  await rpc.createSupplier({ code: supplierCode, name: `ZZ Mill ${supplierCode}` });
  const grade = await rpc.createMaterial({
    grade: `ZZ ${testCode()} B`,
    description: "ZZ e2e trim board",
  });
  await rpc.upsertSupplierMaterial({
    materialId: grade.id,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const part = await rpc.createPart({
    kind: "board",
    materialId: grade.id,
    deckle16ths: 480,
    chop16ths: 960,
    isStockBoard: true,
  });
  const po = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode,
    lines: [{ partId: part.id, quantity: 300 }],
  });
  await rpc.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.lines[0]!.id, quantity: 300 }] });
  await rpc.adjustStock({
    confirmSharedStock: true,
    partId: part.id,
    quantityDelta: 100,
    reasonText: "ZZ e2e board, PO unknown",
  });
  return { part, grade, poNo: po.poNo };
}

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden();
}

test("issues board by PO, traces the PO to the job, and moves leftovers to trim at $0", async ({
  page,
  rpc,
}) => {
  const { part, grade, poNo } = await boardOnTwoPos(rpc);
  // 1,000 boxes two up: 500 sheets.
  const { woNo, orderNo } = await newJob(rpc, { stockBoardPartId: part.id, numberOutDeckle: 2 });

  // The part page shows one total with the sheets per PO underneath.
  await page.goto(`/stock/${part.id}`);
  // The lots table (the stock history table below also names the PO).
  const lots = page
    .getByRole("table")
    .filter({ hasText: `PO ${poNo}` })
    .filter({ hasText: "Cost / sheet" });
  await expect(lots).toContainText("PO unknown");

  // Issue 100 from PO unknown, then the rest oldest PO first.
  await openJob(page, woNo);
  await page.getByRole("button", { name: "Issue material" }).first().click();
  let issue = page.getByRole("dialog", { name: "Issue material" });
  await press(issue, "None", { exact: true });
  await choose(issue, "PO for line 1", /^PO unknown/);
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("100");
  await press(issue, "Issue", { exact: true });
  await expect(issue).toBeHidden();

  await page.getByRole("button", { name: "Issue material" }).first().click();
  issue = page.getByRole("dialog", { name: "Issue material" });
  await press(issue, "None", { exact: true });
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("250");
  await press(issue, "Issue", { exact: true });
  await expect(issue).toBeHidden();

  const issued = page.getByRole("table").filter({ hasText: part.partNo }).first();
  await says(issued, `PO ${poNo}`, "PO unknown");
  const panel = page.locator('[data-slot="panel"]').filter({ hasText: "Board POs and trim" });
  await expect(panel).toContainText(`PO ${poNo}`);

  // Move 60 leftover sheets to trim: the job keeps the board, the trim is $0.
  const move = await openDialog(panel, "Move leftovers to trim", "Move to trim");
  // It starts from the sheet the job ran on.
  await expect(move.getByRole("combobox", { name: "Grade" })).toContainText(grade.grade);
  await expect(move.getByLabel("Width (in)")).toHaveValue("30");
  await expect(move.getByLabel("Length (in)")).toHaveValue("60");
  await fillIn(move, { "Width (in)": "20", "Length (in)": "30", "Trimmed sheets": "60" });
  await move.getByLabel("Original PO").click();
  await page.getByRole("option", { name: `PO ${poNo}` }).click();
  await closeWith(move, "Move to trim");
  await expect(panel).toContainText(/60 × TRIM/);

  // Rack trim, with its PO: nothing is counted.
  const rack = await openDialog(panel, "Used rack trim", "Used rack trim");
  await rack.getByLabel("PO on the load tag").fill(`PO ${poNo}`);
  await closeWith(rack, "Mark used rack trim");
  await expect(panel).toContainText("Used rack trim (not counted)");

  // The trim is on the Trim screen at $0, with its PO.
  await openPage(page, "/stock/trim", "Trim");
  const trimRow = rowWith(page, `PO ${poNo}`).first();
  await expect(trimRow).toContainText("60");
  await expect(rowWith(page, String(woNo)).first()).toBeVisible();

  // Trace the PO from the load tag: the job, its order, as sheets and rack trim, and the trim.
  await page.goto(`/stock/board-trace?po=${poNo}`);
  const jobs = rowWith(page, String(woNo));
  await expect(jobs.first()).toBeVisible();
  await expect(jobs.filter({ hasText: String(orderNo) }).first()).toBeVisible();
  await expect(jobs.filter({ hasText: "Rack trim" })).toHaveCount(1);
  await expect(page.getByText("Moved or added to trim")).toBeVisible();
});

test("adds trim by hand with its PO, and names board by grade and inches to move to trim", async ({
  page,
  rpc,
}) => {
  const { part, grade } = await boardOnTwoPos(rpc);
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openPage(page, "/stock/trim", "Trim");

  // Move to trim: the board is found by its size in inches, and its part number is not shown.
  const move = page.getByRole("dialog", { name: "Move to trim" });
  await expect(async () => {
    await press(page, "Move stock board to trim", { timeout: 1000 });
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
  await closeWith(move, "Cancel");

  // Add trim: under the cut-off it warns, and goes in only once told to track it anyway.
  const po = testCode("P", 10);
  const add = await openDialog(page, "Add trim", "Add trim");
  await expect(add).toContainText("go through Move to trim instead");
  await choose(add, "Grade", grade.grade);
  await fillIn(add, { "Width (in)": "20", "Length (in)": "30" });
  await expect(add.getByTestId("add-trim-sheet")).toHaveText(`${grade.grade} · 20 × 30 in`);
  await add.getByLabel("Sheets", { exact: true }).fill("30");
  await fillIn(add, { "PO on the load tag": `PO ${po}`, Reason: "Opening count" });
  await expect(add).toContainText("30 sheets is under the trim cut-off");
  await press(add, "Add trim");
  await expect(add.getByRole("alert")).toContainText("Track it anyway");
  await add.getByLabel("Track it anyway").check();
  await closeWith(add, "Add trim");

  // In stock with its PO, and in the history with where it came from and who added it.
  const rows = rowWith(page, `PO ${po}`);
  await expect(rows).toHaveCount(2);
  const added = rows.filter({ hasText: "Added by hand" });
  await says(added, `TRIM ${grade.grade} · 20 × 30 in`, "Opening count");
});

test("splits a finished pallet in two, keeping both in stock", async ({ page, rpc }) => {
  const { woNo } = await newJob(rpc);
  const job = await rpc.getWorksOrder({ woNo });
  await rpc.adjustStock({
    partId: job.partId,
    quantityDelta: 100,
    reasonText: "ZZ e2e pallet to split",
  });

  await page.goto(`/stock/${job.partId}`);
  const split = page.getByRole("button", { name: /^Split pallet \d+$/ }).first();
  await expect(split).toBeVisible();
  await split.click();
  const dialog = page.getByRole("dialog", { name: /^Split pallet #\d+$/ });
  await dialog.getByLabel("Boxes coming off").fill("100");
  await press(dialog, "Split pallet");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Boxes coming off").fill("40");
  const done = await openDialog(dialog, "Split pallet", "Pallet split");
  await says(done, "60 stay on pallet", "40 are on new pallet");
  // The footer button, not the corner X (both are named Close).
  await done.getByRole("button", { name: "Close" }).first().click();

  // The split is in the part's history.
  await expect(rowWith(page, /Split pallet \d+/).first()).toBeVisible();
});
