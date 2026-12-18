import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

test.use({ storageState: STAFF_STATE });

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

/**
 * A job for a ZZ customer on a made-up machine (crew 2, 1000 an hour, labour 80 an hour),
 * with one booking today: 500 good and 50 scrap (damaged by R&L) in 0.5 h setup and 0.6 h
 * run, and half an hour down for machine issues.
 */
async function bookedLosses(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Losses ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ losses carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", {
    code: machineCode,
    description: "ZZ losses press",
    operators: 2,
    runSpeed: 1000,
    setupMinutes: 30,
    labourRate: 80,
  });
  const operation = await rpc<{ id: number }>(request, "addJobOperation", {
    woNo,
    seq: 10,
    machineCode,
  });
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });
  await rpc(request, "markJobSheetPrinted", { woNo });
  await rpc(request, "bookProduction", {
    operationId: operation.id,
    operatorCode,
    goodQty: 500,
    scrapQty: 50,
    wasteReasonCode: "RL",
    setupHours: 0.5,
    runHours: 0.6,
    downHours: 0.5,
    downtimeReasonCode: "MACHINE",
  });
  return { woNo, machineCode };
}

const jobRow = (page: Page, woNo: number) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: String(woNo), exact: true }) });

test("downtime lists down hours by reason, with their cost only for those who see costs", async ({
  page,
  request,
  browser,
}) => {
  const { woNo, machineCode } = await bookedLosses(request);
  await page.goto(`/reports/downtime?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1, name: "Downtime" })).toBeVisible();
  await expect(jobRow(page, woNo)).toContainText("Machine issues");
  const row = jobRow(page, woNo);
  await expect(page.getByRole("columnheader", { name: "Customer PO" })).toBeVisible();
  await expect(row).toContainText("0.50");
  // Half an hour of a crew of 2 at 80 an hour.
  await expect(row).toContainText("$80.00");
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeEnabled();

  // Production planners book and plan, but see no costs.
  const planner = await pageAs(browser, ["production"]);
  await planner.goto(`/reports/downtime?machine=${machineCode}`);
  await expect(jobRow(planner, woNo)).toContainText("0.50");
  await expect(planner.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(planner.getByText("$80.00")).toHaveCount(0);
  await planner.context().close();
});

test("waste shows each machine's scrap rate and the scrap by reason", async ({ page, request }) => {
  const { woNo, machineCode } = await bookedLosses(request);
  await page.goto(`/reports/waste?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1, name: "Waste" })).toBeVisible();
  // 50 scrap of 550 made.
  const machine = page
    .getByRole("table", { name: "Scrap by machine" })
    .getByRole("row")
    .filter({ hasText: machineCode });
  await expect(machine.first()).toContainText("9.1%");
  await expect(jobRow(page, woNo)).toContainText("Damaged by R&L");
});

test("OEE by machine multiplies availability, performance and quality", async ({
  page,
  request,
}) => {
  const { machineCode } = await bookedLosses(request);
  await page.goto(`/reports/oee?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1, name: "OEE by machine" })).toBeVisible();
  const row = page
    .getByRole("table", { name: "OEE by machine" })
    .getByRole("row")
    .filter({ hasText: "ZZ losses press" });
  // 550 at 1000 an hour is 0.55 h against 0.6 h run; 500 good of 550.
  await expect(row).toContainText("91.7%");
  await expect(row).toContainText("90.9%");
  await expect(page.getByText(/Plant OEE/)).toBeVisible();
  await expect(page.getByText("(Planned − down hours) ÷ planned.")).toBeVisible();
});
