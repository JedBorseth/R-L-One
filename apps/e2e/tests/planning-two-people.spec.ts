import type { Page } from "@playwright/test";
import { addDays, businessDaysFromToday, shownDate as shown } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { createTestMachine, newJob, testCode } from "./print-helpers.ts";

/**
 * Planning while somebody else works in the app: what comes in while a form is open is shown and
 * never moved or written over, and a machine's day is moved, and put back, in a few clicks. The
 * colleague is the same user over the API. Made-up ZZ data only.
 */
test.use({ viewport: { width: 1440, height: 900 } });

/** Without Neon Realtime a screen asks every ten seconds whether anything changed. */
const CATCH_UP = { timeout: 30_000 };

interface Step {
  readonly id: number;
  readonly machineCode: string;
  readonly plannedOn: string | null;
  readonly setupMinutes: number;
}

const stepOf = async (rpc: Rpc, woNo: number) => (await rpc.getWorksOrder({ woNo })).operations[0]!;

/** Two machines for the same work, with setups of their own. */
async function twoMachines(rpc: Rpc) {
  const operationCode = testCode();
  await rpc.upsertReferenceCode({
    kind: "operation_code",
    code: operationCode,
    description: `ZZ Printing ${operationCode}`,
  });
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

/**
 * A job with one step, planned on `machineCode` on `on`, or the next day it is open. The day it
 * landed on is read back: other days in a test are counted from that one, a week apart, so no
 * weekend or holiday brings two of them together.
 */
async function plannedJob(rpc: Rpc, machineCode: string, on = businessDaysFromToday(3)) {
  const { woNo } = await newJob(rpc);
  const { id: operationId } = await stepOf(rpc, woNo);
  await rpc.updateJobOperation({ operationId, machineCode });
  await rpc.planOperation({ operationId, plannedOn: on });
  const { plannedOn } = await stepOf(rpc, woNo);
  return { woNo, operationId, plannedOn: plannedOn! };
}

const lane = (page: Page, machineCode: string) =>
  page.locator(`section[data-lane="${machineCode}"]`);

const card = (page: Page, machineCode: string, woNo: number) =>
  lane(page, machineCode).getByRole("button", {
    name: `Job ${woNo} on ${machineCode}`,
    exact: false,
  });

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
  await lane(page, down)
    .getByRole("button", { name: `Move ${down}'s steps on ${shown(first.plannedOn)}` })
    .click();
  const dialog = page.getByRole("dialog", { name: "Move steps" });
  const tick = (woNo: number) => dialog.getByRole("checkbox", { name: `Tick job ${woNo} step` });
  await expect(tick(first.woNo)).toBeChecked();
  await expect(tick(second.woNo)).toBeChecked();
  // That day only: the job days later is not listed.
  await expect(tick(later.woNo)).toHaveCount(0);

  // A colleague plans one more there meanwhile: shown as new, and not ticked.
  const arrived = await plannedJob(rpc, down, first.plannedOn);
  await expect(tick(arrived.woNo)).not.toBeChecked(CATCH_UP);
  await expect(
    dialog
      .getByRole("row")
      .filter({ hasText: String(arrived.woNo) })
      .getByText("New"),
  ).toBeVisible();

  await dialog.getByLabel("Move to machine").click();
  await page.getByRole("option", { name: new RegExp(`^${spare} `) }).click();
  await dialog.getByRole("button", { name: "Move 2 steps" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card(page, spare, first.woNo)).toBeVisible(CATCH_UP);
  await expect(card(page, spare, second.woNo)).toBeVisible();
  await expect(card(page, down, arrived.woNo)).toBeVisible();
  await expect(card(page, down, later.woNo)).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("2 steps are back where they were")).toBeVisible();
  await expect(card(page, down, first.woNo)).toBeVisible(CATCH_UP);
  expect(await stepOf(rpc, first.woNo)).toMatchObject({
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
  const openStep = async () => {
    await page.getByRole("button", { name: `Change step 10 (${down})` }).click();
    await page.getByRole("menuitem", { name: /^Edit step/ }).click();
    return page.getByRole("dialog", { name: "Edit step 10" });
  };
  const dialog = await openStep();
  await dialog.getByLabel("Setup (min)").fill("47");
  await rpc.updateJobOperation({ operationId, machineCode: spare });
  const notice = dialog.getByRole("alert").filter({ hasText: "Someone else moved this step" });
  await expect(notice).toContainText(`from ${down} to ${spare}`, CATCH_UP);
  await expect(dialog.getByRole("button", { name: "Save step" })).toHaveCount(0);
  expect((await stepOf(rpc, woNo)).setupMinutes).toBe(45);

  // Meant for that one too: it is said, then saved there.
  await notice.getByRole("button", { name: `Use what I typed on ${spare}` }).click();
  await expect(dialog.getByLabel("Setup (min)")).toHaveValue("47");
  await dialog.getByRole("button", { name: "Save step" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await stepOf(rpc, woNo)).toMatchObject({ machineCode: spare, setupMinutes: 47 });
});

test("job notes and a day two people change at once are asked about, not written over", async ({
  page,
  rpc,
}) => {
  test.slow();
  const { down } = await twoMachines(rpc);
  const { woNo, operationId, plannedOn } = await plannedJob(rpc, down);
  const notes = async () => (await rpc.getWorksOrder({ woNo })).jobNotes;

  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit job" }).click();
  const edit = page.getByRole("dialog", { name: "Edit job" });
  await edit.getByLabel("Job notes").fill("ZZ mine");
  await rpc.updateWorksOrder({ woNo, jobNotes: "ZZ theirs" });
  const clash = edit.getByRole("alert").filter({ hasText: "Someone else saved this" });
  await expect(clash).toContainText("Job notes: theirs is ZZ theirs", CATCH_UP);
  await clash.getByRole("button", { name: "Use theirs" }).click();
  await expect(edit.getByLabel("Job notes")).toHaveValue("ZZ theirs");
  await edit.getByLabel("Job notes").fill("ZZ theirs, and mine");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);
  expect(await notes()).toBe("ZZ theirs, and mine");

  await page.goto("/planning");
  await card(page, down, woNo).hover();
  await lane(page, down)
    .getByRole("button", { name: `Actions: job ${woNo}` })
    .click();
  await page.getByRole("menuitem", { name: "Change day…" }).click();
  const dialog = page.getByRole("dialog", { name: `Plan job ${woNo} on ${down}` });
  await dialog.getByLabel("Day", { exact: true }).fill(addDays(plannedOn, 14));
  await rpc.planOperation({ operationId, plannedOn: addDays(plannedOn, 7) });
  const theirs = (await stepOf(rpc, woNo)).plannedOn!;
  expect(theirs).not.toBe(plannedOn);
  const moved = dialog.getByRole("alert").filter({ hasText: "Someone else moved this step" });
  await expect(moved).toContainText(shown(theirs), CATCH_UP);
  await expect(dialog.getByRole("button", { name: /^Plan on/ })).toBeDisabled();
  await moved.getByRole("button", { name: "Leave it there" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stepOf(rpc, woNo)).plannedOn).toBe(theirs);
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
  await card(page, down, rush.woNo).hover();
  await lane(page, down)
    .getByRole("button", { name: `Actions: job ${rush.woNo}` })
    .click();
  await page.getByRole("menuitem", { name: "Run first" }).click();
  await expect(page.getByText(`Job ${rush.woNo} planned on ${down}`)).toBeVisible();
  const order = async () => {
    const { operations } = await rpc.machineSchedule({
      machineCode: down,
      from: first.plannedOn,
      to: first.plannedOn,
    });
    return operations.map((o) => o.woNo);
  };
  await expect.poll(order).toEqual([rush.woNo, first.woNo]);

  const monday = new Date(`${first.plannedOn}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  await page.goto(`/planning?layout=calendar&all=true&week=${monday.toISOString().slice(0, 10)}`);
  const board = page.locator('[data-scroll-x="planning-board"]');
  const friday = board.getByRole("columnheader", { name: /^Fri/ });
  await expect(friday).toBeVisible();
  await board.locator(`tr[data-machine="${down}"]`).scrollIntoViewIfNeeded();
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
  await card(page, down, woNo).hover();
  await lane(page, down)
    .getByRole("button", { name: `Actions: job ${woNo}` })
    .click();
  await page.getByRole("menuitem", { name: "Change day…" }).click();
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
  await expect.poll(async () => shown((await stepOf(rpc, woNo)).plannedOn!)).toBe(said);
});
