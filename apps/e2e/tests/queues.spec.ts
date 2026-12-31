import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { createTestMachine, rpc, testCode } from "./print-helpers.ts";

/**
 * Whose turn it is (docs/quote-to-invoice-gaps.md, "Across every step", 2.6, 3.8, 4.1, 4.8,
 * 6.7): the dashboard's queues, orders to acknowledge, a job's board on the job, the planning
 * board and the tablet, jobs with no route, bought-in lines to order and credit status on the
 * despatch list. ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

interface Created {
  readonly order: { readonly orderNo: number };
  readonly line: {
    readonly id: number;
    readonly partId: number;
    readonly worksOrderNo: number | null;
  };
}

/** A ZZ customer with an approved spec (`fields` added to it) and an order line for 1,000. */
async function newOrder(
  request: APIRequestContext,
  fields: Record<string, unknown> = {},
  label = "Queue",
) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ ${label} ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ ${label.toLowerCase()} carton`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    ...fields,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<Created>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  return { code, specNo: spec.specNo, ...created };
}

/**
 * A job on mill board from a ZZ mill (none ordered yet), with one operation on a made-up
 * machine.
 */
async function boardJob(request: APIRequestContext) {
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const created = await newOrder(
    request,
    {
      blankWidth16ths: 293,
      blankLength16ths: 736,
      numberOutDeckle: 2,
      trimDeckle16ths: 16,
      supplierMaterialId: price.id,
    },
    "Board",
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = `ZZ${created.code.slice(-4)}`;
  await rpc(request, "createMachine", { code: machineCode, description: "ZZ test press" });
  const operation = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
  });
  return { ...created, woNo, mill, machineCode, operationId: operation.id };
}

/** Plans an operation for today, or the machine's last working day before it. */
async function planToday(request: APIRequestContext, operationId: number) {
  const today = businessToday();
  for (let back = 0; back < 10; back++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - back);
    const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
      request,
      "planOperation",
      { operationId, plannedOn: day.toISOString().slice(0, 10) },
    );
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn <= today) return;
  }
  throw new Error("the machine has no working day to plan on");
}

async function openDashboard(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("list", { name: "Waiting on you" })).toBeVisible({
    timeout: 30_000,
  });
}

test("the dashboard leads to the orders waiting for an acknowledgement", async ({
  page,
  request,
}) => {
  const { code, order } = await newOrder(request);
  await openDashboard(page);

  await page.getByRole("link", { name: /^Orders to acknowledge: [1-9]/ }).click();
  // Everyone's orders, as the count has: not only the user's own accounts.
  await expect(page).toHaveURL(/\/orders\?view=acknowledge&rep=all$/);
  await expect(page.getByRole("tab", { name: "To acknowledge" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: String(order.orderNo) });
  await expect(row).toContainText("Not sent");

  // Sent, then the PO changes: the acknowledgement no longer says what the order does.
  await rpc(request, "markOrderAcknowledgementSent", { orderNo: order.orderNo });
  await page.reload();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByText("No orders match")).toBeVisible();

  await rpc(request, "updateSalesOrder", { orderNo: order.orderNo, customerPo: `ZZ-${code}` });
  await page.reload();
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(row).toContainText("Changed since sent");
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/orders/${order.orderNo}$`));
  await expect(page.getByText("Changed since sent")).toBeVisible();
});

