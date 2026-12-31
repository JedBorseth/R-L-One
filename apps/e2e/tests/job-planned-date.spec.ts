import { type APIRequestContext, expect, test } from "@playwright/test";
import { pageAs, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, shownDate } from "./dates.ts";
import { createTestMachine, newJob, rpc } from "./print-helpers.ts";

/**
 * A step's Planned cell on the job page opens a small calendar: pick or type a day, and the
 * planning board has it at once (and the other way round). A later step planned before the new
 * day is moved only when the planner says so; Open in Planning goes to the step's machine and
 * day with the job picked out.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });

/** Without Neon Realtime a screen asks every ten seconds whether anything changed. */
const CATCH_UP = { timeout: 30_000 };

interface Op {
  readonly id: number;
  readonly seq: number;
  readonly plannedOn: string | null;
}

const stepsOf = async (request: APIRequestContext, woNo: number) =>
  (await rpc<{ operations: ReadonlyArray<Op> }>(request, "getWorksOrder", { woNo })).operations;

/** A job of two steps on made-up machines: step 1 not planned, step 2 two weeks out. */
async function twoStepJob(request: APIRequestContext) {
  const { woNo, machineCode } = await newJob(request);
  const second = await createTestMachine(request, { description: "ZZ second machine" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: second });
  const [first, last] = (await stepsOf(request, woNo)) as [Op, Op];
  const planned = await rpc<ReadonlyArray<Op>>(request, "planOperation", {
    operationId: last.id,
    plannedOn: businessDaysFromToday(14),
    pushLater: false,
  });
  const secondOn = planned.find((o) => o.id === last.id)?.plannedOn;
  if (!secondOn) throw new Error("step 2 was not planned");
  return { woNo, machineCode, second, first: first.id, last: last.id, secondOn };
}

const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

test("plan a step from the job page, move the later step when asked, and open it in Planning", async ({
  page,
  request,
}) => {
  test.slow();
  const job = await twoStepJob(request);
  await page.goto(`/production/${job.woNo}`);

  const steps = page.getByRole("table", { name: "Job status" });
  const step1 = steps.getByRole("button", {
    name: `Planned date for step 10 (${job.machineCode}): No date yet`,
  });
  await step1.click();

  // Typed a week after step 2: past the due date, and step 2 would run first.
  const wanted = addDays(job.secondOn, 7);
  const picker = page.getByRole("dialog");
  await picker.getByPlaceholder("MM/DD/YY").fill(shownDate(wanted));
  await expect(picker.getByRole("list", { name: "Warnings" })).toContainText(
    "That is after the job is due",
  );
  await picker.getByRole("button", { name: "Save", exact: true }).click();
  const ask = picker.getByRole("alertdialog", { name: "Move later steps?" });
  await expect(ask).toContainText(`step 20 (${job.second}, ${shownDate(job.secondOn)})`);
  await ask.getByRole("button", { name: "Move later steps" }).click();
  await expect(page.getByText(`Step 10 planned on ${job.machineCode}`)).toBeVisible();

  const [first, last] = (await stepsOf(request, job.woNo)) as [Op, Op];
  expect(first.plannedOn).not.toBeNull();
  expect(first.plannedOn! >= wanted).toBe(true);
  expect(last.plannedOn! > first.plannedOn!).toBe(true);
  await expect(
    steps.getByRole("button", {
      name: `Planned date for step 10 (${job.machineCode}): ${shownDate(first.plannedOn!)}`,
    }),
  ).toBeVisible();

  // Open in Planning: the step's machine and day, the job picked out.
  await steps.getByRole("button", { name: /Planned date for step 10/ }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Open in Planning" }).click();
  await expect(page).toHaveURL(new RegExp(`/planning\\?.*job=${job.woNo}`));
  await expect(page.getByRole("status", { name: "Job picked out" })).toContainText(
    `Job ${job.woNo} is picked out on ${job.machineCode}, ${shownDate(first.plannedOn!)}`,
  );
  const focused = page.locator(`tr[data-machine="${job.machineCode}"] td[data-focused]`);
  await expect(focused).toHaveAttribute("data-day", first.plannedOn!);
  await expect(focused.locator("[data-highlighted]")).toContainText(String(job.woNo));

  // Planned somewhere else (the board), the job page follows; then clear it from the job.
  await page.goto(`/production/${job.woNo}`);
  const moved = await rpc<ReadonlyArray<Op>>(request, "planOperation", {
    operationId: job.first,
    plannedOn: businessDaysFromToday(3),
    pushLater: false,
  });
  const movedOn = moved.find((o) => o.id === job.first)?.plannedOn ?? "";
  const replanned = steps.getByRole("button", {
    name: `Planned date for step 10 (${job.machineCode}): ${shownDate(movedOn)}`,
  });
  await expect(replanned).toBeVisible(CATCH_UP);
  await replanned.click();
  await page.getByRole("dialog").getByRole("button", { name: "Clear date" }).click();
  await expect(
    steps.getByRole("button", {
      name: `Planned date for step 10 (${job.machineCode}): No date yet`,
    }),
  ).toBeVisible();
});

test("only this step: the later step keeps its day", async ({ page, request }) => {
  const job = await twoStepJob(request);
  await page.goto(`/production/${job.woNo}`);
  await page
    .getByRole("table", { name: "Job status" })
    .getByRole("button", { name: /Planned date for step 10/ })
    .click();
  const picker = page.getByRole("dialog");
  await picker.getByPlaceholder("MM/DD/YY").fill(shownDate(addDays(job.secondOn, 7)));
  await picker.getByRole("button", { name: "Save", exact: true }).click();
  await picker
    .getByRole("alertdialog", { name: "Move later steps?" })
    .getByRole("button", { name: "Only this step" })
    .click();
  await expect(page.getByText(`Step 10 planned on ${job.machineCode}`)).toBeVisible();
  const [, last] = (await stepsOf(request, job.woNo)) as [Op, Op];
  expect(last.plannedOn).toBe(job.secondOn);
});

test.describe("on a laptop screen", () => {
  test.use({ viewport: { width: 1600, height: 700 } });

  // The calendar is taller than the room above or below the step. It used to run off the
  // screen, Save with it, and a button off the screen can't be pressed.
  test("the calendar scrolls to its buttons where it doesn't fit", async ({ page, request }) => {
    const job = await twoStepJob(request);
    await page.goto(`/production/${job.woNo}`);
    await page
      .getByRole("table", { name: "Job status" })
      .getByRole("button", { name: /Planned date for step 10/ })
      .click();
    const picker = page.getByRole("dialog");
    await picker.getByPlaceholder("MM/DD/YY").fill(shownDate(addDays(job.secondOn, 7)));
    // A notice that loads above pushes the step off the screen: the calendar stays on it.
    await page.getByRole("table", { name: "Job status" }).evaluate((table) => {
      const notice = document.createElement("div");
      notice.style.height = "400px";
      table.before(notice);
    });
    await picker.getByRole("button", { name: "Save", exact: true }).click();
    await expect(picker.getByRole("alertdialog", { name: "Move later steps?" })).toBeVisible();
  });
});

test("staff who can't plan see the date as a link, not a calendar", async ({
  browser,
  request,
}) => {
  const job = await twoStepJob(request);
  const page = await pageAs(browser, ["readonly"]);
  await page.goto(`/production/${job.woNo}`);
  const steps = page.getByRole("table", { name: "Job status" });
  await expect(steps.getByRole("link", { name: "Step 20 on the planning board" })).toBeVisible();
  await expect(steps.getByRole("button", { name: /Planned date for step/ })).toHaveCount(0);
  await page.context().close();
});
