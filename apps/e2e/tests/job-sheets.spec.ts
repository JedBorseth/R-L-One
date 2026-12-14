import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, printCount, stubPrint } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("prints a job sheet in inches and millimetres and records the print", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request);
  await stubPrint(page);
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await page.getByRole("link", { name: "Print job sheet" }).click();

  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/print$`));
  const sheet = page.getByRole("article", { name: `Job sheet ${woNo}` });
  await expect(sheet.getByText("Box docket")).toBeVisible();
  await expect(sheet).toContainText(`ZZ Print ${code}`);
  await expect(sheet).toContainText(`PO-${code}`);
  await expect(sheet.getByRole("img", { name: `Barcode ${woNo}` })).toBeVisible();
  // 18 5/16" x 12 1/2" x 10 1/2", with millimetres beside each size.
  await expect(sheet).toContainText("18 5/16″");
  await expect(sheet).toContainText("465 mm");
  await expect(sheet).toContainText("318 mm");
  await expect(sheet).toContainText("267 mm");
  // Blank and scores.
  await expect(sheet).toContainText("23 1/2″ × 62 7/8″");
  await expect(sheet).toContainText("6 1/2 – 10 1/2 – 6 1/2″");
  await expect(sheet).toContainText("165 – 267 – 165 mm");
  await expect(sheet.getByRole("row").filter({ hasText: machineCode })).toContainText(
    "ZZ test press",
  );

  // Another docket layout for the same job.
  await page.getByRole("combobox", { name: "Docket layout" }).click();
  await page.getByRole("option", { name: "Pad / die cut docket" }).click();
  await expect(sheet.getByText("Pad / die cut docket")).toBeVisible();
  await expect(page).toHaveURL(/docket=pad_die_cut/);

  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.getByText(`Job sheet for job ${woNo} marked printed`)).toBeVisible();
  expect(await printCount(page)).toBe(1);

  await page.goto(`/production/${woNo}`);
  await expect(page.getByText(/Printed .*\d/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Reprint job sheet" })).toBeVisible();
});

test("prints several job sheets in one run", async ({ page, request }) => {
  const first = await newJob(request);
  const second = await newJob(request);
  await stubPrint(page);
  await page.goto(`/production/print?wos=${first.woNo},${second.woNo}`);
  await expect(page.getByRole("heading", { name: "2 job sheets" })).toBeVisible();
  await expect(page.getByRole("article", { name: `Job sheet ${first.woNo}` })).toBeVisible();
  await expect(page.getByRole("article", { name: `Job sheet ${second.woNo}` })).toBeVisible();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.getByText("2 job sheets marked printed")).toBeVisible();
});
