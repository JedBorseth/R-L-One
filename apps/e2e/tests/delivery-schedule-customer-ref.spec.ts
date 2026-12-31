import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

// Wide enough for every column: a narrower screen leaves Customer ref out first.
test.use({ storageState: STAFF_STATE, viewport: { width: 1920, height: 1080 } });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's Delivery Schedule (PCKe014) shows each line's Customer Reference: what the
 * customer calls the item. Every record is a made-up ZZ one.
 */
test("the delivery schedule shows what the customer calls the item, on screen, paper and CSV", async ({
  page,
}) => {
  const customerRef = `ZZ-REF-${testCode()}`;
  // An open order line for 1,000, due in 10 days, for an item the customer knows by its own name.
  const { code } = await newJob(page.request, { customerRef });
  const due = businessDaysFromToday(10);

  await page.goto(`/trips/schedule?from=${due}&to=${due}`);
  const table = page.getByRole("table", { name: "Delivery schedule" });
  const row = table.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  const heading = table.getByRole("columnheader", { name: "Customer ref", exact: true });
  const cell = row.getByRole("cell", { name: customerRef, exact: true });
  await expect(heading).toBeVisible();
  await expect(cell).toBeVisible();

  // The CSV keeps every column, whatever the screen had room for.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = (await readFile((await (await saved).path()) ?? "", "utf8")).replace(/^\uFEFF/, "");
  const lines = csv.trimEnd().split(/\r?\n/);
  expect(lines[0]).toContain(",Customer PO,Customer ref,Item,");
  expect(lines.filter((line) => line.includes(`,PO-${code},${customerRef},`))).toHaveLength(1);

  // So does the printed PDF.
  await page.getByRole("button", { name: "Print", exact: true }).click();
  const pdf = await downloadPdf(page);
  expect(pdf.text).toContain("Customer ref");
  expect(pdf.text).toContain(customerRef);
});

/** An order whose day has passed is what the shipping office most needs to see. */
test("the delivery schedule and By day open with overdue orders first, marked and described", async ({
  page,
}) => {
  const { specNo } = await newJob(page.request);
  const due = businessDaysFromToday(-60);
  const { order } = await rpc<{ order: { orderNo: number } }>(page.request, "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: due,
    customerPo: `LATE-${specNo}`,
  });

  await page.goto("/trips/schedule");
  const row = page
    .getByRole("table", { name: "Delivery schedule" })
    .getByRole("row")
    .filter({ hasText: `${order.orderNo}/1` });
  await expect(row).toContainText(shownDate(due), { timeout: 30_000 });
  await expect(row).toContainText("Overdue");
  await expect(row).toContainText("ZZ printed carton");
  await page.getByRole("checkbox", { name: "Overdue too" }).click();
  await expect(row).toHaveCount(0);

  await page.goto("/trips/by-day");
  const table = page.getByRole("table", { name: "Delivery schedule by day" });
  const late = table.getByRole("row").filter({ hasText: `${order.orderNo}/1` });
  await expect(late).toContainText("ZZ printed carton", { timeout: 30_000 });
  await expect(late).toContainText("Overdue");
  await expect(table.getByText(/^Overdue: due before/)).toBeVisible();
});
