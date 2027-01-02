import type { Page } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { jobOf, jobOn, planToday } from "./jobs.ts";
import { holds, queuesOf, sundryPo, supplierNamed, tabIsOpen } from "./office-helpers.ts";
import { findUnplanned } from "./plan-board.ts";
import { createTestMachine } from "./print-helpers.ts";
import {
  addStock,
  approvedItem,
  CARTON,
  closeWith,
  customerNamed,
  millGrade,
  orderedItem,
  orderItem,
  TWO_OUT,
} from "./records.ts";
import { openDialog, press, rowWith, says } from "./screen.ts";
import { toRun } from "./tablet.ts";

/**
 * Whose turn it is (docs/quote-to-invoice-gaps.md, "Across every step", 2.6, 3.8, 4.1, 4.8,
 * 6.7): the dashboard's queues, orders to acknowledge, a job's board on the job, the planning
 * board and the tablet, jobs with no route, bought-in lines to order and credit status on the
 * despatch list. ZZ data only.
 */
test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

/** A job on a mill's board, none ordered yet, with one step on a machine of its own. */
async function boardJob(rpc: Rpc) {
  const { mill, supplierMaterialId } = await millGrade(rpc);
  const machineCode = await createTestMachine(rpc, { description: "ZZ test press" });
  const job = await jobOn(rpc, machineCode, "ZZ Board", { ...TWO_OUT, supplierMaterialId });
  return { ...job, mill };
}

async function openDashboard(page: Page) {
  await page.goto("/");
  await expect(queuesOf(page)).toBeVisible();
}

test("the dashboard leads to the orders waiting for an acknowledgement", async ({ page, rpc }) => {
  const { code, orderNo } = await orderedItem(rpc, "ZZ Queue");
  await openDashboard(page);

  await page.getByRole("link", { name: /^Orders to acknowledge: [1-9]/ }).click();
  // Everyone's orders, as the count has: not only the user's own accounts.
  await expect(page).toHaveURL(/\/orders\?view=acknowledge&rep=all$/);
  await tabIsOpen(page, "To acknowledge");
  await page.getByLabel("Search").fill(code);
  const row = rowWith(page, String(orderNo));
  await expect(row).toContainText("Not sent");

  // Sent, then the PO changes: the acknowledgement no longer says what the order does.
  await rpc.markOrderAcknowledgementSent({ orderNo });
  await page.reload();
  await page.getByLabel("Search").fill(code);
  await expect(page.getByText("No orders match")).toBeVisible();

  await rpc.updateSalesOrder({ orderNo, customerPo: `ZZ-${code}` });
  await page.reload();
  await page.getByLabel("Search").fill(code);
  await expect(row).toContainText("Changed since sent");
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await expect(page.getByText("Changed since sent")).toBeVisible();
});

test("each person sees only the queues they act on", async ({ pageAs }) => {
  const pageOf = async (role: "purchasing" | "warehouse" | "estimating") => {
    const page = await pageAs([role]);
    await openDashboard(page);
    return { page, queue: (name: RegExp) => queuesOf(page).getByRole("link", { name }) };
  };
  const buyer = await pageOf("purchasing");
  await expect(buyer.queue(/^PO lines overdue: /)).toBeVisible();
  // Shipping is the warehouse's, not the buyer's.
  await expect(buyer.queue(/^Lines ready to ship: /)).toHaveCount(0);
  await buyer.queue(/^PO lines overdue: /).click();
  // The chase list goes by the supplier's own new date, as the count does.
  await expect(buyer.page).toHaveURL(/\/purchasing\/chase\?days=0$/);

  const warehouse = await pageOf("warehouse");
  await expect(warehouse.queue(/^Lines ready to ship: /)).toBeVisible();
  await expect(warehouse.queue(/^Goods due in today: /)).toBeVisible();
  await expect(warehouse.queue(/^PO lines overdue: /)).toHaveCount(0);

  const estimator = await pageOf("estimating");
  await expect(estimator.queue(/^Quotes to approve: /)).toBeVisible();
  await expect(estimator.queue(/^Items to approve: /)).toBeVisible();
  await expect(estimator.queue(/^Jobs needing board: /)).toHaveCount(0);
});

