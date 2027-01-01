import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's Delivery Requirements (SOPe017) prints its list (the Delivery Requirements By
 * Date Report) and exports it. Every record is a made-up ZZ one.
 */
test("delivery requirements export as CSV and print as a PDF list", async ({ page }) => {
  // An open order line for 1,000 at $1.50, 250 a pallet, due in 10 days.
  const { code, orderNo } = await newJob(page.request);

  await page.goto(`/despatch/requirements?customer=${code}&value=true`);
  await expect(page.getByRole("row").filter({ hasText: `PO-${code}` })).toHaveCount(1, {
    timeout: 30_000,
  });

  // Export: every field of the row, as a file Excel opens.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^delivery-requirements-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await file.path()) ?? "", "utf8");
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toBe(
    "Due,Order,Line,Call-off,Call-off ref,Customer PO,Customer,Customer name,Del no,Deliver to,Post code,Customer ref,Item,Description,Draft note,Quantity,Pallets,Order notes,Value,Currency",
  );
  expect(lines[1]).toContain(`,${orderNo},1,,,PO-${code},${code},ZZ Print ${code},`);
  // 1,000 outstanding on 4 pallets, no order notes, worth $1,500 Canadian.
  expect(lines[1]).toMatch(/,1000,4,0,1500,CAD$/);

  // Print: a PDF of the list, every column of the old report, the order value and the filters
  // in words, with none of the screen's tick boxes or buttons.
  await page.getByRole("button", { name: "Print list" }).click();
  const pdf = await downloadPdf(page);
  expect(pdf.fileName).toMatch(/^delivery-requirements-\d{4}-\d{2}-\d{2}\.pdf$/);
  for (const heading of [
    "Due",
    "Order",
    "Customer PO",
    "Del no",
    "Deliver to",
    "Post code",
    "Customer ref",
  ]) {
    expect(pdf.text).toContain(heading);
  }
  expect(pdf.text).toContain(`Customer: ${code}`);
  expect(pdf.text).toContain(`${orderNo}/1`);
  expect(pdf.text).toContain(`PO-${code}`);
  expect(pdf.text).toContain("$1,500.00");
  expect(pdf.text).toContain("1,000");
  expect(pdf.text).not.toContain("Print list");
});
