import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";
import { newTaxCode } from "./quotes-helpers.ts";
import { restFollows } from "./shipping-helpers.ts";

test.use({ storageState: STAFF_STATE });
// Several RPCs and two despatches; a busy dev server can take a while.
test.describe.configure({ timeout: 180_000 });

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
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** An approved spec of the customer quoted at 2.00 for 500 and 1.50 for 1,000. */
async function approvedSpec(request: APIRequestContext, customerCode: string, name: string) {
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode,
    description: name,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [
      { quantity: 500, priceEach: 2 },
      { quantity: 1000, priceEach: 1.5 },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  return spec.specNo;
}

interface OrderLine {
  readonly id: number;
  readonly lineNo: number;
  readonly worksOrderNo: number | null;
}

async function openDespatch(page: Page, orderNo: number) {
  await page.goto("/despatch");
  await expect(page.getByRole("heading", { name: "Shipping", level: 1 })).toBeVisible();
  const search = page.getByPlaceholder("Search lines…");
  await expect(search).toBeVisible({ timeout: 30_000 });
  await search.fill(String(orderNo));
}

/** Ships the given quantities of the order's lines on one despatch note dated `date`. */
async function despatch(
  page: Page,
  orderNo: number,
  date: string,
  lines: ReadonlyArray<{ lineNo: number; quantity: number; short?: boolean }>,
) {
  await openDespatch(page, orderNo);
  for (const line of lines) {
    await page.getByRole("checkbox", { name: `Select line ${orderNo}/${line.lineNo}` }).check();
  }
  await page.getByRole("button", { name: "Create shipment…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create BOL" });
  for (const line of lines) {
    await dialog
      .getByRole("spinbutton", { name: `Quantity to ship for line ${orderNo}/${line.lineNo}` })
      .fill(String(line.quantity));
    if (line.short) await restFollows(dialog, `${orderNo}/${line.lineNo}`);
  }
  await dialog.getByLabel("Ship date").fill(date);
  // A date other than today has to be confirmed: the invoice takes it too.
  if (date !== businessToday()) {
    await dialog.getByRole("checkbox", { name: `Use ${shownDate(date)} anyway` }).check();
  }
  await dialog.getByRole("button", { name: "Ship and invoice" }).click();
  await expect(page.getByText(/^BOL \d+ created$/)).toBeVisible();
}

test("one order's lines are made, shipped and invoiced separately, on different days", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Lines ${code}` });
  const firstSpec = await approvedSpec(request, code, "ZZ outer carton");
  const secondSpec = await approvedSpec(request, code, "ZZ inner tray");
  const firstDue = businessDaysFromToday(-3);
  const secondDue = businessDaysFromToday(4);
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: firstSpec,
    quantity: 1000,
    dueOn: firstDue,
  });
  const orderNo = created.order.orderNo;
  const added = await rpc<{ order: { lines: ReadonlyArray<OrderLine> } }>(
    request,
    "createOrderFromSpec",
    { specNo: secondSpec, orderNo, quantity: 500, dueOn: secondDue },
  );
  // Each line has its own job: book both to stock so they can ship.
  const [line1, line2] = added.order.lines;
  await rpc(request, "bookToStock", { woNo: line1!.worksOrderNo, quantity: 1000 });
  await rpc(request, "bookToStock", { woNo: line2!.worksOrderNo, quantity: 500 });

  const dayOne = businessDaysFromToday(-2);
  const dayTwo = businessDaysFromToday(0);
  await despatch(page, orderNo, dayOne, [{ lineNo: 1, quantity: 400, short: true }]);
  await despatch(page, orderNo, dayTwo, [
    { lineNo: 1, quantity: 600 },
    { lineNo: 2, quantity: 500 },
  ]);

  // Wide enough for every column of the shipments: a narrower screen leaves some out.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Complete");
  const outer = page.getByRole("row").filter({ hasText: "ZZ outer carton" });
  const inner = page.getByRole("row").filter({ hasText: "ZZ inner tray" });
  await expect(outer).toContainText("1,000");
  await expect(inner).toContainText("500");

  // Two despatch notes on two days, each with its own invoice.
  const despatches = page.locator("section").filter({ hasText: "BOLs that shipped" });
  const shipped = despatches.getByRole("row").filter({ has: page.getByRole("link") });
  await expect(shipped).toHaveCount(2);
  for (const [day, pieces, lines] of [
    [dayTwo, "1,100", "2"],
    [dayOne, "400", "1"],
  ] as const) {
    const cells = shipped.filter({ hasText: shownDate(day) }).getByRole("cell");
    await expect(cells.filter({ hasText: new RegExp(`^${pieces}$`) })).toBeVisible();
    await expect(cells.filter({ hasText: new RegExp(`^${lines}$`) })).toBeVisible();
  }
  const invoices = page.locator("section").filter({ hasText: "Invoices and credit notes" });
  const invoiced = invoices.getByRole("row").filter({ has: page.getByRole("link") });
  await expect(invoiced).toHaveCount(2);
  await expect(invoiced.filter({ hasText: shownDate(dayOne) })).toBeVisible();
  await expect(invoiced.filter({ hasText: shownDate(dayTwo) })).toBeVisible();
});

test("amends a line's quantity and date, moving its job and re-pricing it", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Amend ${code}` });
  const specNo = await approvedSpec(request, code, "ZZ amended carton");
  const due = businessDaysFromToday(10);
  const newDue = businessDaysFromToday(17);
  const created = await rpc<{ order: { orderNo: number }; line: OrderLine }>(
    request,
    "createOrderFromSpec",
    { specNo, quantity: 1000, dueOn: due },
  );
  const orderNo = created.order.orderNo;
  const woNo = created.line.worksOrderNo;
  await rpc(request, "markJobSheetPrinted", { woNo });
  const machineCode = await createTestMachine(request, { description: "ZZ late press" });
  const step = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
  });
  await rpc(request, "planOperation", {
    operationId: step.id,
    plannedOn: businessDaysFromToday(8),
  });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
  const dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await expect(dialog).toBeVisible();

  // Brought forward past the day its press is planned: it says so before it is saved.
  const late = dialog.getByRole("note").filter({ hasText: "ZZ late press on" });
  await dialog.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(5));
  await expect(late).toContainText("Production is told when you save");
  await dialog.getByLabel("Due date", { exact: true }).fill(newDue);
  await expect(late).toHaveCount(0);

  await dialog.getByLabel("Quantity", { exact: true }).fill("500");
  await dialog.getByLabel("Due date", { exact: true }).fill(newDue);
  await dialog.getByRole("combobox", { name: "Why it moves" }).click();
  await page.getByRole("option", { name: "Customer asked" }).click();
  await expect(dialog.getByText(`Job ${woNo}`)).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: "Change the job quantity to 500" }),
  ).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /Move the job's due date to/ })).toBeChecked();
  await expect(dialog.getByText(/makes that copy void: reprint it/)).toBeVisible();
  const reprice = dialog.getByRole("radio", { name: /Re-price to \$2\.000 ea/ });
  await expect(reprice).toBeEnabled();
  await reprice.check();
  await expect(dialog.getByText("The customer's price list is not changed.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("ZZ customer cut the run");
  await dialog.getByRole("button", { name: "Save amendment" }).click();

  await expect(page.getByText("Line 1 amended")).toBeVisible();
  const line = page.getByRole("row").filter({ hasText: "ZZ amended carton" });
  await expect(line).toContainText("500");
  await expect(line).toContainText("$2.00");
  const history = page.getByRole("list", { name: "Line changes" });
  await expect(history).toContainText("Qty 1,000 → 500");
  await expect(history).toContainText("(re-priced)");
  await expect(history).toContainText(`Job ${woNo} qty 1,000 → 500`);
  await expect(history).toContainText("ZZ customer cut the run");

  const job = await rpc<{ quantity: number; dueOn: string }>(request, "getWorksOrder", { woNo });
  expect(job.quantity).toBe(500);
  expect(job.dueOn).toBe(newDue);

  // The sheet on the floor still says 1,000.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByText(/is void: quantity changed from 1,000/).first()).toBeVisible();
});

