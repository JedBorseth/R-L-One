import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Putting production mistakes right on the job page (docs/quote-to-invoice-gaps.md 4.2,
 * 4.4 to 4.7): completing asks why when the board was never issued, a complete job reopens,
 * and a booking, a board issue and the job itself can be corrected.
 */

/** A made-up code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/**
 * An order for 100 of a ZZ spec cut from a stock sheet, its job routed over one made-up
 * machine, a pallet of that sheet in stock, and an operator to book with.
 */
async function boardJob(request: APIRequestContext) {
  const code = testCode();
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${code}B`,
    description: "ZZ e2e lifecycle board",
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
  await rpc(request, "createCustomer", { code, name: `ZZ Lifecycle ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ lifecycle carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    stockBoardPartId: sheet.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { id: number; worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 100, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", { code: machineCode, description: "ZZ test press" });
  const operation = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
  });
  const operator = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operator,
    description: `ZZ Operator ${code}`,
  });
  return {
    woNo,
    machineCode,
    operationId: operation.id,
    palletId: pallet.id,
    sheetNo: sheet.partNo,
    operator,
  };
}

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  // The skeleton has the heading too; a cold dev server can take a while to load the job.
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
}

test("asks why before completing a job with no board issued, and reopens it", async ({
  page,
  request,
}) => {
  const { woNo, palletId } = await boardJob(request);
  await openJob(page, woNo);
  const heading = page.getByRole("heading", { name: `Job ${woNo}` });

  // The last step goes through Complete job too.
  await page.getByRole("button", { name: /^Complete step 10/ }).click();
  const complete = page.getByRole("dialog");
  await expect(complete.getByRole("heading", { name: "Complete job" })).toBeVisible();
  await expect(complete).toContainText("Its board has not been issued.");
  await expect(complete).toContainText("Nothing has been booked on it.");
  await complete.getByRole("button", { name: "Complete job" }).click();
  await expect(complete.getByRole("alert")).toContainText("Say why the job is complete.");
  await complete.getByRole("textbox", { name: "Why is it complete?" }).fill("ZZ made on job 1");
  await complete.getByRole("button", { name: "Complete job" }).click();
  await expect(complete).toBeHidden();
  await expect(heading).toContainText("Complete");
  await expect(page.getByRole("status").filter({ hasText: "ZZ made on job 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Issue material" })).toHaveCount(0);

  // Reopened, it takes board again.
  await page.getByRole("button", { name: "Reopen job" }).click();
  const reopen = page.getByRole("dialog");
  await expect(reopen).toContainText("It was completed because: “ZZ made on job 1”");
  await reopen.getByRole("button", { name: "Reopen job" }).click();
  await expect(reopen).toBeHidden();
  await expect(heading).toContainText("Open");
  await expect(page.getByRole("status").filter({ hasText: "ZZ made on job 1" })).toHaveCount(0);
  await rpc(request, "issueMaterial", { woNo, palletId, quantity: 100 });
  await openJob(page, woNo);
  await expect(page.getByRole("button", { name: "Book to stock" }).first()).toBeVisible();
});

test("edits a booking, returns board to stock and edits the job", async ({ page, request }) => {
  const { woNo, machineCode, operationId, palletId, sheetNo, operator } = await boardJob(request);
  await rpc(request, "issueMaterial", { woNo, palletId, quantity: 120 });
  await rpc(request, "bookProduction", {
    operationId,
    goodQty: 60,
    scrapQty: 2,
    operatorCode: operator,
  });
  await openJob(page, woNo);

  // The booking said 60; it was 50.
  await page
    .getByRole("button", { name: new RegExp(`^Edit booking of .* on ${machineCode}$`) })
    .click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByRole("heading", { name: "Edit booking" })).toBeVisible();
  await expect(edit.getByRole("spinbutton", { name: "Good" })).toHaveValue("60");
  await edit.getByRole("spinbutton", { name: "Good" }).fill("50");
  await edit.getByRole("textbox", { name: "Why" }).fill("ZZ miscounted");
  await edit.getByRole("button", { name: "Save correction" }).click();
  await expect(edit).toBeHidden();
  const correction = page.getByRole("row").filter({ hasText: "ZZ miscounted" });
  await expect(correction).toContainText("-10");
  // A correction is edited through its booking: one Edit button still.
  await expect(page.getByRole("button", { name: /^Edit booking of/ })).toHaveCount(1);

  // 20 sheets were not needed: back to stock.
  await page.getByRole("button", { name: /^Return 120 of .*30 × 60 in to stock$/ }).click();
  const back = page.getByRole("dialog");
  await expect(back.getByRole("heading", { name: "Return to stock" })).toBeVisible();
  await expect(back.getByRole("spinbutton", { name: "Sheets returned" })).toHaveValue("120");
  await back.getByRole("spinbutton", { name: "Sheets returned" }).fill("20");
  await back.getByRole("button", { name: "Return to stock" }).click();
  await expect(back).toBeHidden();
  const issues = page.getByRole("table").filter({ hasText: sheetNo });
  await expect(issues).toContainText("-20 returned");

  // The customer wants 120, a day later, with a note for the floor.
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit job" }).click();
  const job = page.getByRole("dialog");
  await expect(job.getByRole("heading", { name: "Edit job" })).toBeVisible();
  await expect(job.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("100");
  await job.getByRole("spinbutton", { name: "Quantity" }).fill("120");
  await job.getByLabel("Due").fill(businessDaysFromToday(11));
  await job.getByRole("textbox", { name: "Job notes" }).fill("ZZ run 120 for the customer");
  await job.getByRole("button", { name: "Save" }).click();
  await expect(job).toBeHidden();
  // The step not yet complete now plans for 120.
  const step = page
    .getByRole("table", { name: "Job status" })
    .locator('tr[data-row="step"]')
    .filter({ hasText: machineCode });
  // Planned qty is the step row's fifth cell.
  await expect(step.getByRole("cell").nth(4)).toHaveText("120");
  await page.getByRole("tab", { name: "Notes, 1" }).click();
  await expect(page.getByText("ZZ run 120 for the customer")).toBeVisible();
});
