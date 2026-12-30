import { expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { millBoard, newJob, stubPrint } from "./print-helpers.ts";

// Wide enough for every column of the lines: a narrower screen leaves some out.
const WIDE = { width: 1920, height: 900 };
test.use({ storageState: STAFF_STATE, viewport: WIDE });

/** The order's line 1 row on its Lines panel. */
const lineRow = (page: Page) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });

test("an order line shows its job's progress and job sheet, and prints it like the job page", async ({
  page,
  request,
}) => {
  const { orderNo, woNo } = await newJob(request, {
    supplierMaterialId: await millBoard(request),
  });
  await stubPrint(page);
  await page.goto(`/orders/${orderNo}`);

  // Where the job has got, whether its sheet has gone to the floor, and its board.
  const row = lineRow(page);
  const job = row.getByTestId(`line-job-${woNo}`);
  await expect(job).toContainText("On ZZ test press");
  await expect(row.locator('td[data-col="made"]')).toHaveText("0 of 1,000");
  const jobSheet = row.locator('td[data-col="jobSheet"]');
  await expect(jobSheet).toHaveText("To print");
  await expect(row.locator('td[data-col="board"]')).toContainText("Board to order");

  // The job's number is in its own column, not among the item's text, and leads to the job.
  await expect(page.getByRole("columnheader", { name: "Job", exact: true })).toBeVisible();
  await expect(row.locator('td[data-col="partNo"] a[href^="/production/"]')).toHaveCount(0);
  const jobLink = row.locator('td[data-col="worksOrderNo"]').getByRole("link");
  await expect(jobLink).toHaveText(String(woNo));
  await jobLink.click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}$`));
  await page.goBack();

  // The line's menu opens the job, its sheet, and prints it.
  await row.getByRole("button", { name: "Actions for line 1" }).click();
  await expect(page.getByRole("menuitem", { name: `Open job ${woNo}` })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Print job sheet" })).toBeVisible();
  await page.getByRole("menuitem", { name: "View job sheet" }).click();

  // The docket opens beside the order without leaving it, and viewing records nothing.
  const panel = page.getByRole("dialog", { name: `Job sheet ${woNo}` });
  await expect(panel.getByRole("article", { name: `Job sheet ${woNo}` })).toContainText(
    "Box docket",
  );
  await expect(panel.getByText("Job sheet: To print")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderNo}$`));
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(jobSheet).toHaveText("To print");

  // Print job sheet is the job page's print: printing records the print.
  await row.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Print job sheet" }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/print$`));
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.getByText(`Job sheet for job ${woNo} marked printed`)).toBeVisible();

  await page.goto(`/orders/${orderNo}`);
  await expect(lineRow(page).getByTestId(`line-job-${woNo}`)).toBeVisible();
  await expect(lineRow(page).locator('td[data-col="jobSheet"]')).toHaveText("Printed");
});

test("sales can view an order's job sheet but not print it to the floor", async ({
  browser,
  request,
}) => {
  const { orderNo, woNo } = await newJob(request);
  const page = await pageAs(browser, ["sales"]);
  try {
    await page.setViewportSize(WIDE);
    await page.goto(`/orders/${orderNo}`);
    const row = lineRow(page);
    await expect(row.getByTestId(`line-job-${woNo}`)).toBeVisible();
    await expect(row.locator('td[data-col="jobSheet"]')).toHaveText("To print");

    await row.getByRole("button", { name: "Actions for line 1" }).click();
    await expect(page.getByRole("menuitem", { name: "View job sheet" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Print job sheet/ })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "View job sheet" }).click();

    const panel = page.getByRole("dialog", { name: `Job sheet ${woNo}` });
    await expect(panel.getByRole("article", { name: `Job sheet ${woNo}` })).toBeVisible();
    await expect(panel.getByRole("link", { name: /Print job sheet/ })).toHaveCount(0);
    await expect(panel.getByRole("link", { name: "Open job" })).toBeVisible();
  } finally {
    await page.context().close();
  }
});
