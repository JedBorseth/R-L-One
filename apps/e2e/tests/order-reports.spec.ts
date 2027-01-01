import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { addDays, businessDaysFromToday, businessToday, shownDate } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
// Several RPCs and five screens; a cold dev server compiles each on its first visit.
test.describe.configure({ timeout: 180_000 });

/** Presses Download CSV and returns the file's name and text. */
async function downloadCsv(page: Page) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    text: await readFile((await file.path()) ?? "", "utf8"),
  };
}

test("outstanding order reports print and export, with routing and customer totals", async ({
  page,
  request,
}) => {
  const job = await newJob(request);

  await page.goto(
    `/reports/outstanding-orders?customerFrom=${job.code}&customerTo=${job.code}&routing=true`,
  );
  await expect(page.getByRole("heading", { name: "Outstanding orders", level: 1 })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: `PO-${job.code}` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(`ZZ Print ${job.code}`);
  await expect(row).toContainText("1,000");
  await expect(row).toContainText(`10 ${job.machineCode}`);

  await page.getByRole("button", { name: "Print" }).click();
  const pdf = await downloadPdf(page);
  expect(pdf.fileName).toMatch(/^outstanding-orders-\d{4}-\d{2}-\d{2}\.pdf$/);
  expect(pdf.text).toContain("Outstanding orders");
  expect(pdf.text).toContain(`PO-${job.code}`);
  expect(pdf.text).toContain(`${job.orderNo}/1`);
  expect(pdf.text).toContain("1,000");
  await page.keyboard.press("Escape");
  const csv = await downloadCsv(page);
  expect(csv.name).toMatch(/^outstanding-orders-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text).toContain("Due,Ordered,Customer PO,Order,Customer,Customer name,Item");
  expect(csv.text).toContain(`,PO-${job.code},${job.orderNo}/1,${job.code},ZZ Print ${job.code},`);
  expect(csv.text).toContain(`10 ${job.machineCode}`);

  await page.goto(
    `/reports/outstanding-orders-by-customer?customerFrom=${job.code}&customerTo=${job.code}`,
  );
  await expect(
    page.getByRole("heading", { name: "Outstanding orders by customer", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: `${job.code} ZZ Print ${job.code}` })).toBeVisible({
    timeout: 30_000,
  });
  // 1,000 at 1.50 outstanding.
  await expect(page.getByRole("row").filter({ hasText: /^Total/ })).toContainText("1,500.00");
});

test("the PO order book takes acknowledgements and expected values; PO reports export", async ({
  page,
  request,
}) => {
  const supplier = testCode();
  await rpc(request, "createSupplier", { code: supplier, name: `ZZ Order Book ${supplier}` });
  const po = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
    type: "sundry",
    supplierCode: supplier,
    lines: [
      {
        description: "ZZ corner boards",
        quantity: 10,
        unitCode: "EAC",
        price: 20,
        dueOn: businessDaysFromToday(5),
      },
    ],
  });
  const line = `${po.poNo}/1`;

  // Wide, so the price and value columns on the right are not folded away.
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(`/po-lines?supplier=${supplier}&unacked=true`);
  await expect(page.getByRole("heading", { name: "PO order book", level: 1 })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: line });
  await expect(row).toBeVisible({ timeout: 30_000 });
  // The line's price, and what it is for.
  await expect(row).toContainText("20.00 / each");

  const expected = page.getByRole("textbox", { name: `Expected value ${line}` });
  await expected.fill("180");
  await expected.press("Enter");
  await expect(expected).toHaveValue("180");

  // Acknowledged, the line leaves the unacknowledged list (so `check()` can't see it ticked).
  await page.getByRole("checkbox", { name: `Acknowledged ${line}` }).click();
  await expect(row).toHaveCount(0);
  await page.goto(`/po-lines?supplier=${supplier}`);
  await expect(page.getByRole("checkbox", { name: `Acknowledged ${line}` })).toBeChecked({
    timeout: 30_000,
  });
  await expect(page.getByRole("textbox", { name: `Expected value ${line}` })).toHaveValue("180");

  await page.goto(`/reports/outstanding-purchase-orders?supplier=${supplier}`);
  await expect(
    page.getByRole("heading", { name: "Outstanding purchase orders", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: line })).toContainText("ZZ corner boards", {
    timeout: 30_000,
  });
  const csv = await downloadCsv(page);
  expect(csv.name).toMatch(/^outstanding-purchase-orders-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text).toContain(`${line},${supplier},ZZ Order Book ${supplier}`);

  await page.goto(`/reports/purchase-orders-by-supplier?supplier=${supplier}`);
  await expect(
    page.getByRole("cell", { name: `${supplier} ZZ Order Book ${supplier}` }),
  ).toBeVisible({ timeout: 30_000 });
  // Each line gives its price and what it is for, beside its value.
  const bySupplier = page.getByRole("row").filter({ hasText: line });
  await expect(bySupplier).toContainText("200.00");
  await expect(bySupplier.getByRole("cell", { name: "20.00", exact: true })).toBeVisible();
});

