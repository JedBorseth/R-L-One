import { expect, test } from "./fixtures.ts";
import { openOnJob } from "./jobs.ts";
import { boardName } from "./print-helpers.ts";
import { orderedItem, stockSheet } from "./records.ts";
import { choose, press, says } from "./screen.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Board issued costs the job (PCKt011; go-live questionnaire P7): a substitute board issued at
 * its own pallet cost changes what the job's finished stock goes in at, and the job page shows
 * the board planned against the board issued.
 */

test("costs a job's stock with the substitute board issued to it", async ({ page, rpc }) => {
  // The item's own sheet at 1.25 a sheet, and a dearer sheet to stand in for it.
  const own = await stockSheet(rpc, { quantity: 200 });
  const other = await stockSheet(rpc, { quantity: 200, sheetCost: 2.05 });
  // One up, so a box takes a sheet; costed at 0.90 each.
  const { woNo } = await orderedItem(rpc, "ZZ Costing", {
    quantity: 100,
    stockBoardPartId: own.partId,
    breaks: [{ quantity: 100, totalCostPer1000: 900, priceEach: 1.5 }],
  });
  await rpc.issueMaterial({ woNo, palletId: own.palletId, quantity: 50 });

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  const costing = page.getByTestId("job-board-costing");
  await expect(costing.getByTestId("board-planned")).toContainText("100 sheets at $1.25 = $125.00");
  await expect(costing.getByTestId("board-planned")).toContainText("the sheet's register cost");
  await says(costing.getByTestId("board-stock-cost"), "$0.90 each", "the cost price");

  // The rest of the board is a substitute, issued at its own pallet cost.
  const issue = await openOnJob(page, "Issue material");
  // Swapping the first line's board for another makes it a substitute, shown on the line.
  await choose(issue, "Board 1", boardName(other.partNo));
  await expect(issue.getByText("Substitute", { exact: true })).toBeVisible();
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("50");
  await issue.getByRole("textbox", { name: "Notes" }).fill("ZZ item board ran out");
  await press(issue, "Issue", { exact: true });
  await expect(issue).toBeHidden();

  // 50 at 1.25 and 50 at 2.05: 1.65 a sheet, 0.40 a box over plan.
  await expect(costing.getByTestId("board-issued")).toContainText("100 sheets at $1.65 = $165.00");
  await expect(costing.getByTestId("board-stock-cost")).toContainText("$1.30 each");
  await says(costing.getByTestId("board-stock-cost"), "cost price $0.90, board +$0.40 each");
});
