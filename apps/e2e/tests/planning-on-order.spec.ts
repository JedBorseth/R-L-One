import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { createTestMachine } from "./print-helpers.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Stock on order on the planning page: the "On order" view lists what hasn't come in with the
 * job it is for, and "Hide jobs waiting for stock" leaves those jobs off the board. ZZ data only.
 */

// Wide enough for the whole week and the drawer side by side.
test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1000 } });

/** The browser asks for changes every ten seconds here (docs/live-updates.md). */
const CATCH_UP = { timeout: 30_000 };

/** Monday of next week, so every day on the board is in the future. */
const nextMonday = () => {
  const dow = new Date(`${businessToday()}T00:00:00Z`).getUTCDay();
  return businessDaysFromToday(dow === 0 ? 1 : 8 - dow);
};

/**
 * A ZZ job for 700 boxes on a ZZ mill's board (350 sheets of 37 5/8" x 46"), its one step
 * planned next week on its own machine, and a PO for the sheets due the week after that.
 */
async function jobAheadOfItsBoard(request: APIRequestContext) {
  const mill = testCode(10);
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode(8)} C`,
    description: "ZZ e2e board",
  });
  const price = await rpc<{ id: number }>(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ On order ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ on order carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    blankWidth16ths: 293,
    blankLength16ths: 736,
    numberOutDeckle: 2,
    trimDeckle16ths: 16,
    supplierMaterialId: price.id,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 700, price: 1.5, dueOn: businessDaysFromToday(30) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = await createTestMachine(request, { description: "ZZ on order press" });
  const operation = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
    setupMinutes: 60,
    runSpeed: 350,
  });
  const week = nextMonday();
  await rpc(request, "planOperation", { operationId: operation.id, plannedOn: week });
  const [po] = await rpc<
    ReadonlyArray<{ poNo: number; lines: ReadonlyArray<{ id: number; quantity: number }> }>
  >(request, "raiseJobBoardPurchaseOrders", {
    lines: [
      {
        worksOrderNo: woNo,
        supplierCode: mill,
        quantity: 350,
        dueOn: businessDaysFromToday(20),
      },
    ],
  });
  if (!po) throw new Error("no PO was raised");
  const receive = (quantity: number) =>
    rpc(request, "receiveGoods", {
      poNo: po.poNo,
      lines: [{ poLineId: po.lines[0]!.id, quantity }],
    });
  return { woNo, machineCode, mill, customer, week, poNo: po.poNo, receive };
}

const onOrderTab = (page: Page) => page.getByRole("tab", { name: /^On order/ });

/** The job's line in the "On order" view, the list narrowed to it. */
async function findLine(page: Page, woNo: number) {
  await page.getByPlaceholder("Job, customer, PO, board…").fill(String(woNo));
  return page.getByRole("row").filter({ hasText: String(woNo) });
}

test("lists stock on order until it has all come in", async ({ page, request }) => {
  test.setTimeout(120_000);
  const job = await jobAheadOfItsBoard(request);

  await page.goto("/planning?layout=calendar");
  await onOrderTab(page).click();
  await expect(page).toHaveURL(/view=on-order/);
  await expect(onOrderTab(page)).toContainText(/\d/);
  // In place of the board, not under it.
  await expect(page.getByRole("region", { name: "Planning board" })).toBeHidden();

  const line = await findLine(page, job.woNo);
  await expect(line).toHaveCount(1);
  await expect(line.getByRole("link", { name: String(job.poNo) })).toBeVisible();
  await expect(line).toContainText(`ZZ Mill ${job.mill}`);
  await expect(line).toContainText("37.625 × 46");
  await expect(line).toContainText(`ZZ On order ${job.customer}`);
  await expect(line).toContainText("350 sheets");
  await expect(line).toContainText(job.machineCode);
  await expect(line).toContainText("Runs before its stock");
  await expect(line.getByRole("link", { name: String(job.woNo), exact: true })).toHaveAttribute(
    "href",
    new RegExp(`/production/${job.woNo}`),
  );

  // Part in: it stays, with what is still to come. The screen catches up by itself.
  await job.receive(100);
  await expect(line).toContainText("250 sheets", CATCH_UP);

  // The rest in: it drops off, and it isn't on the view when it is opened again.
  await job.receive(250);
  await expect(line).toHaveCount(0, CATCH_UP);
  await page.reload();
  await expect(onOrderTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(onOrderTab(page)).toContainText(/\d/, CATCH_UP);
  await expect(page.getByRole("row").filter({ hasText: String(job.woNo) })).toHaveCount(0);
  // With nothing else on order the view has no list to search, so ask the server for the rest.
  const { lines } = await rpc<{ lines: ReadonlyArray<{ poNo: number }> }>(request, "stockOnOrder", {
    asOf: businessToday(),
  });
  expect(lines.map((l) => l.poNo)).not.toContain(job.poNo);
});

test("hides jobs waiting for stock from the board, and brings them back once it is in", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const job = await jobAheadOfItsBoard(request);

  await page.goto(`/planning?layout=calendar&week=${job.week}`);
  const row = page.locator(`tr[data-machine="${job.machineCode}"]`);
  const card = row.getByRole("button", { name: `Job ${job.woNo} on ${job.machineCode}` });
  const hide = page.getByRole("checkbox", { name: "Hide jobs waiting for stock" });
  const notice = page.getByRole("status", { name: "Jobs hidden" });

  // As it always was until somebody asks.
  await expect(card).toBeVisible(CATCH_UP);
  await expect(hide).not.toBeChecked();
  await expect(notice).toHaveCount(0);
  const day = row.locator("td[data-day]").filter({ has: page.locator("[data-operation]") });
  const load = (await day.textContent())?.match(/[\d.]+\s*\/\s*[\d.]+\s*h/)?.[0];
  expect(load).toBeTruthy();
  const dayOn = await day.getAttribute("data-day");

  // Off the board, with the cell and a notice saying so; the day's hours still count it.
  await hide.check();
  await expect(card).toHaveCount(0);
  const cell = row.locator(`td[data-day="${dayOn}"]`);
  await expect(cell.locator("[data-hidden-steps]")).toContainText("1 hidden");
  await expect(cell).toContainText(load!);
  await expect(notice).toContainText(/\d+ jobs? hidden/);
  await expect(notice).toContainText("Their hours still count");

  // Kept through a reload and from week to week.
  await page.reload();
  await expect(cell.locator("[data-hidden-steps]")).toContainText("1 hidden", CATCH_UP);
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(hide).toBeChecked();
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(cell.locator("[data-hidden-steps]")).toContainText("1 hidden", CATCH_UP);
  await expect(card).toHaveCount(0);

  // Shown again from the notice.
  await notice.getByRole("button", { name: "Show them" }).click();
  await expect(card).toBeVisible();
  await expect(hide).not.toBeChecked();

  // Hidden once more, then its board comes in: it returns by itself.
  await hide.check();
  await expect(card).toHaveCount(0);
  await job.receive(350);
  await expect(card).toBeVisible(CATCH_UP);
  await expect(hide).toBeChecked();
});
