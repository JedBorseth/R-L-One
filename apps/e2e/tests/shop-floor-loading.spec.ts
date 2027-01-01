import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, pdfSaying, squashed } from "./pdf-text.ts";
import { newJob, printCount, rpc, stubPrint, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Shop-floor loading: each machine's outstanding jobs with their loaded quantity and whether
 * they are bookable (PCKt036, PCKt024), the board a job needs against what was issued and the
 * issue date (PCKt011), the stock location and labels at booking (PCKt003), and pallet labels
 * printed ahead of production with an address (PCKp007).
 */

async function openJob(page: Page, woNo: number) {
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
}

test("lists a machine's outstanding jobs, late ones included, loaded once the sheet is printed", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request, { customerRef: "ZZ-REF-36" });
  const job = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(request, "getWorksOrder", {
    woNo,
  });
  // Planned weeks ago and never run: still on the machine's list.
  await rpc(request, "planOperation", {
    operationId: job.operations[0]!.id,
    plannedOn: businessDaysFromToday(-30),
  });

  await page.goto(`/bookings?machine=${machineCode}`);
  await expect(page.getByText(`Outstanding on ${machineCode}`)).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(row).toContainText(`PO-${code}`);
  await expect(row).toContainText("ZZ-REF-36");
  await expect(row).toContainText("Sheet not printed");

  await rpc(request, "markJobSheetPrinted", { woNo });
  await page.reload();
  await expect(row).toContainText("Bookable");
  await expect(row).toContainText("1,000");

  // Nothing planned later than the day asked for.
  await page.getByLabel("Planned through").fill(businessDaysFromToday(-60));
  await expect(page.getByText(`Nothing outstanding on ${machineCode}`)).toBeVisible();

  // The job's route shows the same. On a wide screen: a narrower one keeps Late and may leave
  // Bookable out to fit.
  await page.setViewportSize({ width: 1600, height: 900 });
  await openJob(page, woNo);
  const step = page.getByRole("table", { name: "Job status" }).locator('tr[data-row="step"]');
  await expect(step).toContainText("1,000");
  await expect(step.locator('td[data-col="bookable"]')).toHaveText("Yes");
});

test("prints and exports a machine's outstanding jobs, overdue ones included", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request, { customerRef: "ZZ-REF-37" });
  const job = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(request, "getWorksOrder", {
    woNo,
  });
  // Planned weeks ago and never run: the one-day work-to list would leave it out.
  await rpc(request, "planOperation", {
    operationId: job.operations[0]!.id,
    plannedOn: businessDaysFromToday(-30),
  });

  await page.goto(`/bookings?machine=${machineCode}`);
  await expect(page.getByRole("row").filter({ hasText: `PO-${code}` })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(
    new RegExp(`^machine-jobs-${machineCode}-through-.*\\.csv$`),
  );

  await page.getByRole("link", { name: "Print", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/print\\?machine=${machineCode}`));
  const pdf = await downloadPdf(page);
  expect(pdf.text).toContain(`Outstanding jobs ${machineCode}`);
  expect(pdf.text).toContain(String(woNo));
  expect(pdf.text).toContain(`PO-${code}`);
  expect(pdf.text).toContain("ZZ-REF-37");
  expect(pdf.text).toContain("Sheet not printed");
  // The job's own row, not the heading's Overdue count: Overdue is set under its planned day.
  expect(pdf.text).toMatch(new RegExp(`Overdue ${woNo}\\b`));
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();

  // The way back keeps the machine chosen.
  await expect(page.locator(`a[href*="/bookings?machine=${machineCode}"]`)).toBeVisible();

  // Nothing planned by an earlier day: nothing to print.
  await page.goto(`/bookings/print?machine=${machineCode}&through=${businessDaysFromToday(-60)}`);
  await expect(page.getByText("Nothing to print")).toBeVisible();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toHaveCount(0);
});

test("issues board against what the job needs, on a chosen date, and books pallets to a location", async ({
  page,
  request,
}) => {
  const code = testCode();
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${code}B`,
    description: "ZZ e2e loading board",
  });
  const sheet = await rpc<{ id: number; partNo: string }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  await rpc(request, "adjustStock", {
    partId: sheet.id,
    quantityDelta: 300,
    reasonText: "ZZ e2e board",
    confirmSharedStock: true,
  });
  const { woNo } = await newJob(request, {
    stockBoardPartId: sheet.id,
    numberOutDeckle: 2,
  });
  const location = `ZZL${code.slice(-3)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "location",
    code: location,
    description: `ZZ Bay ${code}`,
  });
  const operator = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operator,
    description: `ZZ Operator ${code}`,
  });

  await openJob(page, woNo);
  // 1,000 boxes two up: 500 sheets, no overs; stock board is issued with 5% more.
  await expect(
    page.getByText(/500\s*needed \+ 5% =\s*525\s*sheets\s*·\s*0\s*issued\s*·\s*525\s*to issue/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Issue", exact: true }).first().click();
  const issue = page.getByRole("dialog");
  await expect(issue.getByRole("heading", { name: "Issue material" })).toBeVisible();
  // No pallet to choose: the job's board is the first line, issued from its stock as one.
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("200");
  const issuedOn = businessDaysFromToday(-2);
  await issue.getByLabel("Issue date").fill(issuedOn);
  await issue.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(issue).toBeHidden();
  await expect(
    page.getByText(/525\s*sheets\s*·\s*200\s*issued\s*·\s*325\s*to issue/),
  ).toBeVisible();
  const issued = await rpc<{ materialIssues: ReadonlyArray<{ issuedAt: string }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  expect(new Date(issued.materialIssues[0]!.issuedAt).toISOString().slice(0, 10)).toBe(issuedOn);

  // Book the machine, then put the stock to the bay and go straight to its labels.
  const job = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(request, "getWorksOrder", {
    woNo,
  });
  await rpc(request, "bookProduction", {
    operationId: job.operations[0]!.id,
    goodQty: 400,
    operatorCode: operator,
    completeOperation: false,
  });
  await page.reload();
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("400");
  await stock.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: `ZZ Bay ${code}` }).click();
  await stock.getByRole("checkbox", { name: "Print pallet labels" }).check();
  await stock.getByRole("button", { name: "Book to stock" }).click();

  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/labels\\?pallets=`));
  const labels = await downloadPdf(page);
  expect(labels.pages).toHaveLength(2);
  // Each says its number, for Move a pallet.
  expect(labels.text).toMatch(/Pallet no\.\s+\d+/i);
  // Opened in the office, there is no machine to go back to.
  await expect(page.getByRole("link", { name: "Back to the machine" })).toHaveCount(0);
  const pallets = await rpc<ReadonlyArray<{ locationCode: string; partNo: string }>>(
    request,
    "listPallets",
    { worksOrderNo: woNo, limit: 10 },
  );
  expect(pallets.filter((p) => p.partNo !== sheet.partNo).map((p) => p.locationCode)).toEqual([
    location,
    location,
  ]);
});

