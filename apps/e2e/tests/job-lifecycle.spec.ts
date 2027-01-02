import { businessDaysFromToday } from "./dates.ts";
import { expect, test } from "./fixtures.ts";
import { boardJob, openJob } from "./jobs.ts";
import { closeWith } from "./records.ts";
import { isRefused, openDialog, pickAction, rowWith, says } from "./screen.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("asks why before completing a job with no board issued, and reopens it", async ({
  page,
  rpc,
}) => {
  const { woNo, palletId } = await boardJob(rpc, "ZZ Lifecycle");
  await openJob(page, woNo);
  const heading = page.getByRole("heading", { name: `Job ${woNo}` });

  // The last step goes through Complete job too.
  const complete = await openDialog(page, /^Complete step 10/);
  await expect(complete.getByRole("heading", { name: "Complete job" })).toBeVisible();
  await says(complete, "Its board has not been issued.", "Nothing has been booked on it.");
  await isRefused(complete, "Complete job", "Say why the job is complete.");
  await complete.getByRole("textbox", { name: "Why is it complete?" }).fill("ZZ made on job 1");
  await closeWith(complete, "Complete job");
  await expect(heading).toContainText("Complete");
  await expect(page.getByRole("status").filter({ hasText: "ZZ made on job 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Issue material" })).toHaveCount(0);

  // Reopened, it takes board again.
  const reopen = await openDialog(page, "Reopen job");
  await expect(reopen).toContainText("It was completed because: “ZZ made on job 1”");
  await closeWith(reopen, "Reopen job");
  await expect(heading).toContainText("Open");
  await expect(page.getByRole("status").filter({ hasText: "ZZ made on job 1" })).toHaveCount(0);
  await rpc.issueMaterial({ woNo, palletId, quantity: 100 });
  await openJob(page, woNo);
  await expect(page.getByRole("button", { name: "Book to stock" }).first()).toBeVisible();
});

test("edits a booking, returns board to stock and edits the job", async ({ page, rpc }) => {
  const job = await boardJob(rpc, "ZZ Lifecycle");
  const { woNo, machineCode, operationId, palletId, sheetNo, operatorCode } = job;
  await rpc.issueMaterial({ woNo, palletId, quantity: 120 });
  await rpc.bookProduction({ operationId, goodQty: 60, scrapQty: 2, operatorCode });
  await openJob(page, woNo);

  // The booking said 60; it was 50.
  const edit = await openDialog(page, new RegExp(`^Edit booking of .* on ${machineCode}$`));
  await expect(edit.getByRole("heading", { name: "Edit booking" })).toBeVisible();
  await expect(edit.getByRole("spinbutton", { name: "Good" })).toHaveValue("60");
  await edit.getByRole("spinbutton", { name: "Good" }).fill("50");
  await edit.getByRole("textbox", { name: "Why" }).fill("ZZ miscounted");
  await closeWith(edit, "Save correction");
  const correction = rowWith(page, "ZZ miscounted");
  await expect(correction).toContainText("-10");
  // A correction is edited through its booking: one Edit button still.
  await expect(page.getByRole("button", { name: /^Edit booking of/ })).toHaveCount(1);

  // 20 sheets were not needed: back to stock.
  const back = await openDialog(page, /^Return 120 of .*30 × 60 in to stock$/);
  await expect(back.getByRole("heading", { name: "Return to stock" })).toBeVisible();
  await expect(back.getByRole("spinbutton", { name: "Sheets returned" })).toHaveValue("120");
  await back.getByRole("spinbutton", { name: "Sheets returned" }).fill("20");
  await closeWith(back, "Return to stock");
  const issues = page.getByRole("table").filter({ hasText: sheetNo });
  await expect(issues).toContainText("-20 returned");

  // The customer wants 120, a day later, with a note for the floor.
  await pickAction(page, "More actions", "Edit job");
  const change = page.getByRole("dialog");
  await expect(change.getByRole("heading", { name: "Edit job" })).toBeVisible();
  await expect(change.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("100");
  await change.getByRole("spinbutton", { name: "Quantity" }).fill("120");
  await change.getByLabel("Due").fill(businessDaysFromToday(11));
  await change.getByRole("textbox", { name: "Job notes" }).fill("ZZ run 120 for the customer");
  await closeWith(change, "Save");
  // The step not yet complete now plans for 120.
  const step = page
    .getByRole("table", { name: "Job status" })
    .locator('tr[data-row="step"]')
    .filter({ hasText: machineCode });
  await expect(step.locator('td[data-col="plannedQty"]')).toHaveText("120");
  await page.getByRole("tab", { name: "Notes, 1" }).click();
  await expect(page.getByText("ZZ run 120 for the customer")).toBeVisible();
});
