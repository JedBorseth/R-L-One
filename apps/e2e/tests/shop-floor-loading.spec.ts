import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { firstStep, jobOf, jobToBook, openJob } from "./jobs.ts";
import { holds, newBay } from "./office-helpers.ts";
import { downloadPdf, pdfSaying, squashed } from "./pdf-text.ts";
import { newJob, printCount, stubPrint } from "./print-helpers.ts";
import { closeWith, stockSheet } from "./records.ts";
import { choose, contains, fillIn, press, rowWith, savedFile, says, shows } from "./screen.ts";

// The job screen loads several RPCs; a cold dev server can take a while.
test.describe.configure({ timeout: 120_000 });

/**
 * Shop-floor loading: each machine's outstanding jobs with their loaded quantity and whether
 * they are bookable (PCKt036, PCKt024), the board a job needs against what was issued and the
 * issue date (PCKt011), the stock location and labels at booking (PCKt003), and pallet labels
 * printed ahead of production with an address (PCKp007).
 */

/** A job planned weeks ago and never run. */
async function lateJob(rpc: Rpc, customerRef: string) {
  const job = await newJob(rpc, { customerRef });
  const { id: operationId } = await firstStep(rpc, job.woNo);
  await rpc.planOperation({ operationId, plannedOn: businessDaysFromToday(-30) });
  return job;
}

test("lists a machine's outstanding jobs, late ones included, loaded once the sheet is printed", async ({
  page,
  rpc,
}) => {
  // Still on the machine's list.
  const { code, woNo, machineCode } = await lateJob(rpc, "ZZ-REF-36");

  await page.goto(`/bookings?machine=${machineCode}`);
  await shows(page, `Outstanding on ${machineCode}`);
  const row = rowWith(page, `PO-${code}`);
  await says(row, `PO-${code}`, "ZZ-REF-36", "Sheet not printed");

  await rpc.markJobSheetPrinted({ woNo });
  await page.reload();
  await says(row, "Bookable", "1,000");

  // Nothing planned later than the day asked for.
  await page.getByLabel("Planned through").fill(businessDaysFromToday(-60));
  await shows(page, `Nothing outstanding on ${machineCode}`);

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
  rpc,
}) => {
  // The one-day work-to list would leave it out.
  const { code, woNo, machineCode } = await lateJob(rpc, "ZZ-REF-37");

  await page.goto(`/bookings?machine=${machineCode}`);
  await expect(rowWith(page, `PO-${code}`)).toBeVisible();
  expect((await savedFile(page, "Export CSV")).name).toMatch(
    new RegExp(`^machine-jobs-${machineCode}-through-.*\\.csv$`),
  );

  await page.getByRole("link", { name: "Print", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/bookings/print\\?machine=${machineCode}`));
  const pdf = await downloadPdf(page);
  contains(
    pdf.text,
    `Outstanding jobs ${machineCode}`,
    String(woNo),
    `PO-${code}`,
    "ZZ-REF-37",
    "Sheet not printed",
  );
  // The job's own row, not the heading's Overdue count: Overdue is set under its planned day.
  expect(pdf.text).toMatch(new RegExp(`Overdue ${woNo}\\b`));
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();

  // The way back keeps the machine chosen.
  await expect(page.locator(`a[href*="/bookings?machine=${machineCode}"]`)).toBeVisible();

  // Nothing planned by an earlier day: nothing to print.
  await page.goto(`/bookings/print?machine=${machineCode}&through=${businessDaysFromToday(-60)}`);
  await shows(page, "Nothing to print");
  await expect(page.getByRole("button", { name: "Print", exact: true })).toHaveCount(0);
});

test("issues board against what the job needs, on a chosen date, and books pallets to a location", async ({
  page,
  rpc,
}) => {
  const sheet = await stockSheet(rpc);
  const { code, woNo, operationId, operatorCode } = await jobToBook(rpc, {
    stockBoardPartId: sheet.partId,
    numberOutDeckle: 2,
  });
  const location = await newBay(rpc);

  await openJob(page, woNo);
  // 1,000 boxes two up: 500 sheets, no overs; stock board is issued with 5% more.
  await shows(page, /500\s*needed \+ 5% =\s*525\s*sheets\s*·\s*0\s*issued\s*·\s*525\s*to issue/);
  await page.getByRole("button", { name: "Issue", exact: true }).first().click();
  const issue = page.getByRole("dialog");
  await expect(issue.getByRole("heading", { name: "Issue material" })).toBeVisible();
  // No pallet to choose: the job's board is the first line, issued from its stock as one.
  await issue.getByRole("spinbutton", { name: "Sheets 1" }).fill("200");
  const issuedOn = businessDaysFromToday(-2);
  await issue.getByLabel("Issue date").fill(issuedOn);
  await closeWith(issue, /^Issue$/);
  await shows(page, /525\s*sheets\s*·\s*200\s*issued\s*·\s*325\s*to issue/);
  const [issued] = (await jobOf(rpc, woNo)).materialIssues;
  expect(new Date(issued!.issuedAt).toISOString().slice(0, 10)).toBe(issuedOn);

  // Book the machine, then put the stock to the bay and go straight to its labels.
  await rpc.bookProduction({ operationId, goodQty: 400, operatorCode, completeOperation: false });
  await page.reload();
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("400");
  await choose(stock, "Location", `ZZ e2e bay ${location}`);
  await stock.getByRole("checkbox", { name: "Print pallet labels" }).check();
  await press(stock, "Book to stock");

  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/labels\\?pallets=`));
  const labels = await downloadPdf(page);
  expect(labels.pages).toHaveLength(2);
  // Each says its number, for Move a pallet.
  expect(labels.text).toMatch(/Pallet no\.\s+\d+/i);
  // Opened in the office, there is no machine to go back to.
  await expect(page.getByRole("link", { name: "Back to the machine" })).toHaveCount(0);
  const pallets = await rpc.listPallets({ worksOrderNo: woNo, limit: 10 });
  expect(pallets.filter((p) => p.partNo !== sheet.partNo).map((p) => p.locationCode)).toEqual([
    location,
    location,
  ]);
});

