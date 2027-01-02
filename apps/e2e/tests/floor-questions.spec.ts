import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { fillMoment } from "./dates.ts";
import { createTestMachine, newJob, rpc } from "./print-helpers.ts";

/**
 * What the machine's tablet asks before it books something that can't be right: a count past
 * what came, a clock nobody stopped, and a run another screen ended. At the size of the tablets
 * on the floor. Every record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1180, height: 820 }, hasTouch: true });
test.describe.configure({ timeout: 120_000 });

interface Job {
  readonly operations: ReadonlyArray<{ readonly id: number; readonly machineCode: string }>;
  readonly bookings: ReadonlyArray<{
    readonly goodQty: number;
    readonly setupHours: number;
    readonly notes: string;
  }>;
}
const jobOf = (request: APIRequestContext, woNo: number) =>
  rpc<Job>(request, "getWorksOrder", { woNo });

/** A job for 1,000 over two machines, with an operator and a running clock on one of them. */
async function onTheClock(
  request: APIRequestContext,
  { kind, second = false }: { readonly kind: "setup" | "run"; readonly second?: boolean },
) {
  const job = await newJob(request);
  const next = await createTestMachine(request, { description: "ZZ test gluer" });
  await rpc(request, "addJobOperation", { woNo: job.woNo, seq: 20, machineCode: next });
  const operatorCode = `ZZOP${job.code.slice(-4)}`;
  const operator = `ZZ Operator ${job.code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operator,
  });
  const { operations } = await jobOf(request, job.woNo);
  const [first, last] = operations;
  if (second) {
    await rpc(request, "bookProduction", {
      operationId: first!.id,
      goodQty: 46,
      operatorCode,
      completeOperation: true,
    });
  }
  const step = second ? last! : first!;
  const timer = await rpc<{ id: number }>(request, "startTimer", {
    machineCode: step.machineCode,
    operationId: step.id,
    kind,
    operatorCode,
  });
  return { ...job, first: first!, step, timer, operator, operatorCode };
}

const openTablet = (page: Page, machineCode: string) => page.goto(`/floor?machine=${machineCode}`);

test("a count above what came from the machine before is asked about, and booked with a reason", async ({
  page,
  request,
}) => {
  const { woNo, first, step } = await onTheClock(request, { kind: "run", second: true });
  await openTablet(page, step.machineCode);
  await page.getByRole("button", { name: "Stop" }).click();
  const dialog = page.getByRole("dialog");
  // What came is offered once the route is read, which the question needs too.
  await expect(dialog.getByRole("button", { name: "All 46 that came" })).toBeVisible();
  await dialog.getByRole("textbox", { name: "Good" }).fill("60");
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    `That makes 60 here, more than the 46 that came from ${first.machineCode}. Is it right?`,
  );
  // It does not book without an answer, and the answer and the buttons are all in reach.
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(dialog.getByRole("alert")).toBeInViewport();
  expect((await jobOf(request, woNo)).bookings).toHaveLength(1);
  await dialog.getByRole("button", { name: "The supervisor said yes" }).click();
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(dialog).toBeHidden();
  const booked = (await jobOf(request, woNo)).bookings.find((b) => b.goodQty === 60);
  expect(booked?.notes).toContain("more than the 46");
  expect(booked?.notes).toContain("The supervisor said yes.");
});

test("a setup clock left running is asked about before its time is booked", async ({
  page,
  request,
}) => {
  const { woNo, step, timer } = await onTheClock(request, { kind: "setup" });
  await rpc(request, "updateTimer", {
    timerId: timer.id,
    startedAt: new Date(Date.now() - 380 * 60_000).toISOString(),
  });
  await openTablet(page, step.machineCode);
  await page.getByRole("button", { name: "Start run" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Did the setup really take 6 h 20 min?");
  await expect(dialog.getByRole("button", { name: "Book 6 h 20 min" })).toBeInViewport({
    ratio: 1,
  });
  expect((await jobOf(request, woNo)).bookings).toHaveLength(0);

  // Put right on the keypad: the first key starts each number over.
  await dialog.getByRole("button", { name: "0", exact: true }).click();
  const minutes = dialog.getByRole("textbox", { name: "Minutes" });
  await minutes.tap();
  // A real key and then the keypad are one number.
  await page.keyboard.press("1");
  await dialog.getByRole("button", { name: "2", exact: true }).tap();
  await expect(minutes).toHaveValue("12");
  // What a button put there is there to be replaced, in the number typed in last.
  await dialog.getByRole("button", { name: "The clock: 6 h 20 min" }).tap();
  await expect(minutes).toHaveValue("20");
  for (const key of ["4", "5"]) {
    await dialog.getByRole("button", { name: key, exact: true }).tap();
  }
  await dialog.getByRole("textbox", { name: "Hours" }).tap();
  await dialog.getByRole("button", { name: "0", exact: true }).tap();
  await dialog.getByRole("button", { name: "Book 45 min" }).click();
  await expect(dialog).toBeHidden();
  const panel = page.getByRole("region", { name: "Running timer" });
  await expect(panel.getByRole("heading")).toHaveText("Run");
  await expect(page.getByRole("timer")).toHaveText(/^00:\d\d$/);
  const { bookings } = await jobOf(request, woNo);
  expect(bookings.reduce((sum, b) => sum + b.setupHours, 0)).toBeCloseTo(0.75, 2);
});

test("a run another screen booked says who booked how many, and books nothing more", async ({
  page,
  request,
}) => {
  const { woNo, step, timer, operator } = await onTheClock(request, { kind: "run" });
  await openTablet(page, step.machineCode);
  await page.getByRole("button", { name: "Stop" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Good" }).fill("36");

  await rpc(request, "stopTimer", { timerId: timer.id, goodQty: 36 });
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText(`36 good already booked by ${operator} at `, {
    timeout: 45_000,
  });
  await expect(alert).not.toContainText("start");
  await expect(dialog).toContainText("36 of 1,000 booked");
  await expect(dialog.getByRole("button", { name: "Stop and book" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  expect((await jobOf(request, woNo)).bookings).toHaveLength(1);
});

/** A time as the office types it: the plant's clock, 7 hours behind UTC. */
const typed = (at: Date) => new Date(at.getTime() - 7 * 3_600_000).toISOString().slice(0, 16);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

test("the office is asked before a clock is made, or booked, far too long", async ({
  page,
  request,
}) => {
  const { woNo, step } = await onTheClock(request, { kind: "setup" });
  await page.goto(`/production/${woNo}`);
  const row = page.getByRole("listitem", { name: `${step.machineCode}, job ${woNo}` });
  const dialog = page.getByRole("dialog");
  const question = dialog.getByRole("alert");

  // A year back is no start at all; yesterday's might be.
  await row.getByRole("button", { name: "Correct" }).click({ timeout: 30_000 });
  await fillMoment(dialog, "Started at", typed(hoursAgo(365 * 24)));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(question).toContainText("hours ago: check the date and the year");
  await fillMoment(dialog, "Started at", typed(hoursAgo(20)));
  await expect(dialog).toContainText(/The clock then reads 20 h/);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(question).toContainText(/That is 20 h.* of setup/);
  // The question is about that date: it goes with it, and so does the time the clock would read.
  await dialog.getByLabel("Started at").fill("13/45");
  await expect(dialog.getByLabel("Started at")).toHaveValue("13/45");
  await expect(question).toBeHidden();
  await expect(dialog).not.toContainText("The clock then reads");
  await fillMoment(dialog, "Started at", typed(hoursAgo(20)));
  await expect(dialog).toContainText(/The clock then reads 20 h/);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(question).toContainText(/That is 20 h.* of setup/);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeVisible();
  await question.getByRole("button", { name: "Yes, save it" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("left running?");

  // Stopping it says what it books, and asks; a stop next year is refused.
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(dialog.getByRole("status", { name: "Time on the clock" })).toContainText(
    /^Books 20 h/,
  );
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(question).toContainText(/That is 20 h.* of setup/);
  await fillMoment(dialog, "Stopped at", typed(hoursAgo(-365 * 24)));
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(question).toContainText("cannot stop in the future");
  // A date it can't read: what was said of the one before goes, and no time is shown for it.
  await dialog.getByLabel("Stopped at").fill("13/45");
  await expect(question).toBeHidden();
  await expect(dialog.getByRole("status", { name: "Time on the clock" })).toBeHidden();
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(question).toContainText("There is no month 13");
  expect((await jobOf(request, woNo)).bookings).toHaveLength(0);

  // It really ended an hour after it started.
  await fillMoment(dialog, "Stopped at", typed(hoursAgo(19)));
  await expect(dialog.getByRole("status", { name: "Time on the clock" })).toContainText(
    /^Books 1 h/,
  );
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(dialog).toBeHidden();
  const { bookings } = await jobOf(request, woNo);
  expect(bookings.reduce((sum, b) => sum + b.setupHours, 0)).toBeCloseTo(1, 1);
});

test("a start put back over hours already booked there is asked about", async ({
  page,
  request,
}) => {
  const { woNo, step, timer, operatorCode } = await onTheClock(request, { kind: "setup" });
  await rpc(request, "updateTimer", { timerId: timer.id, startedAt: hoursAgo(1).toISOString() });
  await rpc(request, "stopTimer", { timerId: timer.id });
  await rpc(request, "startTimer", {
    machineCode: step.machineCode,
    operationId: step.id,
    kind: "run",
    operatorCode,
  });
  await page.goto(`/production/${woNo}`);
  const row = page.getByRole("listitem", { name: `${step.machineCode}, job ${woNo}` });
  const dialog = page.getByRole("dialog");
  await row.getByRole("button", { name: "Correct" }).click({ timeout: 30_000 });
  await fillMoment(dialog, "Started at", typed(hoursAgo(1.5)));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    `counted after that start, on job ${woNo}: those hours would be booked twice.`,
  );
  await dialog.getByRole("button", { name: "Yes, save it" }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByRole("timer")).toHaveText(/^1:3\d:\d\d$/);
});

test("work made before its job was raised, or for more than a day, is asked about", async ({
  page,
  request,
}) => {
  const { woNo, code } = await newJob(request);
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZOP${code.slice(-4)}`,
    description: `ZZ Operator ${code}`,
  });
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Book production" }).first().click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("10");
  // A part of the run: nothing goes to stock with it.
  await dialog.getByRole("checkbox", { name: "Operation complete" }).click();
  await dialog.getByLabel("Made on").fill(typed(hoursAgo(365 * 24)).slice(0, 10));
  await dialog.getByRole("button", { name: "Book", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(`is before job ${woNo} was raised`);
  expect((await jobOf(request, woNo)).bookings).toHaveLength(0);
  // More than a day's hours is asked about too, once the day is right.
  await dialog.getByLabel("Made on").fill(typed(new Date()).slice(0, 10));
  await expect(dialog.getByRole("alert")).toBeHidden();
  await dialog.getByRole("spinbutton", { name: "Run hours" }).fill("80");
  await dialog.getByRole("button", { name: "Book", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("80 hours is more than a day.");
  expect((await jobOf(request, woNo)).bookings).toHaveLength(0);
  await dialog.getByRole("button", { name: "Yes, save it" }).click();
  await expect(dialog).toBeHidden();
  expect((await jobOf(request, woNo)).bookings).toHaveLength(1);
});

test("a clock on since yesterday has no time filled in, and what was booked is said clear of the controls", async ({
  page,
  request,
}) => {
  const { woNo, step, timer } = await onTheClock(request, { kind: "run" });
  await rpc(request, "updateTimer", { timerId: timer.id, startedAt: hoursAgo(20).toISOString() });
  await openTablet(page, step.machineCode);
  await page.getByRole("button", { name: "Stop" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Did the run really take 20 h?");
  await expect(dialog.getByRole("button", { name: "Book", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "1", exact: true }).click();
  // Enter after the hours goes to the minutes, which would else be typed as the good count.
  await dialog.getByRole("textbox", { name: "Hours" }).press("Enter");
  await expect(dialog.getByRole("textbox", { name: "Minutes" })).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByRole("textbox", { name: "Good" }).fill("36");
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(dialog).toBeHidden();
  // The running job's controls make way for these once the page has the save: measured before, they go.
  await expect(page.getByRole("complementary", { name: "Controls" })).toContainText(
    "Ready to start",
  );

  for (const viewport of [
    { width: 1180, height: 820 },
    { width: 800, height: 1280 },
  ]) {
    await page.setViewportSize(viewport);
    const said = page.getByRole("status", { name: "Just done" });
    await expect(said).toContainText(`Booked 36 good on job ${woNo}`);
    const box = (await said.boundingBox())!;
    for (const other of [
      page.getByRole("button", { name: "Search", exact: true }),
      page.getByRole("complementary", { name: "Controls" }),
    ]) {
      const its = (await other.boundingBox())!;
      const apart =
        box.y + box.height <= its.y + 1 ||
        its.y + its.height <= box.y + 1 ||
        box.x + box.width <= its.x + 1 ||
        its.x + its.width <= box.x + 1;
      expect(apart, `the notice covers ${other}`).toBe(true);
    }
  }
  await page
    .getByRole("status", { name: "Just done" })
    .getByRole("button", { name: "Print tag" })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