test("items waiting for approval open filtered", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Item Queue");
  await rpc.createSpec({ customerCode: code, description: "ZZ pending carton", ...CARTON });
  await approvedItem(rpc, code, "ZZ approved carton");

  await openDashboard(page);
  await page.getByRole("link", { name: /^Items to approve: [1-9]/ }).click();
  await expect(page).toHaveURL(/\/specs\?status=awaiting$/);
  await page.getByLabel("Search").fill(code);
  await expect(rowWith(page, "ZZ pending carton")).toBeVisible();
  await expect(rowWith(page, "ZZ approved carton")).toHaveCount(0);
});

test("a job's board shows on the job, the planning board and the tablet", async ({ page, rpc }) => {
  const job = await boardJob(rpc);
  const jobSays = async (board: string) => {
    await page.goto(`/production/${job.woNo}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(board);
  };
  await jobSays("Board to order");

  // On the planning board's drawer while unplanned.
  await page.goto("/planning?layout=calendar");
  await expect(await findUnplanned(page, job.woNo)).toContainText("Board to order");

  // Ordered, due yesterday: late.
  const yesterday = businessDaysFromToday(-1);
  const [po] = await rpc.raiseJobBoardPurchaseOrders({
    lines: [{ worksOrderNo: job.woNo, supplierCode: job.mill, quantity: 500, dueOn: yesterday }],
  });
  if (!po) throw new Error("no PO was raised");
  await jobSays("Board late");

  // On the tablet once planned for today.
  await planToday(rpc, job.operationId);
  await page.goto(`/floor?machine=${job.machineCode}`);
  await expect(toRun(page).getByRole("button", { name: String(job.woNo) })).toContainText(
    "Board late",
  );

  // In and held for the job: the dashboard's "board in, not issued" lists its pallet.
  await rpc.receiveGoods({
    poNo: po.poNo,
    lines: [{ poLineId: po.lines[0]!.id, quantity: po.lines[0]!.quantity }],
  });
  await jobSays("Board in, not issued");
  await openDashboard(page);
  await page.getByRole("link", { name: /^Board in, not issued: [1-9]/ }).click();
  await expect(page).toHaveURL(/\/stock\/pallets\?boardToIssue=true$/);
  await expect(page.getByRole("checkbox", { name: "Board to issue" })).toBeChecked();
  await page.getByRole("textbox", { name: "Job", exact: true }).fill(String(job.woNo));
  await expect(rowWith(page, String(job.woNo))).toHaveCount(1);
});

test("jobs with no route are listed on the planning page", async ({ page, rpc }) => {
  const { code, specNo, woNo } = await orderedItem(rpc, "ZZ Route");
  await page.goto("/planning?layout=calendar");
  const list = page.getByRole("table", { name: "Jobs with no route" });
  const row = rowWith(list, code);
  await expect(row).toBeVisible();
  await expect(row.getByRole("link", { name: `Item ${specNo}` })).toBeVisible();
  await row.getByRole("link", { name: String(woNo) }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}$`));
});

test("a job whose quoted step has no machine waits on the planning page for one", async ({
  page,
  rpc,
}) => {
  const { code, woNo } = await orderedItem(rpc, "ZZ Choose", {
    jobNotes: "Not on the route (no RL One machine): ZZ hand glue",
  });
  await page.goto("/planning?layout=calendar");
  const row = rowWith(page.getByRole("table", { name: "Machine to choose" }), code);
  await expect(row).toContainText("ZZ hand glue");
  await expect(row.getByRole("link", { name: String(woNo) })).toBeVisible();
});

