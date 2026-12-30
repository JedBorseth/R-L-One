import { expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";
import { newCustomer } from "./quotes-helpers.ts";

test.use({ storageState: STAFF_STATE });

/** The tabs on record pages (docs/ui.md): Documents, Comments, History and Notes. */

const pdf = Buffer.from("%PDF-1.4\n% ZZ test drawing\n");

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const background = (page: Page, name: string) =>
  tab(page, name).evaluate((el) => getComputedStyle(el).backgroundColor);

test("attaching a file to a job tints its Documents tab and counts it", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const { woNo } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await expect(tab(page, "Details")).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Job status" })).toBeVisible();
  const plain = await background(page, "History");
  expect(await background(page, "Documents")).toBe(plain);

  // Only the open tab's content is on the page.
  await expect(page.getByRole("heading", { name: "Files" })).toHaveCount(0);
  await tab(page, "Documents").click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}\\?tab=documents$`));
  await expect(page.getByText("No files yet")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Job status" })).toHaveCount(0);
  await page
    .getByLabel("Files to upload")
    .setInputFiles({ name: "zz-die.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(tab(page, "Documents, 1")).toBeVisible();
  expect(await background(page, "Documents, 1")).not.toBe(plain);
  // The count is read with the page, not only after an upload.
  await page.goto(`/production/${woNo}`);
  await expect(tab(page, "Documents, 1")).toBeVisible({ timeout: 30_000 });

  // Deleting the file takes the tint and the count away.
  await tab(page, "Documents, 1").click();
  await page.getByRole("button", { name: "Delete zz-die.pdf" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete file" }).click();
  await expect(tab(page, "Documents")).toBeVisible();
});

test("the tab is in the address, for a link, a reload and Back", async ({ page, request }) => {
  test.setTimeout(90_000);
  const { woNo, specNo, orderNo } = await newJob(request);
  for (const path of [`/production/${woNo}`, `/specs/${specNo}`, `/orders/${orderNo}`]) {
    await page.goto(`${path}?tab=history`);
    await expect(tab(page, "History")).toHaveAttribute("aria-selected", "true", {
      timeout: 30_000,
    });
    await expect(page.getByTestId("history-entry").last()).toBeVisible();
  }

  // Back from another page returns to the tab; the first tab leaves the address clean.
  await page.goto(`/production/${woNo}?tab=history`);
  await expect(page.getByTestId("history-entry").first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: "Print job sheet" }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}/print`));
  await page.goBack();
  await expect(tab(page, "History")).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await tab(page, "Details").click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}$`));

  // A tab the record hasn't got opens the first.
  await page.goto(`/production/${woNo}?tab=zz`);
  await expect(tab(page, "Details")).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
});

test("an item's orders, jobs and samples are tabs with their counts", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const { specNo } = await newJob(request);
  await rpc(request, "createSpecSample", { specNo, quantity: 2 });
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });

  await page.goto(`/specs/${specNo}`);
  await expect(tab(page, "Order history, 1")).toBeVisible({ timeout: 30_000 });
  await expect(tab(page, "Jobs, 1")).toBeVisible();
  await expect(tab(page, "Samples, 1")).toBeVisible();
  // They are no longer panels on Details.
  await expect(heading("Design")).toBeVisible();
  for (const name of ["Order history", "Jobs", "Samples"]) {
    await expect(heading(name)).toHaveCount(0);
  }

  await tab(page, "Jobs, 1").click();
  await expect(page).toHaveURL(new RegExp(`/specs/${specNo}\\?tab=jobs$`));
  await expect(page.getByTestId("spec-jobs")).toBeVisible();
  await expect(heading("Design")).toHaveCount(0);
  await page.goto(`/specs/${specNo}?tab=orders`);
  await expect(heading("Order history")).toBeVisible({ timeout: 30_000 });
  await page.goto(`/specs/${specNo}?tab=samples`);
  await expect(heading("Samples")).toBeVisible({ timeout: 30_000 });

  // Someone who may not see orders or jobs has neither tab.
  const designer = await pageAs(browser, ["designer"]);
  try {
    await designer.goto(`/specs/${specNo}`);
    await expect(designer.getByRole("tab", { name: /^Samples/ })).toBeVisible({ timeout: 30_000 });
    await expect(designer.getByRole("tab", { name: /^Order history/ })).toHaveCount(0);
    await expect(designer.getByRole("tab", { name: /^Jobs/ })).toHaveCount(0);
  } finally {
    await designer.context().close();
  }
});

test("on a phone the row of tabs scrolls sideways", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { code } = await newCustomer(request);
  await page.goto(`/customers/${code}?tab=notes`);
  // The open tab is the last of many: it is brought into view, and the page itself doesn't widen.
  await expect(tab(page, "Notes")).toBeInViewport({ ratio: 1, timeout: 30_000 });
  await expect(page.getByText("No notes on this account.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
