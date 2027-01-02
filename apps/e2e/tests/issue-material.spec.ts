import type { Locator, Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { openJob, openOnJob } from "./jobs.ts";
import { holdCalls } from "./lost-answer.ts";
import { sheetOf } from "./office-helpers.ts";
import { boardName, newJob, testCode } from "./print-helpers.ts";
import { addStock, closeWith, stockSheet } from "./records.ts";
import { choose, press, says, shows } from "./screen.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Issuing material by board, not by pallet (the owner, 2026-12-16): a board's stock is one,
 * whichever pallets it sits on; boards show as their size in inches; one issue can take
 * several boards; and a board other than the job's is a substitute the job is costed with.
 * Stock board goes out with 5% more than the job needs unless another percent, up to 10, is
 * chosen (Mike, 2026-12-17; docs/departures.md, "Stock board is issued with an
 * overage"). Each board says how many out of a sheet and the % of the sheet used.
 */

/** A job for 1,000 boxes two up on a stock sheet of its own: 500 sheets. `quantity` are in stock. */
async function twoUpJob(rpc: Rpc, quantity: number) {
  const own = await stockSheet(rpc, { quantity });
  const { woNo } = await newJob(rpc, { stockBoardPartId: own.partId, numberOutDeckle: 2 });
  return { own, woNo };
}

/** Opens a job's Issue material. */
async function openIssue(page: Page, woNo: number) {
  await openJob(page, woNo);
  return openOnJob(page, "Issue material");
}

const sheetsOf = (issue: Locator, line: number) =>
  issue.getByRole("spinbutton", { name: `Sheets ${line}` });

test("issues two boards at once from their stock, one as a substitute", async ({ page, rpc }) => {
  // The job's board on two pallets, and another board to stand in for it.
  const { own, woNo } = await twoUpJob(rpc, 300);
  await addStock(rpc, own.partId, 100);
  const other = await stockSheet(rpc, { quantity: 200 });
  const issue = await openIssue(page, woNo);

  // The job's board is the first line, in inches, with all its stock.
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("30 × 60 in");
  await shows(issue, "400 available");
  await expect(sheetsOf(issue, 1)).toHaveValue("400");
  await expect(issue.getByRole("button", { name: /30 × 60 in/, pressed: true })).toBeVisible();
  await expect(issue.getByText("Substitute", { exact: true })).toHaveCount(0);

  // Exactly what the job needs: no stock board overage this time.
  await shows(issue, /500\s*needed \+ 5% =\s*525\s*sheets/);
  await press(issue, "None", { exact: true });
  await shows(issue, /500\s*sheets needed\s*·\s*0\s*issued/);

  // More than one pallet holds: 350 comes off both.
  await sheetsOf(issue, 1).fill("350");

  // A second board: not the job's, so a substitute, said on its line.
  await press(issue, "Add board");
  await expect(sheetsOf(issue, 2)).toHaveValue("150");
  await choose(issue, "Board 2", boardName(other.partNo));
  await expect(issue.getByText("Substitute", { exact: true })).toBeVisible();
  await shows(issue, "the job is costed with this board");

  await closeWith(issue, /^Issue$/);
  await shows(page, /500\s*sheets needed\s*·\s*500\s*issued\s*·\s*all issued/);
  const issues = page.getByRole("table").filter({ hasText: own.partNo });
  await says(issues, "30 × 60 in", "Substitute");
});

test("issues stock board with 5% more by default, added once over part issues", async ({
  page,
  rpc,
}) => {
  const { woNo } = await twoUpJob(rpc, 1000);
  // Stock board goes out with 5% more, 525.
  let issue = await openIssue(page, woNo);
  await shows(issue, /500\s*needed \+ 5% =\s*525\s*sheets/);
  await expect(issue.getByRole("button", { name: "5%", exact: true, pressed: true })).toBeVisible();
  await expect(issue.getByRole("textbox", { name: "Extra percent" })).toHaveValue("5");
  await expect(issue.getByText("25 extra sheets", { exact: false })).toBeVisible();
  await expect(sheetsOf(issue, 1)).toHaveValue("525");
  // Part of it now: the overage is not added again on the rest.
  await sheetsOf(issue, 1).fill("300");
  await closeWith(issue, /^Issue$/);
  await shows(page, /525\s*sheets\s*·\s*300\s*issued\s*·\s*225\s*to issue/);

  issue = await openOnJob(page, "Issue material");
  await expect(sheetsOf(issue, 1)).toHaveValue("225");
  await closeWith(issue, /^Issue$/);
  // Issued up to the overage: all issued, not over.
  await shows(page, /525\s*sheets\s*·\s*525\s*issued\s*·\s*all issued/);
  await expect(page.getByText(/\d+\s*over$/)).toHaveCount(0);
});

test("issues what stock there is when it is short of the overage, and says so", async ({
  page,
  rpc,
}) => {
  const { woNo } = await twoUpJob(rpc, 510);
  const issue = await openIssue(page, woNo);
  // 525 wanted, 510 there: the line takes all of it and says how many short.
  await expect(sheetsOf(issue, 1)).toHaveValue("510");
  await shows(issue, /15\s*short of the\s*525\s*to issue with the overage/);
  // Without the overage, 500 is enough.
  await press(issue, "None", { exact: true });
  await expect(sheetsOf(issue, 1)).toHaveValue("500");
  await expect(issue.getByText(/short of the/)).toHaveCount(0);
  await closeWith(issue, /^Issue$/);
  await shows(page, /500\s*sheets needed\s*·\s*500\s*issued\s*·\s*all issued/);
});

test("replaces the sheets when typed as the stock arrives, and does not add to them", async ({
  page,
  rpc,
}) => {
  const { woNo } = await twoUpJob(rpc, 300);
  const stock = await holdCalls(page, "listPallets");

  await page.goto(`/production/${woNo}`);
  const issue = await openOnJob(page, "Issue material");
  const sheets = sheetsOf(issue, 1);
  // All 525 to issue until the stock is known, then the 300 there are.
  await expect(sheets).toHaveValue("525");
  await sheets.selectText();
  stock.release();
  await expect(sheets).toHaveValue("300");
  await page.keyboard.type("200");
  await expect(sheets).toHaveValue("200");
});

test("issues up to 10% more, and the job remembers the percent chosen", async ({ page, rpc }) => {
  const { woNo } = await twoUpJob(rpc, 1000);
  const issue = await openIssue(page, woNo);
  const sheets = sheetsOf(issue, 1);
  const percent = issue.getByRole("textbox", { name: "Extra percent" });
  await expect(sheets).toHaveValue("525");
  await press(issue, "10%", { exact: true });
  await expect(sheets).toHaveValue("550");

  // More than 10% is refused as it is typed, and nothing is issued.
  await percent.fill("12");
  await shows(issue, "Enter a percent from 0 to 10.");
  await press(issue, "Issue", { exact: true });
  await expect(issue).toBeVisible();

  await percent.fill("7.5");
  await expect(sheets).toHaveValue("538");
  // The sheets typed stay as typed, whatever the percent.
  await sheets.fill("300");
  await percent.fill("8");
  await expect(sheets).toHaveValue("300");
  await closeWith(issue, /^Issue$/);
  await shows(page, /500\s*needed \+ 8% =\s*540\s*sheets\s*·\s*300\s*issued\s*·\s*240\s*to issue/);

  await openOnJob(page, "Issue material");
  await expect(percent).toHaveValue("8");
  await expect(sheets).toHaveValue("240");
});

test("shows how many out of each board and the % of the sheet used", async ({ page, rpc }) => {
  // A 23.5 x 63.875 inch blank: one out of a 24 x 64 inch sheet, two out of a 48 x 64 inch one.
  const sheetsIn = async (deckle16ths: number, chop16ths: number) => {
    const grade = await rpc.createMaterial({ grade: `${testCode()}B`, description: "ZZ board" });
    const sheet = await sheetOf(rpc, grade.id, { deckle16ths, chop16ths });
    await addStock(rpc, sheet.id, 2000);
    return sheet;
  };
  const own = await sheetsIn(384, 1024);
  const two = await sheetsIn(768, 1024);
  const small = await sheetsIn(320, 640);
  const { woNo } = await newJob(rpc, { stockBoardPartId: own.id });
  const issue = await openIssue(page, woNo);
  const sheets = sheetsOf(issue, 1);
  const use = issue.getByTestId("board-use-1");

  // The job's own board, on its line and its quick pick.
  await expect(use).toContainText("1 out · 97.7% of sheet used · 1,050 sheets for the whole job");
  await expect(issue.getByRole("button", { name: /24 × 64 in/, pressed: true })).toContainText(
    "1 out · 97.7% used",
  );
  await expect(sheets).toHaveValue("1050");

  // Two out: half the sheets, filled in for that board, and what the job will still count.
  await issue.getByRole("combobox", { name: "Board 1" }).click();
  await expect(page.getByRole("option", { name: boardName(two.partNo) })).toContainText(
    "2 out · 97.7% of sheet used",
  );
  await expect(page.getByRole("option", { name: boardName(small.partNo) })).toContainText(
    "Blank doesn't fit this sheet",
  );
  await page.getByRole("option", { name: boardName(two.partNo) }).click();
  await expect(use).toContainText("2 out · 97.7% of sheet used · 525 sheets for the whole job");
  await expect(sheets).toHaveValue("525");
  await shows(issue, /The job counts 1,050 of its own sheets/);

  // A sheet the blank does not fit gets no number out and no suggested sheets.
  await choose(issue, "Board 1", boardName(small.partNo));
  await expect(use).toHaveText("Blank doesn't fit this sheet");
  await expect(sheets).toHaveValue("");
});
