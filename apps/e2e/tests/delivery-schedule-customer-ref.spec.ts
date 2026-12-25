import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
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

  // The CSV keeps every column, whatever the screen had room for.
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = (await readFile((await (await saved).path()) ?? "", "utf8")).replace(/^\uFEFF/, "");
  const lines = csv.trimEnd().split(/\r?\n/);
  expect(lines[0]).toContain(",Customer PO,Customer ref,Item,");
  expect(lines.filter((line) => line.includes(`,PO-${code},${customerRef},`))).toHaveLength(1);

  // So does paper.
  await page.emulateMedia({ media: "print" });
  await expect(
    table.getByRole("columnheader", { name: "Customer ref", exact: true }),
  ).toBeVisible();
  await expect(row).toContainText(customerRef);
});
