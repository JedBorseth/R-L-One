import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * The booking rules from the owner's go-live questionnaire (2026-12-14): issue board before
 * booking, name the operator, optional waste and downtime reasons, the last operation
 * completing the job, and closing out an order's job with stock left on it.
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
    description: "ZZ e2e booking board",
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
  await rpc(request, "createCustomer", { code, name: `ZZ Bookings ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ booking carton",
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
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  const operator = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operator,
    description: `ZZ Operator ${code}`,
  });
  return {
    code,
    woNo,
    lineId: created.line.id,
    machineCode,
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

test("issues board before booking, books with an operator and reason, and frees the overs", async ({
  page,
  request,
}) => {
  const { code, woNo, lineId, machineCode, sheetNo, operator } = await boardJob(request);
  await openJob(page, woNo);

  // No booking until the board is issued.
  const notice = page.getByRole("status").filter({ hasText: "Board has not been issued" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Issue material" }).click();
  const issue = page.getByRole("dialog");
  await expect(issue.getByRole("heading", { name: "Issue material" })).toBeVisible();
  // The spec's stock sheet is the first line, by its size in inches, from its stock as one.
  await expect(issue.getByRole("combobox", { name: "Board 1" })).toContainText("30 × 60 in");
  await expect(issue.getByText("Job's board")).toBeVisible();
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("120");
  await issue.getByRole("spinbutton", { name: "Damaged" }).fill("3");
  await issue.getByRole("spinbutton", { name: "Short" }).fill("2");
  await issue.getByRole("textbox", { name: "Notes" }).fill("ZZ crushed corner");
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  await expect(notice).toBeHidden();
  const issues = page.getByRole("table").filter({ hasText: sheetNo });
  await expect(issues).toContainText("120");
  await expect(issues).toContainText("ZZ crushed corner");

  // Every booking names the operator; a waste reason is offered once there is scrap.
  await page.getByRole("button", { name: "Book production" }).first().click();
  const book = page.getByRole("dialog");
  await expect(book.getByRole("heading", { name: "Book production" })).toBeVisible();
  await book.getByRole("spinbutton", { name: "Good" }).fill("100");
  await book.getByRole("spinbutton", { name: "Scrap" }).fill("4");
  await book.getByRole("combobox", { name: "Waste reason" }).click();
  await page.getByRole("option", { name: "Damaged by R&L" }).click();
  await expect(book.getByRole("button", { name: "Book" })).toBeDisabled();
  await book.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();

  // The good quantity reaches the plan on the last operation, so booking it completes the job
  // and puts its finished stock in with the same Book.
  const stock = book.getByRole("region", { name: "Into stock" });
  await expect(stock.getByRole("spinbutton", { name: "Quantity to stock" })).toHaveValue("100");
  // Six more than the machine made needs a reason.
  await stock.getByRole("spinbutton", { name: "Quantity to stock" }).fill("106");
  await stock.getByRole("textbox", { name: "Reason" }).fill("ZZ overs counted on the pallet");
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book).toBeHidden();
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toContainText("Complete");
  const booking = page
    .getByRole("row")
    .filter({ hasText: machineCode })
    .filter({ hasText: operator })
    .first();
  await expect(booking).toContainText("Waste: RL");
  await expect(booking).toContainText(operator);
  await expect(page.getByRole("table").filter({ hasText: "106" }).first()).toBeVisible();

  // The order still needs its 100, so there is nothing to close out yet.
  const leftover = page.getByRole("status").filter({ hasText: "still on the job's pallets" });
  await expect(leftover).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close out" })).toHaveCount(0);

  // Once they have shipped, the 6 over are anybody's: there is nothing to close out.
  await rpc(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: lineId, quantity: 100 }],
  });
  await openJob(page, woNo);
  await expect(page.getByRole("heading", { name: "Leftover stock" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Stock", exact: true }).first()).toBeVisible();
  await expect(page.getByText(/written off to waste/)).toHaveCount(0);
  await expect(leftover).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close out" })).toHaveCount(0);
});

test("completing a job still open after its order shipped writes its overs off by default", async ({
  page,
  request,
}) => {
  const { code, woNo, lineId, palletId } = await boardJob(request);
  await rpc(request, "issueMaterial", { woNo, palletId, quantity: 120 });
  await rpc(request, "bookToStock", {
    woNo,
    quantity: 106,
    reason: "ZZ overs counted on the pallet",
  });
  await rpc(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: lineId, quantity: 100 }],
  });
  await openJob(page, woNo);
  const shipped = page.getByRole("status").filter({ hasText: "has shipped in full" });
  await shipped.getByRole("button", { name: "Complete job" }).click();
  const complete = page.getByRole("dialog");
  await expect(complete.getByRole("heading", { name: "Complete job" })).toBeVisible();
  await expect(complete).toContainText("6 finished pieces on the job's pallets are more than");
  await expect(complete.getByRole("radio", { name: "Write off to waste" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await complete.getByRole("button", { name: "Complete job" }).click();
  await expect(complete).toBeHidden();
  await expect(shipped).toBeHidden();
  await expect(page.getByRole("heading", { name: "Leftover stock" })).toBeVisible();
  await expect(page.getByText(/\$\d.*written off to waste, charged to the order/)).toBeVisible();
  await expect(page.getByRole("cell", { name: "Written off" }).first()).toBeVisible();
});
