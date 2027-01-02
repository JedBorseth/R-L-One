import { addDays, mondayOf, shownDate as shown } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { firstStep, jobOf } from "./jobs.ts";
import { CATCH_UP, laneCard, laneOf, pickOnCard, plannedJob, rowOf } from "./plan-board.ts";
import { createTestMachine, testCode } from "./print-helpers.ts";
import { addCode } from "./records.ts";
import { pickAction, press, rowWith } from "./screen.ts";

/**
 * Planning while somebody else works in the app: what comes in while a form is open is shown and
 * never moved or written over, and a machine's day is moved, and put back, in a few clicks. The
 * colleague is the same user over the API. Made-up ZZ data only.
 */
test.use({ viewport: { width: 1440, height: 900 } });

/** Two machines for the same work, with setups of their own. */
async function twoMachines(rpc: Rpc) {
  const operationCode = testCode();
  await addCode(rpc, "operation_code", operationCode, `ZZ Printing ${operationCode}`);
  const down = await createTestMachine(rpc, {
    description: "ZZ press that is down",
    operationCode,
    setupMinutes: 30,
    runSpeed: 1000,
  });
  const spare = await createTestMachine(rpc, {
    description: "ZZ spare press",
    operationCode,
    setupMinutes: 45,
    runSpeed: 1000,
  });
  return { down, spare };
}

test("a machine down for a day: its steps move in a few clicks, what comes in stays, and Undo puts them back", async ({
  page,
  rpc,
}) => {
  test.slow();
  const { down, spare } = await twoMachines(rpc);
  const first = await plannedJob(rpc, down);
  const second = await plannedJob(rpc, down, first.plannedOn);
  const later = await plannedJob(rpc, down, addDays(first.plannedOn, 7));

  await page.goto("/planning");
  await press(laneOf(page, down), `Move ${down}'s steps on ${shown(first.plannedOn)}`);
  const dialog = page.getByRole("dialog", { name: "Move steps" });
  const tick = (woNo: number) => dialog.getByRole("checkbox", { name: `Tick job ${woNo} step` });
  await expect(tick(first.woNo)).toBeChecked();
  await expect(tick(second.woNo)).toBeChecked();
  // That day only: the job days later is not listed.
  await expect(tick(later.woNo)).toHaveCount(0);

  // A colleague plans one more there meanwhile: shown as new, and not ticked.
  const arrived = await plannedJob(rpc, down, first.plannedOn);
  await expect(tick(arrived.woNo)).not.toBeChecked(CATCH_UP);
  await expect(rowWith(dialog, String(arrived.woNo)).getByText("New")).toBeVisible();

  await dialog.getByLabel("Move to machine").click();
  await page.getByRole("option", { name: new RegExp(`^${spare} `) }).click();
  await press(dialog, "Move 2 steps");
  await expect(dialog).toHaveCount(0);
  await expect(laneCard(page, spare, first.woNo)).toBeVisible(CATCH_UP);
  await expect(laneCard(page, spare, second.woNo)).toBeVisible();
  await expect(laneCard(page, down, arrived.woNo)).toBeVisible();
  await expect(laneCard(page, down, later.woNo)).toBeVisible();

  await press(page, "Undo");
  await expect(page.getByText("2 steps are back where they were")).toBeVisible();
  await expect(laneCard(page, down, first.woNo)).toBeVisible(CATCH_UP);
  expect(await firstStep(rpc, first.woNo)).toMatchObject({
    machineCode: down,
    plannedOn: first.plannedOn,
    setupMinutes: 30,
  });
});

test("a setup typed for one machine is not saved on the one a colleague moved the step to", async ({
  page,
  rpc,
}) => {
  test.slow();
  const { down, spare } = await twoMachines(rpc);
  const { woNo, operationId } = await plannedJob(rpc, down);

  await page.goto(`/production/${woNo}`);
  await pickAction(page, `Change step 10 (${down})`, /^Edit step/);
  const dialog = page.getByRole("dialog", { name: "Edit step 10" });
  await dialog.getByLabel("Setup (min)").fill("47");
  await rpc.updateJobOperation({ operationId, machineCode: spare });
  const notice = dialog.getByRole("alert").filter({ hasText: "Someone else moved this step" });
  await expect(notice).toContainText(`from ${down} to ${spare}`, CATCH_UP);
  await expect(dialog.getByRole("button", { name: "Save step" })).toHaveCount(0);
  expect((await firstStep(rpc, woNo)).setupMinutes).toBe(45);

  // Meant for that one too: it is said, then saved there.
  await press(notice, `Use what I typed on ${spare}`);
  await expect(dialog.getByLabel("Setup (min)")).toHaveValue("47");
  await press(dialog, "Save step");
  await expect(dialog).toHaveCount(0);
  expect(await firstStep(rpc, woNo)).toMatchObject({ machineCode: spare, setupMinutes: 47 });
});

