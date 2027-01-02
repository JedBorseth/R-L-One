import type { Page } from "@playwright/test";
import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { jobOf, jobToBook, planStep } from "./jobs.ts";
import { CATCH_UP, rowOf } from "./plan-board.ts";
import { createTestMachine } from "./print-helpers.ts";
import { press, says } from "./screen.ts";

/**
 * A step's Planned cell on the job page opens a small calendar: pick or type a day, and the
 * planning board has it at once (and the other way round). A later step planned before the new
 * day is moved only when the planner says so; Open in Planning goes to the step's machine and
 * day with the job picked out.
 */
test.use({ viewport: { width: 1600, height: 1000 } });

/** A job of two steps on made-up machines: step 1 not planned, step 2 two weeks out. */
async function twoStepJob(rpc: Rpc) {
  const { woNo, machineCode, operationId: first } = await jobToBook(rpc);
  const second = await createTestMachine(rpc, { description: "ZZ second machine" });
  const { id: last } = await rpc.addJobOperation({ woNo, seq: 20, machineCode: second });
  const secondOn = await planStep(rpc, last, businessDaysFromToday(14), false);
  return { woNo, machineCode, second, first, last, secondOn };
}

/** When the job's two steps are planned. */
const plannedDays = async (rpc: Rpc, woNo: number) =>
  (await jobOf(rpc, woNo)).operations.map((step) => step.plannedOn!) as [string, string];

/** Step 10's Planned cell on the job page, which says when it is planned. */
const stepOne = (page: Page, machineCode: string, when: string) =>
  page
    .getByRole("table", { name: "Job status" })
    .getByRole("button", { name: `Planned date for step 10 (${machineCode}): ${when}` });

test("plan a step from the job page, move the later step when asked, and open it in Planning", async ({
  page,
  rpc,
}) => {
  test.slow();
  const job = await twoStepJob(rpc);
  await page.goto(`/production/${job.woNo}`);

  await stepOne(page, job.machineCode, "No date yet").click();

  // Typed a week after step 2: past the due date, and step 2 would run first.
  const wanted = addDays(job.secondOn, 7);
  const picker = page.getByRole("dialog");
  await picker.getByPlaceholder("MM/DD/YY").fill(shownDate(wanted));
  await says(picker.getByRole("list", { name: "Warnings" }), "That is after the job is due");
  await press(picker, "Save", { exact: true });
  const ask = picker.getByRole("alertdialog", { name: "Move later steps?" });
  await expect(ask).toContainText(`step 20 (${job.second}, ${shownDate(job.secondOn)})`);
  await press(ask, "Move later steps");
  await expect(page.getByText(`Step 10 planned on ${job.machineCode}`)).toBeVisible();

  const [first, last] = await plannedDays(rpc, job.woNo);
  expect(first).not.toBeNull();
  expect(first >= wanted).toBe(true);
  expect(last > first).toBe(true);
  await expect(stepOne(page, job.machineCode, shownDate(first))).toBeVisible();

  // Open in Planning: the step's machine and day, the job picked out.
  await press(page.getByRole("table", { name: "Job status" }), /Planned date for step 10/);
  await page.getByRole("dialog").getByRole("link", { name: "Open in Planning" }).click();
  await expect(page).toHaveURL(new RegExp(`/planning\\?.*job=${job.woNo}`));
  await expect(page.getByRole("status", { name: "Job picked out" })).toContainText(
    `Job ${job.woNo} is picked out on ${job.machineCode}, ${shownDate(first)}`,
  );
  const focused = rowOf(page, job.machineCode).locator("td[data-focused]");
  await expect(focused).toHaveAttribute("data-day", first);
  await expect(focused.locator("[data-highlighted]")).toContainText(String(job.woNo));

  // Planned somewhere else (the board), the job page follows; then clear it from the job.
  await page.goto(`/production/${job.woNo}`);
  const movedOn = await planStep(rpc, job.first, businessDaysFromToday(3), false);
  const replanned = stepOne(page, job.machineCode, shownDate(movedOn));
  await expect(replanned).toBeVisible(CATCH_UP);
  await replanned.click();
  await press(page.getByRole("dialog"), "Clear date");
  await expect(stepOne(page, job.machineCode, "No date yet")).toBeVisible();
});

test("only this step: the later step keeps its day", async ({ page, rpc }) => {
  const job = await twoStepJob(rpc);
  await page.goto(`/production/${job.woNo}`);
  await press(page.getByRole("table", { name: "Job status" }), /Planned date for step 10/);
  const picker = page.getByRole("dialog");
  await picker.getByPlaceholder("MM/DD/YY").fill(shownDate(addDays(job.secondOn, 7)));
  await press(picker, "Save", { exact: true });
  await press(picker.getByRole("alertdialog", { name: "Move later steps?" }), "Only this step");
  await expect(page.getByText(`Step 10 planned on ${job.machineCode}`)).toBeVisible();
  expect((await plannedDays(rpc, job.woNo))[1]).toBe(job.secondOn);
});

test.describe("on a laptop screen", () => {
  test.use({ viewport: { width: 1600, height: 700 } });

  // The calendar is taller than the room above or below the step. It used to run off the
  // screen, Save with it, and a button off the screen can't be pressed.
  test("the calendar scrolls to its buttons where it doesn't fit", async ({ page, rpc }) => {
    const job = await twoStepJob(rpc);
    await page.goto(`/production/${job.woNo}`);
    await press(page.getByRole("table", { name: "Job status" }), /Planned date for step 10/);
    const picker = page.getByRole("dialog");
    await picker.getByPlaceholder("MM/DD/YY").fill(shownDate(addDays(job.secondOn, 7)));
    // A notice that loads above pushes the step off the screen: the calendar stays on it.
    await page.getByRole("table", { name: "Job status" }).evaluate((table) => {
      const notice = document.createElement("div");
      notice.style.height = "400px";
      table.before(notice);
    });
    await press(picker, "Save", { exact: true });
    await expect(picker.getByRole("alertdialog", { name: "Move later steps?" })).toBeVisible();
  });
});

test("staff who can't plan see the date as a link, not a calendar", async ({ rpc, pageAs }) => {
  const job = await twoStepJob(rpc);
  const page = await pageAs(["readonly"]);
  await page.goto(`/production/${job.woNo}`);
  const steps = page.getByRole("table", { name: "Job status" });
  await expect(steps.getByRole("link", { name: "Step 20 on the planning board" })).toBeVisible();
  await expect(steps.getByRole("button", { name: /Planned date for step/ })).toHaveCount(0);
  await page.context().close();
});
