import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { downloadPdf } from "./pdf-text.ts";
import { createTestMachine, newJob, rpc } from "./print-helpers.ts";

/**
 * A job of several steps shows on every machine it runs on: each place says which step it is and
 * whether it is the one to run now, and moves on by itself when the step before it is finished.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });

/** Without Neon Realtime a screen asks every ten seconds whether anything changed. */
const CATCH_UP = { timeout: 30_000 };

/** Plans a step for today, or the last day before it that its machine worked. */
async function planToday(request: APIRequestContext, operationId: number) {
  const today = businessToday();
  for (let back = 0; back < 10; back++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - back);
    const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
      request,
      "planOperation",
      { operationId, plannedOn: day.toISOString().slice(0, 10), pushLater: false },
    );
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn <= today) return plannedOn;
  }
  throw new Error("the machine has no working day to plan on");
}

/** A job over three made-up machines, every step planned for today. */
async function threeStepJob(request: APIRequestContext) {
  const { woNo, machineCode } = await newJob(request);
  const machines = [machineCode];
  for (const seq of [20, 30]) {
    const next = await createTestMachine(request, { description: "ZZ step machine" });
    await rpc(request, "addJobOperation", { woNo, seq, machineCode: next });
    machines.push(next);
  }
  const job = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(request, "getWorksOrder", {
    woNo,
  });
  const ops = job.operations.map((o) => o.id);
  let day = "";
  for (const id of ops) day = await planToday(request, id);
  return { woNo, machines, ops, day };
}

/** The job's card on a machine's row of the planning board. */
const card = (page: Page, machineCode: string, woNo: number) =>
  page
    .locator(`tr[data-machine="${machineCode}"]`)
    .getByRole("button", { name: `Job ${woNo} on ${machineCode}`, exact: false });

test("the planning board marks the current step and moves on when it is finished", async ({
  page,
  request,
}) => {
  test.slow();
  const { woNo, machines, ops, day } = await threeStepJob(request);
  const [a, b, c] = machines as [string, string, string];

  await page.goto("/planning?layout=calendar");
  await expect(card(page, a, woNo)).toHaveAccessibleName(/Step 1 of 3, the current step$/);
  await expect(card(page, a, woNo)).toContainText("1/3Current step");
  await expect(card(page, b, woNo)).toHaveAccessibleName(
    new RegExp(`Step 2 of 3, after step 1, ${a}$`),
  );
  await expect(card(page, b, woNo)).toContainText(`2/3After step 1, ${a}`);
  await expect(card(page, c, woNo)).toContainText(`3/3After step 2, ${b}`);

  // Finished somewhere else: the board follows without a reload.
  await rpc(request, "completeOperation", { operationId: ops[0] });
  await expect(card(page, b, woNo)).toContainText("2/3Current step", CATCH_UP);
  await expect(card(page, a, woNo)).toHaveCount(0);
  await expect(card(page, c, woNo)).toContainText(`3/3After step 2, ${b}`);

  // The printed list says it in words.
  await page.goto(`/planning/work-to?day=${day}&machine=${b}`);
  const { text } = await downloadPdf(page);
  expect(text).toContain(`Work-to list ${b}`);
  expect(text).toContain("Step 2/3, current step");
});

test("the tablet says which step the machine has, and when it is its turn", async ({
  page,
  request,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  const { woNo, machines, ops } = await threeStepJob(request);
  const [a, b] = machines as [string, string, string];

  await page.goto(`/floor?machine=${b}`);
  const job = page
    .getByRole("region", { name: "To run now" })
    .getByRole("button", { name: String(woNo) });
  await expect(job).toContainText(`Step 2 of 3, after step 1, ${a}`);
  // It can still be opened, to get ready for it.
  await job.click();
  const open = page.getByRole("article", { name: `Job ${woNo}` });
  await expect(open).toContainText(`Step 2 of 3, after step 1, ${a}`);
  await expect(
    open.getByRole("region", { name: "Route" }).getByRole("listitem").filter({ hasText: a }),
  ).toContainText("runs before this machine");
  await expect(page.getByRole("heading", { name: "Not its turn yet" })).toBeVisible();
  await open.getByRole("button", { name: "All jobs" }).click();

  await rpc(request, "completeOperation", { operationId: ops[0] });
  await expect(job).toContainText("Step 2 of 3, the current step", CATCH_UP);
});