test("prints pallet labels ahead of production, with the customer's or the company's address", async ({
  page,
  rpc,
}) => {
  const { code, woNo } = await newJob(rpc);
  await rpc.updateCustomer({
    code,
    addressLines: ["ZZ 12 Test Road"],
    city: "Abbotsford",
    region: "BC",
    postcode: "V2T 1A1",
  });
  const company = await rpc.getCompanySettings();
  await stubPrint(page);
  await openJob(page, woNo);
  await page.getByRole("link", { name: "Print labels ahead" }).click();
  await expect(page).toHaveURL(/ahead=true/);

  // 1,000 at the spec's 250 a pallet: four labels.
  await holds(page, { Labels: "4", "Pallet quantity": "250" });
  const four = await downloadPdf(page);
  expect(four.pages.map((p) => squashed(p).match(/PALLET\dof\d/)?.[0])).toEqual(
    [1, 2, 3, 4].map((n) => `PALLET${n}of4`),
  );

  // Three pallets of 300 and a last of 400.
  await fillIn(page, { Labels: "3", "Pallet quantity": "300", "Last pallet": "400" });
  const three = await pdfSaying(page, "PALLET 3 of 3");
  expect(three.pages).toHaveLength(3);
  const last = squashed(three.pages[2] ?? "");
  contains(last, "QUANTITYONPALLET400", `PO-${code}`);
  expect(squashed(three.pages[0] ?? "")).toContain("QUANTITYONPALLET300");

  await choose(page, "Address", "Customer address");
  await expect(page).toHaveURL(/address=customer/);
  await pdfSaying(page, "ZZ 12 Test Road, Abbotsford BC");

  await choose(page, "Address", "Company address");
  await expect(page).toHaveURL(/address=company/);
  await expect
    .poll(async () => squashed((await downloadPdf(page)).text), { timeout: 30_000 })
    .not.toContain(squashed("ZZ 12 Test Road"));
  expect(squashed((await downloadPdf(page)).pages[2] ?? "")).toContain(squashed(company.name));

  // A blind label cannot carry RL Packaging's address.
  await page.getByRole("checkbox", { name: "Blind (no RL Packaging)" }).click();
  await expect(page).not.toHaveURL(/address=company/);

  await press(page, "Print 3 labels");
  expect(await printCount(page)).toBe(1);
});
