import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("a job is split in two on its page and merged back", async ({ page, request }) => {
  const { woNo } = await newJob(request);
  await page.goto(`/production/${woNo}`);

  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Split job" }).click();
  const split = page.getByRole("dialog", { name: `Split job ${woNo}` });
  await split.getByLabel("Quantity for the new job").fill("1000");
  await split.getByRole("button", { name: "Split job" }).click();
  await expect(split.getByRole("alert")).toContainText("fewer than 1,000");
  await split.getByLabel("Quantity for the new job").fill("400");
  await expect(split.getByText(`Job ${woNo} keeps 600.`)).toBeVisible();
  await split.getByRole("button", { name: "Split job" }).click();
  await expect(split).toHaveCount(0);

  // The job says where the rest is made, and that job is for the same order.
  const notice = page.getByRole("status", { name: "Split job" });
  await expect(notice).toContainText("Part of this job was split off to job");
  await notice.getByRole("link").click();
  await expect(page.getByRole("status", { name: "Split job" })).toContainText(
    `Split from job ${woNo}`,
  );

  // Merged from the new job's page, the order line's first job is the one kept.
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Merge jobs" }).click();
  const merge = page.getByRole("dialog", { name: /Merge jobs with job/ });
  await expect(merge.getByRole("checkbox", { name: `Job ${woNo}` })).toBeChecked();
  await expect(merge.getByText("One job makes 1,000")).toBeVisible();
  await merge.getByRole("button", { name: "Merge jobs" }).click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}$`));
  await expect(page.getByRole("status", { name: "Split job" })).toHaveCount(0);
});
