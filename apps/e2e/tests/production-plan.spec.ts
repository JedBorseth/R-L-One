import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";
import { millBoard, newJob, rpc, testCode } from "./print-helpers.ts";

/**
 * Each job's board on the planning screens (OrderlineBOX PCKe026, PCKe012, PCKt020,
 * PCKt020x, PCKt037, PCKe002): the Production Plan, the planning board's board flag, ten
 * days, work-to print and CSV, the tablet's work-to list, and picking job sheets to print.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1000 } });

/** A job on mill board still to order, for a spec with the customer's reference `ref`. */
async function boardJob(request: APIRequestContext) {
  const ref = `ZZ-REF-${testCode()}`;
  const job = await newJob(request, {
    customerRef: ref,
    supplierMaterialId: await millBoard(request),
  });
  const details = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo: job.woNo },
  );
  return { ...job, ref, operationId: details.operations[0]!.id };
}

/** Plans an operation on or after `day`; the server moves it on to a working day. */
async function plan(request: APIRequestContext, operationId: number, day: string) {
  const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
    request,
    "planOperation",
    { operationId, plannedOn: day },
  );
  const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
  if (!plannedOn) throw new Error("the operation was not planned");
  return plannedOn;
}

/** Monday of next week. */
const nextMonday = () => {
  const dow = new Date(`${businessToday()}T00:00:00Z`).getUTCDay();
  return businessDaysFromToday(dow === 0 ? 1 : 8 - dow);
};

test("the production plan shows each job's board, route and order line", async ({
  page,
  request,
}) => {
  const job = await boardJob(request);
  await page.goto(`/production/plan?to=${businessDaysFromToday(30)}`);
  await expect(page.getByRole("heading", { name: "Production plan", level: 1 })).toBeVisible();

  const table = page.getByRole("table", { name: "Production plan" });
  const row = table.getByRole("row").filter({ hasText: String(job.woNo) });
  await expect(row).toContainText(`PO-${job.code}`);
  await expect(row).toContainText(job.ref);
  await expect(row).toContainText("ZZ Mill");
  await expect(row).toContainText(job.machineCode);
  await expect(row).toContainText("To order");
  await expect(row.getByRole("img", { name: "Board short" })).toBeVisible();

  // The material availability view: short of board, not in stock.
  await page.getByRole("combobox", { name: "Board" }).click();
  await page.getByRole("option", { name: "Board short" }).click();
  await expect(page).toHaveURL(/board=short/);
  await expect(row).toBeVisible();
  await page.getByRole("combobox", { name: "Board" }).click();
  await page.getByRole("option", { name: "Board in stock" }).click();
  await expect(page).toHaveURL(/board=in_stock/);
  await expect(table.getByRole("row").filter({ hasText: String(job.woNo) })).toHaveCount(0);

  // Export.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^production-plan-to-.*\.csv$/);
});

test("the production plan narrows to one customer and to one sales order", async ({
  page,
  request,
}) => {
  const a = await boardJob(request);
  const b = await boardJob(request);
  await page.goto(`/production/plan?to=${businessDaysFromToday(30)}&customer=${a.code}`);
  const table = page.getByRole("table", { name: "Production plan" });
  const rowOf = (woNo: number) => table.getByRole("row").filter({ hasText: String(woNo) });
  await expect(rowOf(a.woNo)).toBeVisible();
  await expect(rowOf(b.woNo)).toHaveCount(0);

  // Pick the other customer by name or code.
  const search = page.getByPlaceholder("Search customer name or code…");
  await page.getByRole("combobox", { name: "Customer" }).click();
  await search.fill(b.code);
  await page.getByRole("option", { name: new RegExp(b.code) }).click();
  await expect(search).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`customer=${b.code}`));
  await expect(rowOf(b.woNo)).toBeVisible();
  await expect(rowOf(a.woNo)).toHaveCount(0);

  // Every customer again, then one sales order.
  await page.getByRole("combobox", { name: "Customer" }).click();
  await page.getByRole("option", { name: "All customers" }).click();
  await expect(search).toBeHidden();
  await expect(page).not.toHaveURL(/customer=/);
  await page.getByLabel("Sales order").fill(String(a.orderNo));
  await expect(page).toHaveURL(new RegExp(`order=${a.orderNo}`));
  await expect(rowOf(a.woNo)).toBeVisible();
  await expect(rowOf(b.woNo)).toHaveCount(0);

  // An order due after the range says where to look.
  await page.goto(`/production/plan?to=${businessToday()}&order=${a.orderNo}`);
  await expect(page.getByText(`No outstanding jobs for order ${a.orderNo} due by`)).toBeVisible();
});

test("the planning board flags short board, shows ten days, prints the work-to list and exports", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const job = await boardJob(request);
  // A day in the week after next: only the ten-day board shows it.
  const monday = nextMonday();
  const later = await plan(
    request,
    job.operationId,
    new Date(new Date(`${monday}T00:00:00Z`).getTime() + 8 * 86_400_000).toISOString().slice(0, 10),
  );

  await page.goto(`/planning?layout=calendar&week=${monday}`);
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();
  const card = page.getByRole("button", {
    name: `Job ${job.woNo} on ${job.machineCode} ${shownDate(later)}`,
  });
  await expect(card).toHaveCount(0);

  await page.getByRole("checkbox", { name: "Ten days" }).check();
  await expect(page).toHaveURL(/ten=true/);
  await expect(card).toBeVisible();
  await expect(card.getByRole("img", { name: "Board short" })).toBeVisible();

  // The board as CSV.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^planning-.*\.csv$/);

  // The day's work-to list, from the day's heading.
  await page.locator(`a[aria-label^="Print the work-to list"][href*="day=${later}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/planning/work-to\\?day=${later}`));
  const sheet = page.getByRole("article", { name: `Work-to list ${job.machineCode}` });
  await expect(sheet).toContainText(String(job.woNo));
  await expect(sheet).toContainText(`PO-${job.code}`);
  await expect(sheet).toContainText(job.ref);
  await expect(sheet).toContainText("To order");
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
});

test("the tablet's work-to list shows each job's board and where it is", async ({
  page,
  request,
}) => {
  const job = await boardJob(request);
  await plan(request, job.operationId, businessToday());
  await page.goto(`/floor?machine=${job.machineCode}`);
  const card = page.getByRole("button").filter({ hasText: String(job.woNo) });
  await expect(card.first()).toContainText(/Board ZZ .* C · To order/);
  await expect(card.first().getByRole("img", { name: "Board short" })).toBeVisible();
});

test("outstanding job sheets show the customer's reference and print the jobs picked", async ({
  page,
  request,
}) => {
  const job = await boardJob(request);
  // Wide enough for the reference columns, left out of a narrower window.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/production?list=to-print&q=${job.code}`);
  const row = page.getByRole("row").filter({ hasText: String(job.woNo) });
  await expect(row.getByRole("cell", { name: job.ref, exact: true })).toBeVisible();
  await expect(row).toContainText(`PO-${job.code}`);
  await expect(page.getByRole("button", { name: "Print picked" })).toBeDisabled();

  await row.getByRole("checkbox", { name: `Pick job ${job.woNo}` }).check();
  // Picking does not open the job.
  await expect(page).toHaveURL(/\/production\?/);
  await page.getByRole("link", { name: "Print 1 picked" }).click();
  // One job number alone is written as a quoted string (`%22...%22`); the route reads both.
  await expect(page).toHaveURL(new RegExp(`/production/print\\?wos=(%22)?${job.woNo}(%22)?$`));
  expect(squashed((await downloadPdf(page)).text)).toContain(`Jobno.${job.woNo}`);
});
