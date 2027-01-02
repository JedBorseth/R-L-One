import { expect, test } from "./fixtures.ts";
import { bookedJob } from "./jobs.ts";
import { contains, openPage, rowLinking, rowWith, savedFile, says } from "./screen.ts";

// `bookedJob`: standard time is 0.5 h setup and 0.5 h run, against 0.5 h and 0.6 h booked.

test("the production report lists today's booking and downloads it as CSV", async ({
  page,
  rpc,
}) => {
  const { code, woNo, machineCode } = await bookedJob(rpc, "ZZ Reports");
  await openPage(page, `/reports/production?machine=${machineCode}`, "Production report");

  const row = rowLinking(page, woNo);
  await says(row, machineCode, `ZZ Reports ${code}`);
  // Setup, run and down hours, good, scrap and good per run hour.
  await says(row, "0.50", "0.60", "833");
  await expect(rowWith(page, /^Total/)).toContainText("500");
  await expect(page.getByRole("button", { name: "Print" })).toBeEnabled();

  const csv = await savedFile(page, "Download CSV");
  expect(csv.name).toMatch(/^production-report-.*\.csv$/);
  const [header, ...lines] = csv.lines;
  expect(header).toBe(
    "Date,Operator,Crew,Machine,Job,Op,Customer PO,Order,Item,Customer ref,Customer,Setup h,Run h,Down h,Good,Scrap,Good per run h,Sq ft",
  );
  expect(lines.some((line) => line.includes(`,${machineCode},${woNo},`))).toBe(true);
});

test("production efficiency sets standard time against time booked", async ({ page, rpc }) => {
  const { woNo, machineCode } = await bookedJob(rpc, "ZZ Reports");
  await openPage(
    page,
    `/reports/production-efficiency?machine=${machineCode}`,
    "Production efficiency",
  );

  // The machine's heading says how many hours it had and how much of them were used.
  await expect(page.getByRole("cell", { name: /ZZ Reports press · .* h available/ })).toBeVisible();
  // 0.5 h setup + 0.5 h run allowed, 1.1 h booked.
  const row = rowLinking(page, woNo);
  await expect(row).toContainText("90.9%");
});

test("the dashboard's efficiency is the report's total for the same days", async ({
  page,
  rpc,
}) => {
  test.slow();
  await bookedJob(rpc, "ZZ Reports");
  // Other tests book time too: try again when one did between the two readings.
  await expect(async () => {
    await page.goto("/");
    const tile = page.getByTestId("morning-Efficiency");
    await expect(tile).toContainText("%");
    const shown = (await tile.textContent()) ?? "";
    await tile.click();
    await expect(page).toHaveURL(/\/reports\/production-efficiency\?/);
    await expect(
      rowWith(page, /^Total/)
        .getByRole("cell")
        .last(),
    ).toHaveText(shown, { timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
});

test("production valuation values crew hours at the machine's labour rate", async ({
  page,
  rpc,
}) => {
  const { woNo, machineCode } = await bookedJob(rpc, "ZZ Reports");
  await openPage(
    page,
    `/reports/production-valuation?machine=${machineCode}`,
    "Production valuation",
  );

  // Setup at one person (0.5 h), run at the crew of 2 (1 h): 1.5 h at 80.
  const row = rowLinking(page, woNo);
  await says(row, "1.50", "$120.00");

  await page.getByLabel("Full crew in setup").check();
  await expect(page).toHaveURL(/fullCrew=true/);
  await expect(rowLinking(page, woNo)).toContainText("$160.00");
});

test("a completed job's margin is on its page and in gross profit by job, with a CSV", async ({
  page,
  rpc,
}) => {
  const { code, woNo } = await bookedJob(rpc, "ZZ Reports");
  // Setup 0.5 h for one person, 0.6 h running for the crew of 2, at 80: 136.00 of labour.
  await page.goto(`/production/${woNo}`);
  const margin = page.getByTestId("job-margin");
  await says(margin, "Selling value$1,500.00", "$136.00", "$1,364.00 · 90.9%");

  await rpc.completeWorksOrder({ woNo, reason: "ZZ e2e margin" });
  await openPage(page, `/reports/job-profit?customer=${code}`, "Gross profit by job");
  const row = rowLinking(page, woNo);
  await says(row, "$1,500.00", "$1,364.00", "90.9%");
  // No board was issued to it: the report says its margin reads too high.
  await expect(row).toContainText("No material booked");
  await expect(page.getByText(/^1 job looks\s+short of costs/)).toBeVisible();

  contains((await savedFile(page, "Download CSV")).text, "Gross profit", String(woNo));
});
