import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { jobOf, planToday } from "./jobs.ts";
import { downloadPdf } from "./pdf-text.ts";
import { CATCH_UP, cardIn, rowOf } from "./plan-board.ts";
import { createTestMachine, newJob } from "./print-helpers.ts";
import { contains, press } from "./screen.ts";
import { toRun } from "./tablet.ts";

/**
 * A job of several steps shows on every machine it runs on: each place says which step it is and
 * whether it is the one to run now, and moves on by itself when the step before it is finished.
 */
test.use({ viewport: { width: 1600, height: 1000 } });

/** A job over three made-up machines, every step planned for today. */
async function threeStepJob(rpc: Rpc) {
  const { woNo, machineCode } = await newJob(rpc);
  const machines = [machineCode];
  for (const seq of [20, 30]) {
    const next = await createTestMachine(rpc, { description: "ZZ step machine" });
    await rpc.addJobOperation({ woNo, seq, machineCode: next });
    machines.push(next);
  }
  const ops = (await jobOf(rpc, woNo)).operations.map((o) => o.id);
  let day = "";
  for (const id of ops) day = await planToday(rpc, id, false);
  return { woNo, machines, ops, day };
}

/** The job's card on a machine's row of the planning board. */
const card = (page: Page, machineCode: string, woNo: number) =>
  cardIn(rowOf(page, machineCode), machineCode, woNo);

test("the planning board marks the current step and moves on when it is finished", async ({
  page,
  rpc,
}) => {
  test.slow();
  const { woNo, machines, ops, day } = await threeStepJob(rpc);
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
  await rpc.completeOperation({ operationId: ops[0] });
  await expect(card(page, b, woNo)).toContainText("2/3Current step", CATCH_UP);
  await expect(card(page, a, woNo)).toHaveCount(0);
  await expect(card(page, c, woNo)).toContainText(`3/3After step 2, ${b}`);

  // The printed list says it in words.
  await page.goto(`/planning/work-to?day=${day}&machine=${b}`);
  const { text } = await downloadPdf(page);
  contains(text, `Work-to list ${b}`, "Step 2/3, current step");
});

test("the tablet says which step the machine has, and when it is its turn", async ({
  page,
  rpc,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 800 });
  const { woNo, machines, ops } = await threeStepJob(rpc);
  const [a, b] = machines as [string, string, string];

  await page.goto(`/floor?machine=${b}`);
  const job = toRun(page).getByRole("button", { name: String(woNo) });
  await expect(job).toContainText(`Step 2 of 3, after step 1, ${a}`);
  // It can still be opened, to get ready for it.
  await job.click();
  const open = page.getByRole("article", { name: `Job ${woNo}` });
  await expect(open).toContainText(`Step 2 of 3, after step 1, ${a}`);
  await expect(
    open.getByRole("region", { name: "Route" }).getByRole("listitem").filter({ hasText: a }),
  ).toContainText("runs before this machine");
  await expect(page.getByRole("heading", { name: "Not its turn yet" })).toBeVisible();
  await press(open, "All jobs");

  await rpc.completeOperation({ operationId: ops[0] });
  await expect(job).toContainText("Step 2 of 3, the current step", CATCH_UP);
});
