import { addDays, businessDaysFromToday, shownDate } from "./dates.ts";
import { dragOver, planSettled } from "./drag.ts";
import { expect, test } from "./fixtures.ts";
import { jobOf, jobOn, planStep } from "./jobs.ts";
import { downloadPdf } from "./pdf-text.ts";
import { cardIn, findUnplanned, jobsIn, laneOf, pickOnCard } from "./plan-board.ts";
import { createTestMachine } from "./print-helpers.ts";
import { contains, press, says } from "./screen.ts";

test.use({ viewport: { width: 1800, height: 1100 } });

test("plans jobs in a machine's lane, asking for the day", async ({ page, rpc }) => {
  test.setTimeout(120_000);
  const machineCode = await createTestMachine(rpc, { description: "ZZ lanes press" });
  const { woNo: first } = await jobOn(rpc, machineCode, "ZZ Lanes", { dueIn: 20 });
  const { woNo: second } = await jobOn(rpc, machineCode, "ZZ Lanes", { dueIn: 20 });
  // The day asked for may be one the line is closed (a weekend, a holiday): the job then goes
  // on the line's next working day, so the day it landed on is read back from the lane.
  const asked = businessDaysFromToday(3);

  // The lanes are the planning page's default layout.
  await page.goto("/planning");
  await expect(page.getByRole("radio", { name: "Lanes" })).toHaveAttribute("aria-checked", "true");
  const lane = laneOf(page, machineCode);
  await expect(lane).toBeVisible();
  await expect(lane.getByText("Nothing planned. Drop a job here.")).toBeVisible();

  // Dropped in the lane: the day is asked for.
  await planSettled(page);
  await dragOver(await findUnplanned(page, first), lane, `the end of ${machineCode}'s lane`, 24);
  const dialog = page.getByRole("dialog", { name: `Plan job ${first} on ${machineCode}` });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Day").fill(asked);
  await press(dialog, /^Plan on /);
  await expect(page.getByText(`Job ${first} planned on ${machineCode}`)).toBeVisible();
  await expect.poll(() => jobsIn(lane)).toEqual([String(first)]);
  // Read the day once the board holds the server's plan, not the move it showed at once.
  await planSettled(page);
  const days = lane.locator("[data-lane-day]");
  await expect(days).toHaveCount(1);
  const day = await days.getAttribute("data-lane-day");
  if (!day || day < asked)
    throw new Error(`job ${first} landed on ${day}, not on or after ${asked}`);
  // Two days on from it: if that day is closed too, the job only moves later still.
  const later = addDays(day, 2);

  // Dropped on a card: its day is suggested, and it runs before that card.
  const unplanned = await findUnplanned(page, second);
  await planSettled(page);
  await dragOver(
    unplanned,
    cardIn(lane, machineCode, first),
    `${machineCode}'s lane, before another job`,
    24,
  );
  const again = page.getByRole("dialog", { name: `Plan job ${second} on ${machineCode}` });
  await expect(again.getByLabel("Day")).toHaveValue(shownDate(day));
  await press(again, /^Plan on /);
  await expect.poll(() => jobsIn(lane)).toEqual([String(second), String(first)]);

  // A card's menu changes its day; the lane stays in day order.
  await pickOnCard(page, machineCode, second, "Change day…");
  const change = page.getByRole("dialog", { name: `Plan job ${second} on ${machineCode}` });
  await change.getByLabel("Day").fill(later);
  await press(change, /^Plan on /);
  await expect.poll(() => jobsIn(lane)).toEqual([String(first), String(second)]);
  await expect(days).toHaveCount(2);

  // A lane grows with its cards rather than scrolling inside itself.
  const laneScrolls = await lane.evaluate(
    (el) =>
      getComputedStyle(el).maxHeight !== "none" ||
      [el, ...el.querySelectorAll("*")].some((node) =>
        /auto|scroll/.test(getComputedStyle(node).overflowY),
      ),
  );
  expect(laneScrolls).toBe(false);

  // Saved: the plan survives a reload, and the calendar shows the same.
  await page.reload();
  await expect
    .poll(() => jobsIn(laneOf(page, machineCode)))
    .toEqual([String(first), String(second)]);
  await page.getByRole("radio", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/layout=calendar/);
  await expect(page.getByRole("heading", { name: /^Week of / })).toBeVisible();
});

test("says which later steps a move takes with it, and undoes it", async ({ page, rpc }) => {
  test.setTimeout(120_000);
  const first = await createTestMachine(rpc, { description: "ZZ first press" });
  const second = await createTestMachine(rpc, { description: "ZZ second press" });
  const { woNo } = await jobOn(rpc, first, "ZZ Lanes", { dueIn: 20 });
  await rpc.addJobOperation({ woNo, seq: 20, machineCode: second });
  const { operations, dueOn } = await jobOf(rpc, woNo);
  const planned = async () => (await jobOf(rpc, woNo)).operations.map((o) => o.plannedOn);
  for (const [i, op] of operations.entries()) {
    await planStep(rpc, op.id, businessDaysFromToday(3 + i), false);
  }
  const before = await planned();

  await page.goto("/planning");
  await pickOnCard(page, first, woNo, "Change day…");
  const dialog = page.getByRole("dialog", { name: `Plan job ${woNo} on ${first}` });
  // On the day it is due, its second step can only run after: said in the dialog.
  await dialog.getByLabel("Day").fill(dueOn);
  const also = dialog.getByRole("note", { name: "Later steps that move too" });
  await says(also, second, "after it is due");
  await press(dialog, /^Plan on /);
  const said = page.getByText(`Job ${woNo} planned on ${first}`);
  await expect(said).toBeVisible();
  await expect.poll(planned).not.toEqual(before);

  await press(page, "Undo");
  await expect(page.getByText("2 steps are back where they were")).toBeVisible();
  expect(await planned()).toEqual(before);
});

test("prints overdue jobs first on today's work-to list", async ({ page, rpc }) => {
  test.setTimeout(120_000);
  const machineCode = await createTestMachine(rpc, { description: "ZZ overdue press" });
  const overdue = businessDaysFromToday(-10);
  const { woNo: late, operationId } = await jobOn(rpc, machineCode, "ZZ Lanes", { dueIn: 20 });
  await rpc.planOperation({ operationId, plannedOn: overdue });
  await page.goto(`/planning/work-to?machine=${machineCode}`);
  const { text } = await downloadPdf(page);
  contains(text, String(late), "Overdue: planned");
});
