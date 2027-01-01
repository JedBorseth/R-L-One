import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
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
 * A job for a ZZ customer on a made-up machine (crew 2, 1000 an hour, 30 minutes setup,
 * labour 80 an hour), with one booking today: 500 good in half an hour of setup and 0.6
 * hours of running. Standard time is 0.5 h setup and 0.5 h run.
 */
async function bookedJob(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Reports ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ report carton",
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
    description: "ZZ report press",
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
  // Every booking names its operator (go-live questionnaire P5).
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });
  await rpc(request, "bookProduction", {
    operationId: operation.id,
    operatorCode,
    goodQty: 500,
    setupHours: 0.5,
    runHours: 0.6,
  });
  return { code, woNo, machineCode };
}

/** The report's row for a job. */
const jobRow = (page: Page, woNo: number) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: String(woNo), exact: true }) });

test("the production report lists today's booking and downloads it as CSV", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await bookedJob(request);
  await page.goto(`/reports/production?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1, name: "Production report" })).toBeVisible();

  const row = jobRow(page, woNo);
  await expect(row).toContainText(machineCode);
  await expect(row).toContainText(`ZZ Reports ${code}`);
  // Setup, run and down hours, good, scrap and good per run hour.
  await expect(row).toContainText("0.50");
  await expect(row).toContainText("0.60");
  await expect(row).toContainText("833");
  await expect(page.getByRole("row").filter({ hasText: /^Total/ })).toContainText("500");
  await expect(page.getByRole("button", { name: "Print" })).toBeEnabled();

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^production-report-.*\.csv$/);
  const csv = await readFile((await download.path())!, "utf8");
  const [header, ...lines] = csv.replace(/^﻿/, "").trim().split("\r\n");
  expect(header).toBe(
    "Date,Operator,Crew,Machine,Job,Op,Customer PO,Order,Item,Customer ref,Customer,Setup h,Run h,Down h,Good,Scrap,Good per run h,Sq ft",
  );
  expect(lines.some((line) => line.includes(`,${machineCode},${woNo},`))).toBe(true);
});

test("production efficiency sets standard time against time booked", async ({ page, request }) => {
  const { woNo, machineCode } = await bookedJob(request);
  await page.goto(`/reports/production-efficiency?machine=${machineCode}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Production efficiency" }),
  ).toBeVisible();

  // The machine's heading says how many hours it had and how much of them were used.
  await expect(page.getByRole("cell", { name: /ZZ report press · .* h available/ })).toBeVisible();
  // 0.5 h setup + 0.5 h run allowed, 1.1 h booked.
  const row = jobRow(page, woNo);
  await expect(row).toContainText("90.9%");
});

test("the dashboard's efficiency is the report's total for the same days", async ({
  page,
  request,
}) => {
  test.slow();
  await bookedJob(request);
  // Other tests book time too: try again when one did between the two readings.
  await expect(async () => {
    await page.goto("/");
    const tile = page.getByTestId("morning-Efficiency");
    await expect(tile).toContainText("%", { timeout: 20_000 });
    const shown = (await tile.textContent()) ?? "";
    await tile.click();
    await expect(page).toHaveURL(/\/reports\/production-efficiency\?/);
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: /^Total/ })
        .getByRole("cell")
        .last(),
    ).toHaveText(shown, { timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
});

test("production valuation values crew hours at the machine's labour rate", async ({
  page,
  request,
}) => {
  const { woNo, machineCode } = await bookedJob(request);
  await page.goto(`/reports/production-valuation?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1, name: "Production valuation" })).toBeVisible();

  // Setup at one person (0.5 h), run at the crew of 2 (1 h): 1.5 h at 80.
  const row = jobRow(page, woNo);
  await expect(row).toContainText("1.50");
  await expect(row).toContainText("$120.00");

  await page.getByLabel("Full crew in setup").check();
  await expect(page).toHaveURL(/fullCrew=true/);
  await expect(jobRow(page, woNo)).toContainText("$160.00");
});

test("a completed job's margin is on its page and in gross profit by job, with a CSV", async ({
  page,
  request,
}) => {
  const { code, woNo } = await bookedJob(request);
  // Setup 0.5 h for one person, 0.6 h running for the crew of 2, at 80: 136.00 of labour.
  await page.goto(`/production/${woNo}`);
  const margin = page.getByTestId("job-margin");
  await expect(margin).toContainText("Selling value$1,500.00");
  await expect(margin).toContainText("$136.00");
  await expect(margin).toContainText("$1,364.00 · 90.9%");

  await rpc(request, "completeWorksOrder", { woNo, reason: "ZZ e2e margin" });
  await page.goto(`/reports/job-profit?customer=${code}`);
  await expect(page.getByRole("heading", { level: 1, name: "Gross profit by job" })).toBeVisible();
  const row = jobRow(page, woNo);
  await expect(row).toContainText("$1,500.00");
  await expect(row).toContainText("$1,364.00");
  await expect(row).toContainText("90.9%");
  // No board was issued to it: the report says its margin reads too high.
  await expect(row).toContainText("No material booked");
  await expect(page.getByText(/^1 job looks\s+short of costs/)).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("Gross profit");
  expect(csv).toContain(String(woNo));
});