test("closes the job of a line cut to what has shipped", async ({ page, request }) => {
  const code = testCode();
  const tax = await newTaxCode(request, 0);
  await rpc(request, "createCustomer", { code, name: `ZZ Cut ${code}`, taxCode: tax.code });
  const specNo = await approvedSpec(request, code, "ZZ cut carton");
  const { order, line } = await rpc<{ order: { orderNo: number }; line: OrderLine }>(
    request,
    "createOrderFromSpec",
    { specNo, quantity: 1000, dueOn: businessDaysFromToday(10) },
  );
  const woNo = line.worksOrderNo;
  await rpc(request, "bookToStock", { woNo, quantity: 450 });
  await rpc(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.id, quantity: 400 }],
  });

  await page.goto(`/orders/${order.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Amend quantity, date or price…" }).click();
  const dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByLabel("Quantity", { exact: true }).fill("400");
  await expect(dialog.getByRole("checkbox", { name: `Close job ${woNo}` })).toBeChecked();
  // Fifty it made didn't ship: they go somewhere.
  await expect(dialog.getByRole("button", { name: "Save amendment" })).toBeDisabled();
  await dialog.getByRole("radio", { name: "Keep them as free stock" }).check();
  await dialog.getByRole("button", { name: "Save amendment" }).click();
  await expect(page.getByText(`Job ${woNo} was closed with it.`)).toBeVisible();
  const job = await rpc<{ status: string }>(request, "getWorksOrder", { woNo });
  expect(job.status).toBe("complete");
});

test("lines for one item share its price break, and re-price together", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Depots ${code}` });
  const specNo = await approvedSpec(request, code, "ZZ depot carton");
  const due = businessDaysFromToday(10);
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 500,
    dueOn: due,
  });
  const { orderNo } = order;
  const pricesOf = async () => {
    const saved = await rpc<{ lines: ReadonlyArray<{ status: string; price: number }> }>(
      request,
      "getSalesOrder",
      { orderNo },
    );
    return saved.lines.filter((l) => l.status === "open").map((l) => l.price);
  };

  // Another 500 makes 1,000: the new line takes that break, and the first is offered it.
  await page.goto(`/orders/${orderNo}/add-lines`);
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByRole("option").filter({ hasText: "ZZ depot carton" }).click();
  const added = page.getByRole("region", { name: "Line 2", exact: true });
  await added.getByLabel("Quantity", { exact: true }).fill("500");
  await added.getByLabel("Due date", { exact: true }).fill(due);
  const others = page.getByRole("list", { name: "Other lines for the same item" });
  await expect(others).toContainText("Line 1 · 500: $2.000 ea → $1.500 ea");
  await expect(page.getByRole("radio", { name: "Re-price it too" })).toBeChecked();
  await page.getByRole("button", { name: "Add to order" }).click();
  // The lines were typed on the order's own page: saved once the form is gone.
  await expect(page.getByRole("form", { name: "Add lines" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  expect(await pricesOf()).toEqual([1.5, 1.5]);

  // Cancelling one leaves 500, back at that break.
  await page.getByRole("button", { name: "Actions for line 2" }).click();
  await page.getByRole("menuitem", { name: "Cancel line" }).click();
  const dialog = page.getByRole("dialog", { name: "Cancel line 2?" });
  await expect(dialog.getByRole("listitem")).toHaveText("Line 1 · 500: $1.500 ea → $2.000 ea");
  await dialog.getByRole("button", { name: "Cancel line" }).click();
  await expect(page.getByText("Line 1 was re-priced with it.")).toBeVisible();
  expect(await pricesOf()).toEqual([2]);
});

test("opening a line's menu leaves the columns as they were", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Columns ${code}` });
  const specNo = await approvedSpec(request, code, "ZZ columns carton");
  const { order } = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn: businessDaysFromToday(10),
  });

  // Too narrow for every column: the least needed are left out until staff ask for them.
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(`/orders/${order.orderNo}`);
  const lines = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Lines", exact: true }) });
  const ordered = lines.getByRole("columnheader", { name: "Ordered" });
  await expect(lines.getByText(/Left out to fit the screen:.*Ordered/)).toBeVisible();
  await expect(ordered).toHaveCount(0);
  await lines.getByRole("button", { name: "Show them" }).click();
  await expect(ordered).toBeVisible();

  // The menu draws the page again, which once fitted the table afresh: the column went, and the
  // rows moved under the pointer.
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(ordered).toBeVisible();
  await expect(lines.getByText(/Left out to fit the screen/)).toHaveCount(0);
});