test("Planning gives a job with no route its steps, and its item too", async ({ rpc, pageAs }) => {
  const { code, specNo, woNo } = await orderedItem(rpc, "ZZ Steps");
  const other = await orderItem(rpc, specNo, 500, { price: 1.5, dueIn: 20 });
  const first = await createTestMachine(rpc, { description: "ZZ steps press", runSpeed: 1000 });
  const second = await createTestMachine(rpc, { description: "ZZ steps gluer" });
  // As Production / Planning, who may not edit items: the route is theirs to set.
  const page = await pageAs(["production"]);
  await page.goto("/planning?layout=calendar");
  const row = rowWith(page.getByRole("table", { name: "Jobs with no route" }), code);
  const dialog = await openDialog(row, `Set steps of job ${woNo}`, `Set the steps of job ${woNo}`);
  for (const machineCode of [first, second]) {
    await dialog.getByRole("textbox", { name: "Find a machine" }).fill(machineCode);
    await dialog.getByRole("button", { name: `Add ${machineCode}`, exact: false }).click();
  }
  await expect(dialog.getByRole("checkbox", { name: /Save these steps to item/ })).toBeChecked();
  // The item's other job waits for its own steps unless somebody says otherwise.
  await expect(
    dialog.getByRole("checkbox", { name: /Also the item's other job/ }),
  ).not.toBeChecked();
  await press(dialog, "Save steps");
  await expect(dialog).toHaveCount(0);
  await expect(row.filter({ hasText: String(woNo) })).toHaveCount(0);
  const machinesOf = (steps: ReadonlyArray<{ machineCode: string }>) =>
    steps.map((step) => step.machineCode);
  expect(machinesOf((await jobOf(rpc, woNo)).operations)).toEqual([first, second]);
  expect((await jobOf(rpc, other.woNo)).operations).toEqual([]);
  expect(machinesOf((await rpc.getSpec({ specNo })).route)).toEqual([first, second]);
});

test("bought-in order lines are ordered from the buyer's list", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Bought");
  const specNo = await approvedItem(rpc, code, "ZZ bought carton", {
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  const { orderNo, line } = await orderItem(rpc, specNo, 1000, { price: 1.5 });
  const supplier = await supplierNamed(rpc, "ZZ Tray Maker");
  const supplierName = `ZZ Tray Maker ${supplier}`;
  await rpc.upsertSupplierPartPrice({
    supplierCode: supplier,
    partId: line.partId,
    price: 0.85,
    supplierRef: "ZZ-TRAY",
  });

  const toOrder = await rpc.listBoughtInLinesToOrder({});
  const partNo = toOrder.find((l) => l.salesOrderLineId === line.id)?.partNo;
  if (!partNo) throw new Error(`item ${specNo}'s line is not on the bought-in list`);

  // Wide enough for every column: a narrower screen leaves the customer or the product out.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order#bought-in");
  const lines = page.getByRole("region", { name: "Bought-in order lines" });
  const row = rowWith(lines, `${orderNo}/1`);
  await expect(row).toBeVisible();
  await says(row, partNo, `ZZ Bought ${code}`);
  const what = `${partNo} on order ${orderNo}/1`;
  await expect(row.getByRole("combobox", { name: `Supplier for ${what}` })).toContainText(
    supplierName,
  );
  await holds(row, { [`Price of ${what}`]: "0.85", [`Quantity of ${what}`]: "1000" });

  await row.getByRole("checkbox", { name: `Order ${what}` }).check();
  await press(page, "Order bought-in lines");
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toContainText(supplierName);
  await expect(row).toHaveCount(0);
});

test("the shipping list shows a customer on stop before anyone ships", async ({ page, rpc }) => {
  const { code, partId } = await orderedItem(rpc, "ZZ Stop");
  await addStock(rpc, partId!, 1000);
  await rpc.updateCustomer({ code, creditStatus: "on_stop" });

  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  const row = rowWith(page, code);
  await expect(row).toContainText("On stop");
  await expect(row.getByRole("checkbox", { name: /Select line/ })).toBeDisabled();
});

test("sundry POs not sent open from the dashboard and drop off once marked sent", async ({
  page,
  rpc,
}) => {
  const { poNo } = await sundryPo(rpc, "ZZ Sundries", {
    description: "ZZ packing tape",
    quantity: 12,
    unitCode: "EAC",
    price: 1,
  });

  await rpc.setMyDashboard({ dashboard: "purchasing", panels: null });
  await page.goto("/?dashboard=purchasing");
  await queuesOf(page)
    .getByRole("link", { name: /^Sundry POs not sent: [1-9]/ })
    .click({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/purchasing\?.*not_sent/);
  const listUrl = page.url();
  await page.getByLabel("Search").fill(String(poNo));
  const row = rowWith(page, String(poNo));
  await says(row, "Sundry", "Not sent");

  // Marked as sent from its page, it leaves the list.
  await row.click();
  const title = page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) });
  await expect(title).toContainText("Not sent");
  const dialog = await openDialog(page, "Mark as sent", `Mark PO ${poNo} as sent`);
  await closeWith(dialog, "Mark as sent");
  await expect(title).toContainText("Sent");

  await page.goto(listUrl);
  await page.getByLabel("Search").fill(String(poNo));
  await expect(page.getByText("No matching purchase orders")).toBeVisible();
});
