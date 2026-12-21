import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Trello card 60: an order line and its job on an older version of their item are switched to
 * the corrected one from a notice; the printed job sheet is void until reprinted, and a new
 * price waits for someone who may change prices.
 */

/** A made-up account code (tests only use codes starting with ZZ). */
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
    exit?: { _tag: string; value?: unknown; cause?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/**
 * A customer's approved box ordered with a job whose sheet has been printed, then corrected
 * as version 2 (approved): longer, and dearer at the ordered quantity.
 */
async function orderedThenCorrected(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Version switch ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ switch RSC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  const specNo = spec.specNo;
  await rpc(request, "setSpecQtyBreaks", { specNo, breaks: [{ quantity: 1000, priceEach: 1.5 }] });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });
  const created = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number | null };
  }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  const woNo = created.line.worksOrderNo!;
  await rpc(request, "markJobSheetPrinted", { woNo });

  await rpc(request, "raiseSpecVersion", { specNo, versionReason: "ZZ wrong length" });
  await rpc(request, "updateSpecVersion", { specNo, versionNo: 2, length16ths: 300 });
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    versionNo: 2,
    breaks: [{ quantity: 1000, priceEach: 1.75 }],
  });
  await rpc(request, "setSpecStatus", { specNo, versionNo: 2, status: "approved" });
  return { specNo, latest: `${specNo}.1`, orderNo: created.order.orderNo, woNo };
}

type Order = { lines: ReadonlyArray<{ price: number | null; partNo: string }> };

test("switches a job to the latest version from its notice and voids the printed sheet", async ({
  page,
  request,
}) => {
  const { specNo, latest, orderNo, woNo } = await orderedThenCorrected(request);

  await page.goto(`/production/${woNo}`);
  const notice = page.getByTestId("outdated-version-notice");
  await expect(notice).toContainText(`This job is for ${specNo}`, { timeout: 15_000 });
  await expect(notice).toContainText(`${latest} is the latest approved version`);
  await notice.getByRole("button", { name: "Switch to latest version" }).click();

  const dialog = page.getByRole("dialog", { name: "Change line 1's item" });
  await expect(dialog.getByRole("combobox", { name: "Version" })).toContainText(latest);
  const preview = dialog.getByTestId("change-item-preview");
  await expect(preview).toContainText("Its job moves with it");
  await expect(preview).toContainText("Price");
  // The new version's price differs: offered, but the line keeps its own unless ticked.
  await expect(dialog.getByRole("checkbox", { name: "Use new price" })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Change item" }).click();

  const done = page.getByRole("dialog", { name: `Line 1 is now for ${latest}` });
  await expect(done).toContainText("Its job moved with it.");
  await expect(done).toContainText("is void: take it off the floor");
  await done.getByRole("button", { name: "Done" }).click();

  const voided = page.getByTestId("job-sheet-void");
  await expect(voided).toContainText("Reprint needed — earlier copy void");
  await expect(voided).toContainText(`is void: item changed to ${latest}`);
  await expect(page.getByTestId("outdated-version-notice")).toHaveCount(0);

  await page.getByRole("tab", { name: "History" }).click();
  const history = page.getByRole("tabpanel", { name: "History" });
  await expect(history.getByTestId("history-entry").first()).toBeVisible();
  await expect(history).toContainText(`Switched from ${specNo} to ${latest}`);

  const order = await rpc<Order>(request, "getSalesOrder", { orderNo });
  expect(order.lines[0]).toMatchObject({ partNo: latest });
  const sheet = await rpc<{ length16ths: number }>(request, "getJobSheet", { woNo });
  expect(sheet.length16ths).toBe(300);
});

test("a new price asked for without prices.edit waits for approval", async ({
  page,
  request,
  browser,
}) => {
  const { specNo, latest, orderNo } = await orderedThenCorrected(request);
  const before = await rpc<Order>(request, "getSalesOrder", { orderNo });
  const sales = await pageAs(browser, ["sales"]);
  try {
    await sales.goto(`/orders/${orderNo}`);
    const notice = sales.getByTestId("outdated-version-notice");
    await expect(notice).toContainText(`Line 1 is for ${specNo}`, { timeout: 15_000 });
    await notice.getByRole("button", { name: "Switch to latest version" }).click();
    const dialog = sales.getByRole("dialog", { name: "Change line 1's item" });
    await expect(dialog).toContainText("You can't change prices");
    await dialog.getByRole("checkbox", { name: "Use new price" }).check();
    await dialog.getByRole("button", { name: "Change item" }).click();
    const done = sales.getByRole("dialog", { name: `Line 1 is now for ${latest}` });
    await expect(done).toContainText("keeps its price until someone who can change prices");
    await done.getByRole("button", { name: "Done" }).click();

    const asked = sales.getByTestId("price-change-notice");
    await expect(asked).toContainText("Line 1: price change awaiting approval");
    await expect(asked.getByRole("button", { name: "Approve new price" })).toHaveCount(0);
  } finally {
    await sales.context().close();
  }
  const waiting = await rpc<Order>(request, "getSalesOrder", { orderNo });
  expect(waiting.lines[0]!.price).toBe(before.lines[0]!.price);

  // Someone who may change prices approves it: the line takes the new price.
  await page.goto(`/orders/${orderNo}`);
  const asked = page.getByTestId("price-change-notice");
  await expect(asked).toContainText(`Switched from ${specNo}`, { timeout: 15_000 });
  await asked.getByRole("button", { name: "Approve new price" }).click();
  await expect(page.getByText(`Line 1 is on ${latest}'s price`)).toBeVisible();
  await expect(page.getByTestId("price-change-notice")).toHaveCount(0);
  const approved = await rpc<Order>(request, "getSalesOrder", { orderNo });
  expect(approved.lines[0]!.price).not.toBe(before.lines[0]!.price);
});