test("prints pallet labels ahead of production, with the customer's or the company's address", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "updateCustomer", {
    code,
    addressLines: ["ZZ 12 Test Road"],
    city: "Abbotsford",
    region: "BC",
    postcode: "V2T 1A1",
  });
  const company = await rpc<{ name: string }>(request, "getCompanySettings", null);
  await stubPrint(page);
  await openJob(page, woNo);
  await page.getByRole("link", { name: "Print labels ahead" }).click();
  await expect(page).toHaveURL(/ahead=true/);

  // 1,000 at the spec's 250 a pallet: four labels.
  await expect(page.getByRole("spinbutton", { name: "Labels" })).toHaveValue("4");
  await expect(page.getByRole("spinbutton", { name: "Pallet quantity" })).toHaveValue("250");
  const four = await downloadPdf(page);
  expect(four.pages.map((p) => squashed(p).match(/PALLET\dof\d/)?.[0])).toEqual([
    "PALLET1of4",
    "PALLET2of4",
    "PALLET3of4",
    "PALLET4of4",
  ]);

  // Three pallets of 300 and a last of 400.
  await page.getByRole("spinbutton", { name: "Labels" }).fill("3");
  await page.getByRole("spinbutton", { name: "Pallet quantity" }).fill("300");
  await page.getByRole("spinbutton", { name: "Last pallet" }).fill("400");
  const three = await pdfSaying(page, "PALLET 3 of 3");
  expect(three.pages).toHaveLength(3);
  const last = squashed(three.pages[2] ?? "");
  expect(last).toContain("QUANTITYONPALLET400");
  expect(last).toContain(`PO-${code}`);
  expect(squashed(three.pages[0] ?? "")).toContain("QUANTITYONPALLET300");

  await page.getByRole("combobox", { name: "Address" }).click();
  await page.getByRole("option", { name: "Customer address" }).click();
  await expect(page).toHaveURL(/address=customer/);
  await pdfSaying(page, "ZZ 12 Test Road, Abbotsford BC");

  await page.getByRole("combobox", { name: "Address" }).click();
  await page.getByRole("option", { name: "Company address" }).click();
  await expect(page).toHaveURL(/address=company/);
  await expect
    .poll(async () => squashed((await downloadPdf(page)).text), { timeout: 30_000 })
    .not.toContain(squashed("ZZ 12 Test Road"));
  expect(squashed((await downloadPdf(page)).pages[2] ?? "")).toContain(squashed(company.name));

  // A blind label cannot carry RL Packaging's address.
  await page.getByRole("checkbox", { name: "Blind (no RL Packaging)" }).click();
  await expect(page).not.toHaveURL(/address=company/);

  await page.getByRole("button", { name: "Print 3 labels" }).click();
  expect(await printCount(page)).toBe(1);
});
