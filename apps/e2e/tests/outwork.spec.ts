import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

/**
 * Work suppliers do, and hand work booked by crew, from the owner's go-live questionnaire
 * (2026-12-14, P9 and P10).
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
 * An order for 1,000 of a ZZ carton routed over two made-up work centres: a press (10) and a
 * hand-assembly bench (20, 250 an hour at 40 an hour), with a supplier and an operator.
 */
async function newOrder(request: APIRequestContext) {
  const code = testCode();
  const press = `ZP${code.slice(-4)}`;
  const bench = `ZB${code.slice(-4)}`;
  const operator = `ZZOP${code.slice(-4)}`;
  await rpc(request, "createCustomer", { code, name: `ZZ Outwork ${code}` });
  await rpc(request, "createSupplier", { code: `${code}S`, name: `ZZ Printers ${code}` });
  await rpc(request, "createMachine", { code: press, description: "ZZ press" });
  await rpc(request, "createMachine", {
    code: bench,
    description: "ZZ hand assembly",
    runSpeed: 250,
    labourRate: 40,
    capabilities: ["assembler"],
  });
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operator,
    description: `ZZ Lead ${code}`,
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ printed carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    route: [
      { seq: 10, machineCode: press },
      { seq: 20, machineCode: bench },
    ],
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 1000, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number | null };
  }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 2,
    dueOn: businessDaysFromToday(20),
  });
  return {
    press,
    bench,
    lead: `ZZ Lead ${code}`,
    supplier: `ZZ Printers ${code}`,
    orderNo: created.order.orderNo,
    woNo: created.line.worksOrderNo!,
  };
}

test("sends one step of a job to a supplier, and books its hand work by crew", async ({
  page,
  request,
}) => {
  test.slow();
  const { press, bench, lead, supplier, woNo } = await newOrder(request);
  await page.goto(`/production/${woNo}`);

  // The printing step goes to a supplier: the job raises its purchase order.
  await page.getByRole("button", { name: `Change step 10 (${press})` }).click();
  await page.getByRole("menuitem", { name: "Send to a supplier" }).click();
  // By name: the supplier list still closing counts as a second dialog.
  const raise = page.getByRole("dialog", { name: "Purchase order for outwork" });
  await raise.getByRole("combobox", { name: "What they do" }).click();
  await page.getByRole("option", { name: "Printing", exact: true }).click();
  await raise.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: supplier }).click();
  await expect(raise.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("1000");
  await raise.getByRole("spinbutton", { name: "Price" }).fill("0.25");
  // The dialog says what it is still waiting for.
  await expect(raise.getByText("Still needed: the day it is due back.")).toBeVisible();
  await raise.getByLabel("Due back").fill(businessDaysFromToday(5));
  await expect(raise.getByText(/^Still needed/)).toHaveCount(0);
  await raise.getByRole("button", { name: "Raise purchase order" }).click();
  await expect(raise).toBeHidden();

  const outwork = page.locator("section").filter({ hasText: "Work suppliers do for this job" });
  const step = outwork.getByRole("row").filter({ hasText: "Step 10 · Printing" });
  await expect(step).toContainText("On order");
  await expect(step).toContainText(supplier);

  // What went out is recorded against the order.
  await step.getByRole("button", { name: "Send out" }).click();
  const send = page.getByRole("dialog");
  await expect(send.getByRole("spinbutton", { name: "Quantity sent" })).toHaveValue("1000");
  await send.getByRole("button", { name: "Record" }).click();
  await expect(step).toContainText("With supplier");

  // The planning screen shows it due back.
  await page.goto("/planning?layout=calendar");
  const due = page.getByRole("row").filter({ hasText: String(woNo) });
  await expect(due).toContainText("With supplier");

  // Received on its purchase order, the step is done and its cost is on the job.
  await due.getByRole("link", { name: "Receive" }).click();
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await expect(page.getByRole("link", { name: `${woNo}, step 10` })).toBeVisible();
  await page.getByRole("button", { name: "Receive goods" }).click();
  const receive = page.getByRole("dialog");
  await receive.getByRole("spinbutton").first().fill("1000");
  await receive.getByRole("button", { name: "Book receipt" }).click();
  await expect(receive).toBeHidden();
  await page.getByRole("link", { name: `${woNo}, step 10` }).click();
  await expect(step).toContainText("Back");
  await expect(page.getByTestId("job-costs")).toContainText("$250.00");

  // Hand assembly is booked by crew: who led it, how many people and how many pieces.
  await page.getByRole("button", { name: "Book production" }).first().click();
  const book = page.getByRole("dialog");
  await expect(book.getByRole("combobox", { name: "Operation" })).toContainText(bench);
  await expect(book.getByRole("spinbutton", { name: "Run hours" })).toHaveCount(0);
  await book.getByRole("combobox", { name: "Crew lead" }).click();
  await page.getByRole("option", { name: lead }).click();
  await book.getByRole("spinbutton", { name: "Crew size" }).fill("3");
  await book.getByRole("spinbutton", { name: "Good" }).fill("500");
  await expect(book.getByTestId("crew-standard")).toContainText("6 labour hours");
  // Half of it: the rest is assembled later.
  await book.getByRole("checkbox", { name: "Operation complete" }).click();
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book).toBeHidden();
  await expect(page.getByRole("cell", { name: "3 people · 6h std" })).toBeVisible();
  // 6 hours at 40, on top of the outwork.
  await expect(page.getByTestId("job-costs")).toContainText("$240.00");
  await expect(page.getByTestId("job-costs")).toContainText("$490.00");
});

