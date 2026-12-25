import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, printCount, stubPrint } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

/**
 * OrderlineBOX's Delivery Requirements (SOPe017) prints its list (the Delivery Requirements By
 * Date Report) and exports it. Every record is a made-up ZZ one.
 */
test("delivery requirements export as CSV and print as a list laid out for paper", async ({
  page,
}) => {
  // An open order line for 1,000 at $1.50, 250 a pallet, due in 10 days.
  const { code, orderNo } = await newJob(page.request);

  await stubPrint(page);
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
    "Due,Order,Line,Call-off,Call-off ref,Customer PO,Customer,Customer name,Del no,Deliver to,Post code,Customer ref,Item,Description,Draft note,Quantity,Pallets,Order notes,Value",
  );
  expect(lines[1]).toContain(`,${orderNo},1,,,PO-${code},${code},ZZ Print ${code},`);
  // 1,000 outstanding on 4 pallets, no order notes, worth $1,500.
  expect(lines[1]).toMatch(/,1000,4,0,1500$/);

  // Print: through the browser.
  await page.getByRole("button", { name: "Print list" }).click();
  expect(await printCount(page)).toBe(1);

  // On paper the list is its own table: every column of the old report, the order value, the
  // filters in words, and none of the screen's tick boxes or buttons. Its text wraps, so no
  // column runs off the page: that is set before the page is ever laid out for paper.
  const wraps = await page
    .getByTestId("printed-requirements")
    .locator("td", { hasText: `ZZ Print ${code}` })
    .evaluate((cell) => getComputedStyle(cell).whiteSpace);
  expect(wraps).toBe("normal");
  await page.emulateMedia({ media: "print" });
  const printed = page.getByRole("table", { name: "Delivery requirements, printed" });
  await expect(printed).toBeVisible();
  for (const heading of [
    "Due",
    "Order",
    "Customer PO",
    "Del no",
    "Deliver to",
    "Post code",
    "Customer ref",
  ]) {
    await expect(printed.getByRole("columnheader", { name: heading, exact: true })).toBeVisible();
  }
  const row = printed.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(row).toContainText(`${orderNo}/1`);
  await expect(row.getByRole("cell", { name: "$1,500.00" })).toBeVisible();
  await expect(row.getByRole("cell", { name: "1,000", exact: true })).toBeVisible();
  await expect(page.getByText(`Customer: ${code}`)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: `Select ${orderNo}/1` })).toBeHidden();
  await expect(page.getByRole("button", { name: "Print list" })).toBeHidden();
});