test("job notes and a day two people change at once are asked about, not written over", async ({
  page,
  rpc,
}) => {
  test.slow();
  const { down } = await twoMachines(rpc);
  const { woNo, operationId, plannedOn } = await plannedJob(rpc, down);
  const notes = async () => (await jobOf(rpc, woNo)).jobNotes;

  await page.goto(`/production/${woNo}`);
  await pickAction(page, "More actions", "Edit job");
  const edit = page.getByRole("dialog", { name: "Edit job" });
  await edit.getByLabel("Job notes").fill("ZZ mine");
  await rpc.updateWorksOrder({ woNo, jobNotes: "ZZ theirs" });
  const clash = edit.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(clash).toContainText("Job notes: theirs is ZZ theirs", CATCH_UP);
  await press(clash, "Use theirs");
  await expect(edit.getByLabel("Job notes")).toHaveValue("ZZ theirs");
  await edit.getByLabel("Job notes").fill("ZZ theirs, and mine");
  await press(edit, "Save", { exact: true });
  await expect(edit).toHaveCount(0);
  expect(await notes()).toBe("ZZ theirs, and mine");

  await page.goto("/planning");
  await pickOnCard(page, down, woNo, "Change day…");
  const dialog = page.getByRole("dialog", { name: `Plan job ${woNo} on ${down}` });
  await dialog.getByLabel("Day", { exact: true }).fill(addDays(plannedOn, 14));
  await rpc.planOperation({ operationId, plannedOn: addDays(plannedOn, 7) });
  const theirs = (await firstStep(rpc, woNo)).plannedOn!;
  expect(theirs).not.toBe(plannedOn);
  const moved = dialog.getByRole("alert").filter({ hasText: "Someone else moved this step" });
  await expect(moved).toContainText(shown(theirs), CATCH_UP);
  await expect(dialog.getByRole("button", { name: /^Plan on/ })).toBeDisabled();
  await press(moved, "Leave it there");
  await expect(dialog).toHaveCount(0);
  expect((await firstStep(rpc, woNo)).plannedOn).toBe(theirs);
});

test("a job is put first on its day, and the week shows every working day with its headings", async ({
  page,
  rpc,
}) => {
  test.slow();
  const { down } = await twoMachines(rpc);
  const first = await plannedJob(rpc, down);
  const rush = await plannedJob(rpc, down, first.plannedOn);
  await page.goto("/planning");
  await pickOnCard(page, down, rush.woNo, "Run first");
  await expect(page.getByText(`Job ${rush.woNo} planned on ${down}`)).toBeVisible();
  const { plannedOn: day } = first;
  const order = async () =>
    (await rpc.machineSchedule({ machineCode: down, from: day, to: day })).operations.map(
      (o) => o.woNo,
    );
  await expect.poll(order).toEqual([rush.woNo, first.woNo]);

  await page.goto(`/planning?layout=calendar&all=true&week=${mondayOf(first.plannedOn)}`);
  const board = page.locator('[data-scroll-x="planning-board"]');
  const friday = board.getByRole("columnheader", { name: /^Fri/ });
  await expect(friday).toBeVisible();
  await rowOf(page, down).scrollIntoViewIfNeeded();
  await expect(friday).toBeInViewport({ ratio: 0.99 });
  const box = (await board.boundingBox())!;
  const heading = (await friday.boundingBox())!;
  expect(heading.x + heading.width).toBeLessThanOrEqual(box.x + box.width + 1);

  await page.getByRole("radio", { name: "Hours" }).click();
  await expect(page.locator(`tr[data-hours-line="${down}"]`)).toContainText("0 of 2 done");
});

test("a closed day says where the job goes before it is planned there", async ({ page, rpc }) => {
  const { down } = await twoMachines(rpc);
  const { woNo, plannedOn } = await plannedJob(rpc, down);
  const closed = addDays(plannedOn, 7);
  await rpc.setCalendarDay({
    machineCode: down,
    day: closed,
    hours: 0,
    dayClass: "closed",
    note: "ZZ closed",
  });

  await page.goto("/planning");
  await pickOnCard(page, down, woNo, "Change day…");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Day", { exact: true }).fill(closed);
  await expect(
    dialog.getByText(new RegExp(`is closed on \\w+ ${shown(closed)}: the job goes to`)),
  ).toBeVisible();
  const plan = dialog.getByRole("button", { name: /^Plan on/ });
  await expect(plan).not.toContainText(shown(closed));
  const said = (await plan.textContent())!.slice(-8);
  await plan.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => shown((await firstStep(rpc, woNo)).plannedOn!)).toBe(said);
});