test("each person sees only the queues they act on", async ({ browser }) => {
  const buyer = await pageAs(browser, ["purchasing"]);
  await openDashboard(buyer);
  const buyerQueues = buyer.getByRole("list", { name: "Waiting on you" });
  await expect(buyerQueues.getByRole("link", { name: /^PO lines overdue: / })).toBeVisible();
  // Shipping is the warehouse's, not the buyer's.
  await expect(buyerQueues.getByRole("link", { name: /^Lines ready to ship: / })).toHaveCount(0);
  await buyerQueues.getByRole("link", { name: /^PO lines overdue: / }).click();
  // The chase list goes by the supplier's own new date, as the count does.
  await expect(buyer).toHaveURL(/\/purchasing\/chase\?days=0$/);
  await buyer.context().close();

  const warehouse = await pageAs(browser, ["warehouse"]);
  await openDashboard(warehouse);
  const warehouseQueues = warehouse.getByRole("list", { name: "Waiting on you" });
  await expect(warehouseQueues.getByRole("link", { name: /^Lines ready to ship: / })).toBeVisible();
  await expect(warehouseQueues.getByRole("link", { name: /^Goods due in today: / })).toBeVisible();
  await expect(warehouseQueues.getByRole("link", { name: /^PO lines overdue: / })).toHaveCount(0);
  await warehouse.context().close();

  const estimator = await pageAs(browser, ["estimating"]);
  await openDashboard(estimator);
  const estimatorQueues = estimator.getByRole("list", { name: "Waiting on you" });
  await expect(estimatorQueues.getByRole("link", { name: /^Quotes to approve: / })).toBeVisible();
  await expect(estimatorQueues.getByRole("link", { name: /^Items to approve: / })).toBeVisible();
  await expect(estimatorQueues.getByRole("link", { name: /^Jobs needing board: / })).toHaveCount(0);
  await estimator.context().close();
});

test("items waiting for approval open filtered", async ({ page, request }) => {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Item Queue ${code}` });
  await rpc(request, "createSpec", {
    customerCode: code,
    description: "ZZ pending carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  const approved = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ approved carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: approved.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: approved.specNo, status: "approved" });

  await openDashboard(page);
  await page.getByRole("link", { name: /^Items to approve: [1-9]/ }).click();
  await expect(page).toHaveURL(/\/specs\?status=awaiting$/);
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByRole("row").filter({ hasText: "ZZ pending carton" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ZZ approved carton" })).toHaveCount(0);
});

test("a job's board shows on the job, the planning board and the tablet", async ({
  page,
  request,
}) => {
  const job = await boardJob(request);
  await page.goto(`/production/${job.woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Board to order", {
    timeout: 30_000,
  });

  // On the planning board's drawer while unplanned.
  await page.goto("/planning?layout=calendar");
  const drawer = page.getByRole("complementary", { name: "Planning drawer" });
  await drawer.getByRole("textbox", { name: "Search unscheduled" }).fill(String(job.woNo));
  await expect(
    drawer.getByRole("button", { name: `Unscheduled job ${job.woNo}`, exact: false }),
  ).toContainText("Board to order");

  // Ordered, due yesterday: late.
  const yesterday = businessDaysFromToday(-1);
  const [po] = await rpc<
    ReadonlyArray<{ poNo: number; lines: ReadonlyArray<{ id: number; quantity: number }> }>
  >(request, "raiseJobBoardPurchaseOrders", {
    lines: [{ worksOrderNo: job.woNo, supplierCode: job.mill, quantity: 500, dueOn: yesterday }],
  });
  if (!po) throw new Error("no PO was raised");
  await page.goto(`/production/${job.woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Board late", {
    timeout: 30_000,
  });

  // On the tablet once planned for today.
  await planToday(request, job.operationId);
  await page.goto(`/floor?machine=${job.machineCode}`);
  await expect(
    page
      .getByRole("region", { name: "To run now" })
      .getByRole("button", { name: String(job.woNo) }),
  ).toContainText("Board late", { timeout: 30_000 });

  // In and held for the job: the dashboard's "board in, not issued" lists its pallet.
  await rpc(request, "receiveGoods", {
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: po.lines[0]!.quantity }],
  });
  await page.goto(`/production/${job.woNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Board in, not issued", {
    timeout: 30_000,
  });
  await openDashboard(page);
  await page.getByRole("link", { name: /^Board in, not issued: [1-9]/ }).click();
  await expect(page).toHaveURL(/\/stock\/pallets\?boardToIssue=true$/);
  await expect(page.getByRole("checkbox", { name: "Board to issue" })).toBeChecked();
  await page.getByRole("textbox", { name: "Job", exact: true }).fill(String(job.woNo));
  await expect(page.getByRole("row").filter({ hasText: String(job.woNo) })).toHaveCount(1);
});

