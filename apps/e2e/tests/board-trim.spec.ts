import type { Page } from "@playwright/test";
import { receivePo, stockAt, stockBoard } from "./buying-records.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { closeWith, millGrade } from "./records.ts";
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

/** A stock sheet of 30 x 60 in: 300 received on a board PO, and 100 more of PO unknown. */
async function boardOnTwoPos(rpc: Rpc) {
  const { mill, grade, materialId } = await millGrade(rpc);
  const { partId, partNo } = await stockBoard(rpc, materialId, {
    deckle16ths: 480,
    chop16ths: 960,
  });
  const po = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode: mill,
    lines: [{ partId, quantity: 300 }],
  });
  await receivePo(rpc, po, [300]);
  await stockAt(rpc, partId, 100);
  return { partId, partNo, grade, poNo: po.poNo };
}

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden();
}

/** Issues sheets of a job's board: from the PO chosen, or oldest first. */
async function issueBoard(page: Page, sheets: string, from?: RegExp) {
  await page.getByRole("button", { name: "Issue material" }).first().click();
  const issue = page.getByRole("dialog", { name: "Issue material" });
  await press(issue, "None", { exact: true });
  if (from) await choose(issue, "PO for line 1", from);
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill(sheets);
  await press(issue, "Issue", { exact: true });
  await expect(issue).toBeHidden();
}

test("issues board by PO, traces the PO to the job, and moves leftovers to trim at $0", async ({
  page,
  rpc,
}) => {
  const { partId, partNo, grade, poNo } = await boardOnTwoPos(rpc);
  // 1,000 boxes two up: 500 sheets.
  const { woNo, orderNo } = await newJob(rpc, { stockBoardPartId: partId, numberOutDeckle: 2 });

  // The part page shows one total with the sheets per PO underneath.
  await page.goto(`/stock/${partId}`);
  // The lots table (the stock history table below also names the PO).
  const lots = page
    .getByRole("table")
    .filter({ hasText: `PO ${poNo}` })
    .filter({ hasText: "Cost / sheet" });
  await expect(lots).toContainText("PO unknown");

  // Issue 100 from PO unknown, then the rest oldest PO first.
  await openJob(page, woNo);
  await issueBoard(page, "100", /^PO unknown/);
  await issueBoard(page, "250");

  const issued = page.getByRole("table").filter({ hasText: partNo }).first();
  await says(issued, `PO ${poNo}`, "PO unknown");
  const panel = page.locator('[data-slot="panel"]').filter({ hasText: "Board POs and trim" });
  await expect(panel).toContainText(`PO ${poNo}`);

  // Move 60 leftover sheets to trim: the job keeps the board, the trim is $0.
  const move = await openDialog(panel, "Move leftovers to trim", "Move to trim");
  // It starts from the sheet the job ran on.
  await expect(move.getByRole("combobox", { name: "Grade" })).toContainText(grade);
  await expect(move.getByLabel("Width (in)")).toHaveValue("30");
  await expect(move.getByLabel("Length (in)")).toHaveValue("60");
  await fillIn(move, { "Width (in)": "20", "Length (in)": "30", "Trimmed sheets": "60" });
  await choose(move, "Original PO", `PO ${poNo}`);
  await closeWith(move, "Move to trim");
  await expect(panel).toContainText(/60 × TRIM/);

  // Rack trim, with its PO: nothing is counted.
  const rack = await openDialog(panel, "Used rack trim", "Used rack trim");
  await rack.getByLabel("PO on the load tag").fill(`PO ${poNo}`);
  await closeWith(rack, "Mark used rack trim");
  await expect(panel).toContainText("Used rack trim (not counted)");

  // The trim is on the Trim screen at $0, with its PO.
  await openPage(page, "/stock/trim", "Trim");
  await expect(rowWith(page, `PO ${poNo}`).first()).toContainText("60");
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
  const { partNo, grade } = await boardOnTwoPos(rpc);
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
  await search.fill(`${grade} 60 x 30`);
  await expect(page.getByText("No free stock board matches.")).toBeVisible();
  await search.fill(`${grade} 30 x 60`);
  const option = page.getByRole("option", { name: `${grade} · 30 × 60 in` });
  await expect(option).toContainText("400 free");
  await expect(option).not.toContainText(partNo);
  await option.click();
  await expect(move.getByRole("combobox", { name: "Stock board" })).toHaveText(
    `${grade} · 30 × 60 in`,
  );
  await closeWith(move, "Cancel");

  // Add trim: under the cut-off it warns, and goes in only once told to track it anyway.
  const po = testCode("P", 10);
  const add = await openDialog(page, "Add trim", "Add trim");
  await expect(add).toContainText("go through Move to trim instead");
  await choose(add, "Grade", grade);
  await fillIn(add, { "Width (in)": "20", "Length (in)": "30" });
  await expect(add.getByTestId("add-trim-sheet")).toHaveText(`${grade} · 20 × 30 in`);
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
  await says(
    rows.filter({ hasText: "Added by hand" }),
    `TRIM ${grade} · 20 × 30 in`,
    "Opening count",
  );
});

test("splits a finished pallet in two, keeping both in stock", async ({ page, rpc }) => {
  const { woNo } = await newJob(rpc);
  const { partId } = await rpc.getWorksOrder({ woNo });
  await stockAt(rpc, partId, 100);

  await page.goto(`/stock/${partId}`);
  const split = page.getByRole("button", { name: /^Split pallet \d+$/ }).first();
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
