import { expect, test } from "./fixtures.ts";
import { jobOf, jobToBook, openJob, openOnJob } from "./jobs.ts";
import { boardName } from "./print-helpers.ts";
import { closeWith, stockSheet } from "./records.ts";
import { isRefused, panelNamed, photo, pickAction, says } from "./screen.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

test("checks the booking that finishes a job: last-off, photo, and a reason", async ({
  page,
  rpc,
}) => {
  const { woNo, operationId, operatorCode } = await jobToBook(rpc);
  await rpc.bookProduction({
    operationId,
    goodQty: 1000,
    operatorCode,
    completeOperation: true,
  });

  await openJob(page, woNo);
  const stock = await openOnJob(page, "Book to stock");
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("1000");
  // All that was made, with the run over: the last of the job.
  await expect(stock.getByRole("checkbox", { name: /The last of the job/ })).toBeChecked();
  const checks = stock.getByRole("status", { name: "Checks" });
  await says(checks, "The last-off hasn't been checked", "No photo of the last-off: a new item");

  // Initials and a photo answer the checks; the photo goes to the job's Documents.
  await stock.getByRole("textbox", { name: "Last-off checked by" }).fill("zz");
  await expect(checks).not.toContainText("hasn't been checked");
  await stock.getByLabel("Photo of the last-off").setInputFiles(photo("zz-last-off.png"));
  await expect(stock.getByText("Photo kept in the job's Documents").first()).toBeVisible();
  await expect(checks).toBeHidden();
  await closeWith(stock, "Book to stock");
  const [receipt] = (await jobOf(rpc, woNo)).receipts;
  expect(receipt).toMatchObject({ quantity: 1000 });
});

test("asks why before a short last booking goes to stock", async ({ page, rpc }) => {
  const { woNo, operationId, operatorCode } = await jobToBook(rpc);
  await rpc.bookProduction({
    operationId,
    goodQty: 800,
    operatorCode,
    completeOperation: true,
  });

  await openJob(page, woNo);
  const stock = await openOnJob(page, "Book to stock");
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("800");
  const checks = stock.getByRole("status", { name: "Checks" });
  await expect(checks).toContainText("800 in stock is short of the 1,000 ordered");
  await isRefused(stock, "Book to stock", "Say why this stock is going in.");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ rest to follow on a rerun");
  await closeWith(stock, "Book to stock");
  const [receipt] = (await jobOf(rpc, woNo)).receipts;
  expect(receipt).toMatchObject({ quantity: 800, reason: "ZZ rest to follow on a rerun" });
});

test("reconciles a job: returns unused sheets and corrects the stock count", async ({
  page,
  rpc,
}) => {
  const sheet = await stockSheet(rpc, { quantity: 600 });
  // 1,000 boxes two up: 500 sheets.
  const { woNo, operationId, operatorCode } = await jobToBook(rpc, {
    stockBoardPartId: sheet.partId,
    numberOutDeckle: 2,
  });
  await rpc.issueMaterial({ woNo, partId: sheet.partId, quantity: 520 });
  await rpc.bookProduction({
    operationId,
    goodQty: 960,
    scrapQty: 10,
    operatorCode,
    completeOperation: true,
  });
  await rpc.bookToStock({ woNo, quantity: 960 });

  await openJob(page, woNo);
  await pickAction(page, "More actions", "Reconcile job");
  const dialog = page.getByRole("dialog", { name: "Reconcile job" });
  await expect(dialog.getByTestId("board-run")).toHaveText(boardName(sheet.partNo));
  await expect(dialog.getByRole("textbox", { name: "Sheets used" })).toHaveValue("520");
  await expect(dialog.getByRole("textbox", { name: "Good boxes" })).toHaveValue("960");

  // The floor really ran 500 sheets and counted 950 good and 20 scrap: 30 unaccounted, 3%.
  await dialog.getByRole("textbox", { name: "Sheets used" }).fill("500");
  await dialog.getByRole("textbox", { name: "Good boxes" }).fill("950");
  await dialog.getByRole("textbox", { name: "Scrap" }).fill("20");
  await expect(dialog.getByTestId("unaccounted")).toHaveText("30 (3%)");
  const moves = dialog.getByTestId("reconcile-moves");
  await expect(moves).toContainText(`Returns 20 unused sheets of ${boardName(sheet.partNo)}`);
  await expect(moves).toContainText("Corrects the stock from the job from 960 to 950");
  await dialog.getByRole("textbox", { name: "Last-off checked by" }).fill("ZZ");
  // A new item's last-off has no photo: that still needs a reason.
  await isRefused(dialog, "Save reconciliation", "Say why");
  await dialog.getByRole("textbox", { name: "Reason" }).fill("ZZ recount at the end of the shift");
  await closeWith(dialog, "Save reconciliation");

  const panel = panelNamed(page, "Reconciliations");
  await says(panel, "960 → 950", "ZZ recount at the end of the shift");
  const after = await jobOf(rpc, woNo);
  expect(after.boardIssuedQty).toBe(500);
  expect(after.receipts.reduce((sum, r) => sum + r.quantity, 0)).toBe(950);
});