test("jobs with no route are listed on the planning page", async ({ page, request }) => {
  const { code, specNo, line } = await newOrder(request, {}, "Route");
  await page.goto("/planning?layout=calendar");
  const list = page.getByRole("table", { name: "Jobs with no route" });
  const row = list.getByRole("row").filter({ hasText: code });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("link", { name: `Item ${specNo}` })).toBeVisible();
  await row.getByRole("link", { name: String(line.worksOrderNo) }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${line.worksOrderNo}$`));
});

test("a job whose quoted step has no machine waits on the planning page for one", async ({
  page,
  request,
}) => {
  const { code, line } = await newOrder(
    request,
    { jobNotes: "Not on the route (no RL One machine): ZZ hand glue" },
    "Choose",
  );
  await page.goto("/planning?layout=calendar");
  const row = page
    .getByRole("table", { name: "Machine to choose" })
    .getByRole("row")
    .filter({ hasText: code });
  await expect(row).toContainText("ZZ hand glue", { timeout: 30_000 });
  await expect(row.getByRole("link", { name: String(line.worksOrderNo) })).toBeVisible();
});

test("Planning gives a job with no route its steps, and its item too", async ({
  browser,
  request,
}) => {
  const { code, specNo, line } = await newOrder(request, {}, "Steps");
  const other = await rpc<{ line: { worksOrderNo: number } }>(request, "createOrderFromSpec", {
    specNo,
    quantity: 500,
    price: 1.5,
    dueOn: businessDaysFromToday(20),
  });
  const first = await createTestMachine(request, { description: "ZZ steps press", runSpeed: 1000 });
  const second = await createTestMachine(request, { description: "ZZ steps gluer" });
  // As Production / Planning, who may not edit items: the route is theirs to set.
  const page = await pageAs(browser, ["production"]);
  try {
    await page.goto("/planning?layout=calendar");
    const row = page
      .getByRole("table", { name: "Jobs with no route" })
      .getByRole("row")
      .filter({ hasText: code });
    await row.getByRole("button", { name: `Set steps of job ${line.worksOrderNo}` }).click();
    const dialog = page.getByRole("dialog", { name: `Set the steps of job ${line.worksOrderNo}` });
    for (const machineCode of [first, second]) {
      await dialog.getByRole("textbox", { name: "Find a machine" }).fill(machineCode);
      await dialog.getByRole("button", { name: `Add ${machineCode}`, exact: false }).click();
    }
    await expect(dialog.getByRole("checkbox", { name: /Save these steps to item/ })).toBeChecked();
    // The item's other job waits for its own steps unless somebody says otherwise.
    await expect(
      dialog.getByRole("checkbox", { name: /Also the item's other job/ }),
    ).not.toBeChecked();
    await dialog.getByRole("button", { name: "Save steps" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row.filter({ hasText: String(line.worksOrderNo) })).toHaveCount(0, {
      timeout: 30_000,
    });
  } finally {
    await page.context().close();
  }
  const steps = await rpc<{ operations: ReadonlyArray<{ machineCode: string }> }>(
    request,
    "getWorksOrder",
    { woNo: line.worksOrderNo },
  );
  expect(steps.operations.map((o) => o.machineCode)).toEqual([first, second]);
  const left = await rpc<{ operations: ReadonlyArray<unknown> }>(request, "getWorksOrder", {
    woNo: other.line.worksOrderNo,
  });
  expect(left.operations).toEqual([]);
  const item = await rpc<{ route: ReadonlyArray<{ machineCode: string }> }>(request, "getSpec", {
    specNo,
  });
  expect(item.route.map((o) => o.machineCode)).toEqual([first, second]);
});

test("bought-in order lines are ordered from the buyer's list", async ({ page, request }) => {
  const { code, order, line, specNo } = await newOrder(
    request,
    { boughtIn: true, boughtInType: "receive_to_stock" },
    "Bought",
  );
  const supplier = testCode();
  const supplierName = `ZZ Tray Maker ${supplier}`;
  await rpc(request, "createSupplier", { code: supplier, name: supplierName });
  await rpc(request, "upsertSupplierPartPrice", {
    supplierCode: supplier,
    partId: line.partId,
    price: 0.85,
    supplierRef: "ZZ-TRAY",
  });

  const toOrder = await rpc<ReadonlyArray<{ salesOrderLineId: number; partNo: string }>>(
    request,
    "listBoughtInLinesToOrder",
    {},
  );
  const partNo = toOrder.find((l) => l.salesOrderLineId === line.id)?.partNo;
  if (!partNo) throw new Error(`item ${specNo}'s line is not on the bought-in list`);

  // Wide enough for every column: a narrower screen leaves the customer or the product out.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order#bought-in");
  const lines = page.getByRole("region", { name: "Bought-in order lines" });
  const row = lines.getByRole("row").filter({ hasText: `${order.orderNo}/1` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(partNo);
  await expect(row).toContainText(`ZZ Bought ${code}`);
  const what = `${partNo} on order ${order.orderNo}/1`;
  await expect(row.getByRole("combobox", { name: `Supplier for ${what}` })).toContainText(
    supplierName,
  );
  await expect(row.getByRole("spinbutton", { name: `Price of ${what}` })).toHaveValue("0.85");
  await expect(row.getByRole("spinbutton", { name: `Quantity of ${what}` })).toHaveValue("1000");

  await row.getByRole("checkbox", { name: `Order ${what}` }).check();
  await page.getByRole("button", { name: "Order bought-in lines" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toContainText(supplierName);
  await expect(row).toHaveCount(0);
});

test("the shipping list shows a customer on stop before anyone ships", async ({
  page,
  request,
}) => {
  const { code, line } = await newOrder(request, {}, "Stop");
  await rpc(request, "adjustStock", {
    confirmSharedStock: true,
    partId: line.partId,
    quantityDelta: 1000,
    reasonText: "ZZ e2e stock",
  });
  await rpc(request, "updateCustomer", { code, creditStatus: "on_stop" });

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText("On stop", { timeout: 30_000 });
  await expect(row.getByRole("checkbox", { name: /Select line/ })).toBeDisabled();
});

test("sundry POs not sent open from the dashboard and drop off once marked sent", async ({
  page,
  request,
}) => {
  const supplierCode = testCode();
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Sundries ${supplierCode}` });
  const po = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: [{ description: "ZZ packing tape", quantity: 12, unitCode: "EAC", price: 1 }],
  });

  await rpc(request, "setMyDashboard", { dashboard: "purchasing", panels: null });
  await page.goto("/?dashboard=purchasing");
  const queues = page.getByRole("list", { name: "Waiting on you" });
  await queues
    .getByRole("link", { name: /^Sundry POs not sent: [1-9]/ })
    .click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/purchasing\?.*not_sent/);
  const listUrl = page.url();
  await page.getByRole("textbox", { name: "Search" }).fill(String(po.poNo));
  const row = page.getByRole("row").filter({ hasText: String(po.poNo) });
  await expect(row).toContainText("Sundry", { timeout: 30_000 });
  await expect(row).toContainText("Not sent");

  // Marked as sent from its page, it leaves the list.
  await row.click();
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${po.poNo}`) })).toContainText(
    "Not sent",
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: "Mark as sent" }).click();
  const dialog = page.getByRole("dialog", { name: `Mark PO ${po.poNo} as sent` });
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: new RegExp(`^PO ${po.poNo}`) })).toContainText(
    "Sent",
  );

  await page.goto(listUrl);
  await page.getByRole("textbox", { name: "Search" }).fill(String(po.poNo));
  await expect(page.getByText("No matching purchase orders")).toBeVisible({ timeout: 30_000 });
});
