import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { createTestMachine, newJob, rpc } from "./print-helpers.ts";

/**
 * Each job's current machine (the machine of its first step not done) on the Production list and
 * the Production plan, and the filter on it: the first machine before the job starts, the next
 * one once that step is finished.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1800, height: 1000 } });

/** A job over two made-up machines. */
async function twoStepJob(request: APIRequestContext) {
  const { woNo, machineCode: first } = await newJob(request);
  const second = await createTestMachine(request, { description: "ZZ second step" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: second });
  const job = await rpc<{ operations: ReadonlyArray<{ id: number; machineCode: string }> }>(
    request,
    "getWorksOrder",
    { woNo },
  );
  const firstOp = job.operations.find((o) => o.machineCode === first);
  if (!firstOp) throw new Error("the job has no first step");
  return { woNo, first, second, firstOperationId: firstOp.id };
}

test("the production list and plan show and filter on each job's current machine", async ({
  page,
  request,
}) => {
  const job = await twoStepJob(request);
  const rowOf = (woNo: number) => page.getByRole("row").filter({ hasText: String(woNo) });

  // Not started yet: its first step's machine is the current one.
  await page.goto(`/production?q=${job.woNo}`);
  await expect(page.getByRole("columnheader", { name: "Current machine" })).toBeVisible();
  await expect(rowOf(job.woNo)).toContainText(job.first);
  await expect(rowOf(job.woNo)).not.toContainText(job.second);

  await page.goto(`/production?machine=${job.first}`);
  await expect(page.getByRole("combobox", { name: "Current machine" })).toContainText(job.first);
  await expect(rowOf(job.woNo)).toBeVisible();
  await page.goto(`/production?machine=${job.second}`);
  await expect(page.getByText("No jobs match")).toBeVisible();
  await page.getByRole("combobox", { name: "Current machine" }).click();
  await page.getByRole("option", { name: "Any current machine" }).click();
  await expect(page).not.toHaveURL(/machine=/);

  // The first step finished: the job is on its second machine.
  await rpc(request, "completeOperation", { operationId: job.firstOperationId });
  await page.goto(`/production?machine=${job.second}`);
  await expect(rowOf(job.woNo)).toContainText(job.second);
  await page.goto(`/production?machine=${job.first}`);
  await expect(page.getByText("No jobs match")).toBeVisible();

  // The Production plan says the same, and filters the same way.
  const to = businessDaysFromToday(30);
  await page.goto(`/production/plan?to=${to}&machine=${job.second}`);
  const table = page.getByRole("table", { name: "Production plan" });
  await expect(table.getByRole("columnheader", { name: "Current machine" })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: String(job.woNo) })).toContainText(
    job.second,
  );
  await expect(page.getByRole("combobox", { name: "Current machine" })).toContainText(job.second);
  await page.goto(`/production/plan?to=${to}&machine=${job.first}`);
  await expect(page.getByText("No jobs due in this range.")).toBeVisible();
});
