import type { Page } from "@playwright/test";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { createTestMachine } from "./print-helpers.ts";
import { approvedItem, customerNamed, orderItem, taxedCustomer } from "./records.ts";
import {
  choose,
  fillIn,
  openDialog,
  openPage,
  panelNamed,
  pickAction,
  press,
  rowWith,
  says,
} from "./screen.ts";
import { restFollows, shipLine, toShipOf } from "./shipping-helpers.ts";

// Several RPCs and two despatches; a busy dev server can take a while.
test.describe.configure({ timeout: 180_000 });

/** An approved item of the customer, quoted at 2.00 for 500 and 1.50 for 1,000. */
const approvedSpec = (rpc: Rpc, customerCode: string, name: string) =>
  approvedItem(rpc, customerCode, name, {
    breaks: [
      { quantity: 500, priceEach: 2 },
      { quantity: 1000, priceEach: 1.5 },
    ],
  });

/** Ships the given quantities of the order's lines on one despatch note dated `date`. */
async function despatch(
  page: Page,
  orderNo: number,
  date: string,
  lines: ReadonlyArray<{ lineNo: number; quantity: number; short?: boolean }>,
) {
  await openPage(page, "/despatch", "Shipping");
  await page.getByPlaceholder("Search lines…").fill(String(orderNo));
  for (const line of lines) {
    await page.getByRole("checkbox", { name: `Select line ${orderNo}/${line.lineNo}` }).check();
  }
  const dialog = await openDialog(page, "Create shipment…", "Create BOL");
  for (const line of lines) {
    await toShipOf(dialog, `${orderNo}/${line.lineNo}`).fill(String(line.quantity));
    if (line.short) await restFollows(dialog, `${orderNo}/${line.lineNo}`);
  }
  await dialog.getByLabel("Ship date").fill(date);
  // A date other than today has to be confirmed: the invoice takes it too.
  if (date !== businessToday()) {
    await dialog.getByRole("checkbox", { name: `Use ${shownDate(date)} anyway` }).check();
  }
  await press(dialog, "Ship and invoice");
  await expect(page.getByText(/^BOL \d+ created$/)).toBeVisible();
}

test("one order's lines are made, shipped and invoiced separately, on different days", async ({
  page,
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Lines");
  const firstSpec = await approvedSpec(rpc, code, "ZZ outer carton");
  const secondSpec = await approvedSpec(rpc, code, "ZZ inner tray");
  const first = await orderItem(rpc, firstSpec, 1000, { dueIn: -3 });
  const { orderNo } = first;
  const second = await orderItem(rpc, secondSpec, 500, { orderNo, dueIn: 4 });
  // Each line has its own job: book both to stock so they can ship.
  await rpc.bookToStock({ woNo: first.woNo, quantity: 1000 });
  await rpc.bookToStock({ woNo: second.woNo, quantity: 500 });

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
  const outer = rowWith(page, "ZZ outer carton");
  const inner = rowWith(page, "ZZ inner tray");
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
  rpc,
}) => {
  const code = await customerNamed(rpc, "ZZ Amend");
  const specNo = await approvedSpec(rpc, code, "ZZ amended carton");
  const newDue = businessDaysFromToday(17);
  const { orderNo, woNo } = await orderItem(rpc, specNo, 1000);
  await rpc.markJobSheetPrinted({ woNo });
  const machineCode = await createTestMachine(rpc, { description: "ZZ late press" });
  const step = await rpc.addJobOperation({ woNo, seq: 10, machineCode });
  await rpc.planOperation({ operationId: step.id, plannedOn: businessDaysFromToday(8) });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await pickAction(page, "Actions for line 1", "Amend quantity, date or price…");
  const dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await expect(dialog).toBeVisible();

  // Brought forward past the day its press is planned: it says so before it is saved.
  const late = dialog.getByRole("note").filter({ hasText: "ZZ late press on" });
  await dialog.getByLabel("Due date", { exact: true }).fill(businessDaysFromToday(5));
  await expect(late).toContainText("Production is told when you save");
  await dialog.getByLabel("Due date", { exact: true }).fill(newDue);
  await expect(late).toHaveCount(0);

  await fillIn(dialog, { Quantity: "500", "Due date": newDue }, { exact: true });
  await choose(dialog, "Why it moves", "Customer asked");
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
  await press(dialog, "Save amendment");

  await expect(page.getByText("Line 1 amended")).toBeVisible();
  const line = rowWith(page, "ZZ amended carton");
  await says(line, "500", "$2.00");
  const history = page.getByRole("list", { name: "Line changes" });
  await says(history, "Qty 1,000 → 500", "(re-priced)", `Job ${woNo} qty 1,000 → 500`);
  await expect(history).toContainText("ZZ customer cut the run");

  expect(await rpc.getWorksOrder({ woNo })).toMatchObject({ quantity: 500, dueOn: newDue });

  // The sheet on the floor still says 1,000.
  await page.goto(`/production/${woNo}`);
  await expect(page.getByText(/is void: quantity changed from 1,000/).first()).toBeVisible();
});

