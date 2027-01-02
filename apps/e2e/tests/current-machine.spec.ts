import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { createTestMachine, newJob } from "./print-helpers.ts";

/**
 * Each job's current machine (the machine of its first step not done) on the Production list and
 * the Production plan, and the filter on it: the first machine before the job starts, the next
 * one once that step is finished.
 */
test.use({ viewport: { width: 1800, height: 1000 } });

/** A job over two made-up machines. */
async function twoStepJob(rpc: Rpc) {
  const { woNo, machineCode: first } = await newJob(rpc);
  const second = await createTestMachine(rpc, { description: "ZZ second step" });
  await rpc.addJobOperation({ woNo, seq: 20, machineCode: second });
  const job = await rpc.getWorksOrder({ woNo });
  const firstOp = job.operations.find((o) => o.machineCode === first);
  if (!firstOp) throw new Error("the job has no first step");
  return { woNo, first, second, firstOperationId: firstOp.id };
}

test("the production list and plan show and filter on each job's current machine", async ({
  page,
  rpc,
}) => {
  const job = await twoStepJob(rpc);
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
  await rpc.completeOperation({ operationId: job.firstOperationId });

  // The Production plan shows it too, and filters on it.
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