test("adds a supplier's step to a job without asking for a machine of ours", async ({
  page,
  request,
}) => {
  const { woNo } = await newOrder(request);
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Add step" }).click();
  const add = page.getByRole("dialog", { name: "Add a step" });
  await expect(add.getByRole("combobox", { name: "Machine" })).toBeVisible();
  await add.getByRole("combobox", { name: "Done by" }).click();
  await page.getByRole("option", { name: /Printing/ }).click();
  await expect(add.getByRole("combobox", { name: "Machine" })).toHaveCount(0);
  await add.getByRole("button", { name: "Add to route" }).click();
  await expect(add).toBeHidden();
  const outwork = page.locator("section").filter({ hasText: "Work suppliers do for this job" });
  await expect(outwork.getByRole("row").filter({ hasText: "Printing" })).toContainText("No PO yet");
});

test("buys an order line whole from a supplier and completes its job on receipt", async ({
  page,
  request,
}) => {
  const { supplier, orderNo, woNo } = await newOrder(request);
  await page.goto(`/orders/${orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Buy from a supplier" }).click();
  const buy = page.getByRole("dialog", { name: "Buy the whole item from a supplier" });
  await buy.getByRole("combobox", { name: "Supplier" }).click();
  await page.getByRole("option", { name: supplier }).click();
  await expect(buy.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("1000");
  await buy.getByRole("spinbutton", { name: "Price" }).fill("1.10");
  await buy.getByLabel("Due back").fill(businessDaysFromToday(10));
  await buy.getByRole("button", { name: "Raise purchase order" }).click();
  await expect(buy).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: "Whole item" });
  await expect(row).toContainText("On order");

  // Its job has nothing to plan or book.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByText("There is nothing to plan or book")).toBeVisible();
  await expect(page.getByRole("button", { name: "Book production" })).toHaveCount(0);

  const [item] = await rpc<Array<{ poNo: number; poLineId: number }>>(request, "listOutwork", {
    orderNo,
  });
  await rpc(request, "receiveGoods", {
    poNo: item!.poNo,
    lines: [{ poLineId: item!.poLineId, quantity: 1000 }],
  });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Complete");
  await expect(page.getByRole("row").filter({ hasText: "Whole item" })).toContainText("Back");
  await expect(page.getByTestId("job-costs")).toContainText("$1,100.00");
});

test("adds a sundry bought for a job to the job's cost", async ({ page, request }) => {
  test.slow();
  const { woNo } = await newOrder(request);
  const supplierCode = testCode();
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Couriers ${supplierCode}` });
  const { poNo } = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
  });
  // Wide enough for every column of the PO's lines.
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto(`/purchasing/${poNo}`);
  await page.getByRole("button", { name: "Add line" }).click();
  const line = page.getByRole("dialog");
  await line.getByLabel("Description").fill("ZZ corner posts");
  await line.getByLabel("Quantity", { exact: true }).fill("1");
  await line.getByLabel(/^Price/).fill("35");
  await line.getByLabel("Job", { exact: true }).fill(String(woNo));
  await line.getByRole("button", { name: "Add line" }).click();
  await expect(line).toBeHidden();
  const po = await rpc<{ lines: ReadonlyArray<{ id: number; worksOrderNo: number | null }> }>(
    request,
    "getPurchaseOrder",
    { poNo },
  );
  expect(po.lines[0]).toMatchObject({ worksOrderNo: woNo });
  await rpc(request, "receiveGoods", {
    poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: 1 }],
  });

  await page.goto(`/production/${woNo}`);
  const costs = page.getByTestId("job-costs");
  await expect(costs).toContainText("Outwork and sundries");
  await expect(costs).toContainText("$35.00");

  // The supplier never sees the job, so it changes on a sent PO, which stays locked.
  await rpc(request, "recordPurchaseOrderSent", { poNo, method: "email" });
  await page.goto(`/purchasing/${poNo}`);
  await expect(page.getByRole("status", { name: "Locked" })).toBeVisible();
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await expect(page.getByRole("menuitem", { name: "Edit" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Change job" }).click();
  const change = page.getByRole("dialog", { name: "Job for line 1" });
  await expect(change.getByLabel("Job", { exact: true })).toHaveValue(String(woNo));
  await change.getByLabel("Job", { exact: true }).fill("");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toBeHidden();
  await expect(page.getByRole("status", { name: "Locked" })).toBeVisible();
  await page.goto(`/production/${woNo}`);
  await expect(page.getByTestId("job-costs")).not.toContainText("$35.00");
});