test("orders due analysis sums what is due by machine and lists the deliveries behind it", async ({
  page,
  request,
}) => {
  const job = await newJob(request);

  await page.goto(`/reports/orders-due?customer=${job.code}&by=machine`);
  await expect(page.getByRole("heading", { name: "Orders due", level: 1 })).toBeVisible();
  const summary = page.getByRole("table", { name: "Orders due summary" });
  const machineRow = summary.getByRole("row").filter({ hasText: job.machineCode });
  await expect(machineRow).toBeVisible({ timeout: 30_000 });
  await expect(machineRow).toContainText("1,000");
  const deliveries = page.getByRole("table", { name: "Deliveries due" });
  await expect(deliveries.getByRole("row").filter({ hasText: `PO-${job.code}` })).toContainText(
    `ZZ Print ${job.code}`,
  );

  // Value instead of quantity: 1,000 at 1.50.
  await page.getByRole("radio", { name: "Value" }).click();
  await expect(machineRow).toContainText("1,500.00");

  // By customer, picking the customer's row lists its deliveries only.
  await page.getByRole("radio", { name: "Customer" }).click();
  await summary.getByRole("button", { name: `${job.code} ZZ Print ${job.code}` }).click();
  await expect(
    page.getByRole("heading", { name: new RegExp(`Deliveries due · ${job.code}`) }),
  ).toBeVisible();
  const csv = await downloadCsv(page);
  expect(csv.name).toMatch(/^orders-due-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text).toContain(`,${job.orderNo}/1,${job.code},ZZ Print ${job.code},PO-${job.code},`);
});

test("a report's and a list's dates are set to last month in one choice, and say so", async ({
  page,
}) => {
  const thisMonth = `${businessToday().slice(0, 7)}-01`;
  const end = addDays(thisMonth, -1);
  const start = `${end.slice(0, 7)}-01`;
  const lastMonth = async (from: string, to: string, period = "Period") => {
    await page.getByRole("combobox", { name: period, exact: true }).click();
    await page.getByRole("option", { name: "Last month" }).click();
    await expect(page.getByLabel(from, { exact: true })).toHaveValue(shownDate(start));
    await expect(page.getByLabel(to, { exact: true })).toHaveValue(shownDate(end));
    await expect(page).toHaveURL(new RegExp(`from=${start}.*to=${end}`));
  };
  const period = page.getByRole("combobox", { name: "Period", exact: true });

  // A report opens on this month so far. Typed dates that are no period are only "Other dates".
  await page.goto("/reports/sales-by-rep");
  await expect(period).toHaveText("This month", { timeout: 30_000 });
  await lastMonth("Invoiced from", "Invoiced to");
  await expect(period).toHaveText("Last month");
  await page.goto(`/reports/sales-by-rep?from=2026-02-03&to=2026-02-05`);
  await expect(period).toHaveText("Other dates", { timeout: 30_000 });

  // A list can go back to every date.
  await page.goto("/goods-in");
  await expect(period).toHaveText("All dates", { timeout: 30_000 });
  await lastMonth("Received from", "Received to");
  await period.click();
  await page.getByRole("option", { name: "All dates" }).click();
  await expect(page.getByLabel("Received from")).toHaveValue("");
  await expect(page).not.toHaveURL(/from=/);

  // The invoice register's dates are in its toolbar.
  await page.goto("/invoices");
  await expect(page.getByLabel("Dated from")).toBeVisible({ timeout: 30_000 });
  await lastMonth("Dated from", "Dated to", "Dated in");
});
