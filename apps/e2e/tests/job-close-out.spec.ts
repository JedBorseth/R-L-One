import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Close-out checks: the booking that finishes a job is checked against its board, the order,
 * the item's packing and a last-off check (with a photo for a new item), and Reconcile job puts
 * planned against actual and makes the moves in one step.
 */
test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

interface Job {
  readonly operations: ReadonlyArray<{ readonly id: number }>;
  readonly boardIssuedQty: number;
  readonly receipts: ReadonlyArray<{ readonly quantity: number; readonly reason: string }>;
}

const getJob = (request: APIRequestContext, woNo: number) =>
  rpc<Job>(request, "getWorksOrder", { woNo });

async function operator(request: APIRequestContext, code: string) {
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });
  return operatorCode;
}

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
}

test("checks the booking that finishes a job: last-off, photo, and a reason", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  const operatorCode = await operator(request, code);
  await rpc(request, "markJobSheetPrinted", { woNo });
  const job = await getJob(request, woNo);
  await rpc(request, "bookProduction", {
    operationId: job.operations[0]!.id,
    goodQty: 1000,
    operatorCode,
    completeOperation: true,
  });

  await openJob(page, woNo);
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("1000");
  // All that was made, with the run over: the last of the job.
  await expect(stock.getByRole("checkbox", { name: /The last of the job/ })).toBeChecked();
  const checks = stock.getByRole("status", { name: "Checks" });
  await expect(checks).toContainText("The last-off hasn't been checked");
  await expect(checks).toContainText("No photo of the last-off: a new item");

  // Initials and a photo answer the checks; the photo goes to the job's Documents.
  await stock.getByRole("textbox", { name: "Last-off checked by" }).fill("zz");
  await expect(checks).not.toContainText("hasn't been checked");
  await stock.getByLabel("Photo of the last-off").setInputFiles({
    name: "zz-last-off.png",
    mimeType: "image/png",
    buffer: PIXEL_PNG,
  });
  await expect(stock.getByText("Photo kept in the job's Documents").first()).toBeVisible();
  await expect(checks).toBeHidden();
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock).toBeHidden();
  const [receipt] = (await getJob(request, woNo)).receipts;
  expect(receipt).toMatchObject({ quantity: 1000 });
});

test("asks why before a short last booking goes to stock", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  const operatorCode = await operator(request, code);
  await rpc(request, "markJobSheetPrinted", { woNo });
  const job = await getJob(request, woNo);
  await rpc(request, "bookProduction", {
    operationId: job.operations[0]!.id,
    goodQty: 800,
    operatorCode,
    completeOperation: true,
  });

  await openJob(page, woNo);
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("800");
  const checks = stock.getByRole("status", { name: "Checks" });
  await expect(checks).toContainText("800 in stock is short of the 1,000 ordered");
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock.getByRole("alert")).toContainText("Say why this stock is going in.");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ rest to follow on a rerun");
  await stock.getByRole("button", { name: "Book to stock" }).click();
  await expect(stock).toBeHidden();
  const [receipt] = (await getJob(request, woNo)).receipts;
  expect(receipt).toMatchObject({ quantity: 800, reason: "ZZ rest to follow on a rerun" });
});

test("reconciles a job: returns unused sheets and corrects the stock count", async ({
  page,
  request,
}) => {
  const code = testCode();
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${code}R`,
    description: "ZZ e2e reconcile board",
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  await rpc(request, "adjustStock", {
    partId: sheet.id,
    quantityDelta: 600,
    reasonText: "ZZ e2e board",
    confirmSharedStock: true,
  });
  // 1,000 boxes two up: 500 sheets.
  const { woNo } = await newJob(request, { stockBoardPartId: sheet.id, numberOutDeckle: 2 });
  const operatorCode = await operator(request, code);
  await rpc(request, "markJobSheetPrinted", { woNo });
  const job = await getJob(request, woNo);
  await rpc(request, "issueMaterial", { woNo, partId: sheet.id, quantity: 520 });
  await rpc(request, "bookProduction", {
    operationId: job.operations[0]!.id,
    goodQty: 960,
    scrapQty: 10,
    operatorCode,
    completeOperation: true,
  });
  await rpc(request, "bookToStock", { woNo, quantity: 960 });

  await openJob(page, woNo);
  await page.getByRole("button", { name: "Reconcile job" }).click();
  const dialog = page.getByRole("dialog", { name: "Reconcile job" });
  await expect(dialog.getByTestId("board-run")).toHaveText(sheet.partNo);
  await expect(dialog.getByRole("textbox", { name: "Sheets used" })).toHaveValue("520");
  await expect(dialog.getByRole("textbox", { name: "Good boxes" })).toHaveValue("960");

  // The floor really ran 500 sheets and counted 950 good and 20 scrap: 30 unaccounted, 3%.
  await dialog.getByRole("textbox", { name: "Sheets used" }).fill("500");
  await dialog.getByRole("textbox", { name: "Good boxes" }).fill("950");
  await dialog.getByRole("textbox", { name: "Scrap" }).fill("20");
  await expect(dialog.getByTestId("unaccounted")).toHaveText("30 (3%)");
  const moves = dialog.getByTestId("reconcile-moves");
  await expect(moves).toContainText(`Returns 20 unused sheets of ${sheet.partNo}`);
  await expect(moves).toContainText("Corrects the stock from the job from 960 to 950");
  await dialog.getByRole("textbox", { name: "Last-off checked by" }).fill("ZZ");
  // A new item's last-off has no photo: that still needs a reason.
  await dialog.getByRole("button", { name: "Save reconciliation" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Say why");
  await dialog.getByRole("textbox", { name: "Reason" }).fill("ZZ recount at the end of the shift");
  await dialog.getByRole("button", { name: "Save reconciliation" }).click();
  await expect(dialog).toBeHidden();

  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Reconciliations" }) });
  await expect(panel).toContainText("960 → 950");
  await expect(panel).toContainText("ZZ recount at the end of the shift");
  const after = await getJob(request, woNo);
  expect(after.boardIssuedQty).toBe(500);
  expect(after.receipts.reduce((sum, r) => sum + r.quantity, 0)).toBe(950);
});