test("closes the job of a line cut to what has shipped", async ({ page, rpc }) => {
  const { code } = await taxedCustomer(rpc, "ZZ Cut");
  const specNo = await approvedSpec(rpc, code, "ZZ cut carton");
  const { orderNo, lineId, woNo } = await orderItem(rpc, specNo, 1000);
  await rpc.bookToStock({ woNo, quantity: 450 });
  await shipLine(rpc, code, lineId, 400);

  await page.goto(`/orders/${orderNo}`);
  await pickAction(page, "Actions for line 1", "Amend quantity, date or price…");
  const dialog = page.getByRole("dialog", { name: "Amend line 1" });
  await dialog.getByLabel("Quantity", { exact: true }).fill("400");
  await expect(dialog.getByRole("checkbox", { name: `Close job ${woNo}` })).toBeChecked();
  // Fifty it made didn't ship: they go somewhere.
  await expect(dialog.getByRole("button", { name: "Save amendment" })).toBeDisabled();
  await dialog.getByRole("radio", { name: "Keep them as free stock" }).check();
  await press(dialog, "Save amendment");
  await expect(page.getByText(`Job ${woNo} was closed with it.`)).toBeVisible();
  expect(await rpc.getWorksOrder({ woNo })).toMatchObject({ status: "complete" });
});

test("lines for one item share its price break, and re-price together", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Depots");
  const specNo = await approvedSpec(rpc, code, "ZZ depot carton");
  const due = businessDaysFromToday(10);
  const { orderNo } = await orderItem(rpc, specNo, 500, { dueOn: due });
  const pricesOf = async () => {
    const saved = await rpc.getSalesOrder({ orderNo });
    return saved.lines.filter((l) => l.status === "open").map((l) => l.price);
  };

  // Another 500 makes 1,000: the new line takes that break, and the first is offered it.
  await page.goto(`/orders/${orderNo}/add-lines`);
  await press(page, "Add line");
  await page.getByRole("option").filter({ hasText: "ZZ depot carton" }).click();
  const added = page.getByRole("region", { name: "Line 2", exact: true });
  await fillIn(added, { Quantity: "500", "Due date": due }, { exact: true });
  const others = page.getByRole("list", { name: "Other lines for the same item" });
  await expect(others).toContainText("Line 1 · 500: $2.000 ea → $1.500 ea");
  await expect(page.getByRole("radio", { name: "Re-price it too" })).toBeChecked();
  await press(page, "Add to order");
  // The lines were typed on the order's own page: saved once the form is gone.
  await expect(page.getByRole("form", { name: "Add lines" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  expect(await pricesOf()).toEqual([1.5, 1.5]);

  // Cancelling one leaves 500, back at that break.
  await pickAction(page, "Actions for line 2", "Cancel line");
  const dialog = page.getByRole("dialog", { name: "Cancel line 2?" });
  await expect(dialog.getByRole("listitem")).toHaveText("Line 1 · 500: $1.500 ea → $2.000 ea");
  await press(dialog, "Cancel line");
  await expect(page.getByText("Line 1 was re-priced with it.")).toBeVisible();
  expect(await pricesOf()).toEqual([2]);
});

test("opening a line's menu leaves the columns as they were", async ({ page, rpc }) => {
  const code = await customerNamed(rpc, "ZZ Columns");
  const specNo = await approvedSpec(rpc, code, "ZZ columns carton");
  const { orderNo } = await orderItem(rpc, specNo, 1000);

  // Too narrow for every column: the least needed are left out until staff ask for them.
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(`/orders/${orderNo}`);
  const lines = panelNamed(page, "Lines", { exact: true });
  const ordered = lines.getByRole("columnheader", { name: "Ordered" });
  await expect(lines.getByText(/Left out to fit the screen:.*Ordered/)).toBeVisible();
  await expect(ordered).toHaveCount(0);
  await press(lines, "Show them");
  await expect(ordered).toBeVisible();

  // The menu draws the page again, which once fitted the table afresh: the column went, and the
  // rows moved under the pointer.
  await press(page, "Actions for line 1");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(ordered).toBeVisible();
  await expect(lines.getByText(/Left out to fit the screen/)).toHaveCount(0);
});
