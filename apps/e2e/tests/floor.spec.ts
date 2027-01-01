import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pageAs, STAFF_STATE, signIn } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * The shop-floor tablet (owner's go-live questionnaire P2 and P3), at the size of a 10-inch
 * tablet on its side: pick the machine and a job, run the setup, run and downtime timers,
 * and the office's view of the same timers.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1280, height: 800 }, hasTouch: true });

/**
 * Plans an operation for today, or for the last day the machine worked: on a weekend or a
 * holiday the server moves it on to the next working day, which the tablet lists under its day.
 */
async function planToday(request: APIRequestContext, operationId: number) {
  const today = businessToday();
  for (let back = 0; back < 10; back++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - back);
    const operations = await rpc<ReadonlyArray<{ id: number; plannedOn: string | null }>>(
      request,
      "planOperation",
      { operationId, plannedOn: day.toISOString().slice(0, 10) },
    );
    const plannedOn = operations.find((o) => o.id === operationId)?.plannedOn;
    if (plannedOn && plannedOn <= today) return;
  }
  throw new Error("the machine has no working day to plan on");
}

/** A job for 1,000 on a made-up machine, planned for today, and an operator. */
async function floorJob(request: APIRequestContext) {
  const job = await newJob(request);
  const details = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo: job.woNo },
  );
  const operationId = details.operations[0]!.id;
  await planToday(request, operationId);
  const operatorCode = `ZZOP${job.code.slice(-4)}`;
  const operator = `ZZ Operator ${job.code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operator,
  });
  return { ...job, operationId, operator, operatorCode };
}

interface Timer {
  readonly id: number;
  readonly machineCode: string;
  readonly kind: string;
}

/** Pretends the timer on a machine started `minutes` ago. */
async function backdate(request: APIRequestContext, machineCode: string, minutes: number) {
  const timers = await rpc<ReadonlyArray<Timer>>(request, "runningTimers", null);
  const timer = timers.find((t) => t.machineCode === machineCode);
  if (!timer) throw new Error(`no timer is running on ${machineCode}`);
  await rpc(request, "updateTimer", {
    timerId: timer.id,
    startedAt: new Date(Date.now() - minutes * 60_000).toISOString(),
    // Over what the test timed there a moment ago, which the office would be asked about.
    overBooked: true,
  });
}

/** Hours booked in all: a clock that ran past the plant's midnight is booked on both days. */
const totalHours = (
  bookings: ReadonlyArray<{ readonly setupHours: number; readonly runHours: number }>,
  kind: "setupHours" | "runHours",
) => bookings.reduce((sum, b) => sum + b[kind], 0);

/** Types like a barcode scanner: a burst of keys and Enter, wherever the focus is. */
const scan = (page: Page, text: string) =>
  page.evaluate((keys) => {
    for (const key of [...keys, "Enter"]) {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    }
  }, text);

/** The machine's jobs for today, and any left from earlier days. */
const toRun = (page: Page) => page.getByRole("region", { name: "To run now" });

const bookingsOf = (request: APIRequestContext, woNo: number) =>
  rpc<{
    status: string;
    bookings: ReadonlyArray<{
      goodQty: number;
      scrapQty: number;
      setupHours: number;
      runHours: number;
      downHours: number;
      operatorCode: string;
      downtimeReasonCode: string | null;
      wasteReasonCode: string | null;
    }>;
  }>(request, "getWorksOrder", { woNo });

test("times setup, run and downtime on a tablet and books them", async ({ page, request }) => {
  test.slow();
  const { woNo, machineCode, operator, operatorCode } = await floorJob(request);

  // First use: pick the machine. It is remembered on the device.
  await page.goto("/floor");
  await page.getByRole("button", { name: machineCode }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  const list = toRun(page);
  await expect(list.getByRole("button")).toHaveCount(1);
  await expect(list).toContainText(String(woNo));

  // Scanning the job sheet picks the job.
  await scan(page, "999999999");
  await expect(page.getByRole("alert")).toContainText("999999999 was not found");
  await scan(page, String(woNo));
  const job = page.getByRole("article", { name: `Job ${woNo}` });
  await expect(job).toContainText("1,000 to run");
  await expect(job.getByRole("region", { name: "What to make" })).toBeVisible();
  await expect(
    job
      .getByRole("region", { name: "Route" })
      .getByRole("listitem")
      .filter({ hasText: machineCode }),
  ).toContainText("This machine");
  await expect(page.getByRole("alert")).toHaveCount(0);

  // The account is linked to no operator, so starting asks who is running the machine.
  await page.getByRole("button", { name: "Start setup" }).click();
  await page.getByRole("dialog").getByRole("button", { name: operator }).click();
  const panel = page.getByRole("region", { name: "Running timer" });
  await expect(panel.getByRole("heading")).toHaveText("Setup");
  await expect(panel).toContainText(operator);
  await expect(page.getByRole("timer")).toHaveText(/^00:\d\d$/);

  // A reloaded tablet picks the running clock up again.
  await backdate(request, machineCode, 30);
  await page.reload();
  await expect(page.getByRole("timer")).toHaveText(/^30:\d\d$/);

  // Setup straight into the run; the run into downtime, with a count so far; and back.
  await page.getByRole("button", { name: "Start run" }).click();
  await expect(panel.getByRole("heading")).toHaveText("Run");
  await backdate(request, machineCode, 60);
  await page.reload();
  await expect(page.getByRole("timer")).toHaveText(/^1:00:\d\d$/);
  await page.getByRole("button", { name: "Downtime" }).click();
  const down = page.getByRole("dialog");
  await down.getByRole("button", { name: "Add the count so far" }).click();
  for (const key of ["4", "0", "0"]) {
    await down.getByRole("button", { name: key, exact: true }).click();
  }
  await expect(down.getByRole("textbox", { name: "Good" })).toHaveValue("400");
  await down.getByRole("button", { name: "Next: the reason" }).click();
  await down.getByRole("button", { name: "Waiting for forklift" }).click();
  await expect(panel.getByRole("heading")).toHaveText("Downtime: Waiting for forklift");
  await expect(panel).toContainText("400 of 1,000 booked");
  await backdate(request, machineCode, 15);
  await page.reload();
  await page.getByRole("button", { name: "Back to run" }).click();
  await expect(panel.getByRole("heading")).toHaveText("Run");

  // Stopping asks what it made. A job number scanned into the quantity is questioned.
  await page.getByRole("button", { name: "Stop" }).click();
  const stop = page.getByRole("dialog");
  const good = stop.getByRole("textbox", { name: "Good" });
  await expect(good).toBeFocused();
  await good.fill(String(woNo));
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop.getByRole("alert")).toContainText(`${woNo} is this job's number`);
  await good.fill("4000");
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop.getByRole("alert")).toContainText("more than the 1,000 planned");
  await good.fill("100");
  await expect(stop.getByRole("radio", { name: "Part done" })).toBeChecked();
  // Scrap uses up what is left too: 590 good and 10 scrapped is the whole of it.
  await good.fill("590");
  await stop.getByRole("textbox", { name: "Scrap" }).fill("10");
  await expect(stop.getByRole("radio", { name: /^Done/ })).toBeChecked();
  await good.fill("100");
  await expect(stop.getByRole("radio", { name: "Part done" })).toBeChecked();
  await stop.getByRole("button", { name: "All 600 left" }).click();
  await expect(good).toHaveValue("600");
  await expect(stop.getByRole("radio", { name: /^Done/ })).toBeChecked();
  await stop.getByRole("textbox", { name: "Scrap" }).fill("12");
  await stop.getByRole("button", { name: "Set-up" }).click();
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop).toBeHidden();
  // Nothing is left to run here: the tablet offers the job's stock instead.
  const finished = page.getByRole("region", { name: `Job ${woNo} finished` });
  await expect(finished).toBeVisible();
  await expect(page.getByText("No timer is running")).toBeVisible();
  // Its tags stay one press away, for what was just booked.
  await finished.getByRole("button", { name: /Print production tag/ }).click();
  await expect(page.getByRole("dialog").getByLabel("On each pallet")).toHaveValue("600");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "All jobs" }).click();
  await expect(page.getByText("Nothing is planned on this machine for today")).toBeVisible();

  // Each timer became an ordinary booking by the operator, and the last one finished the job.
  const done = await bookingsOf(request, woNo);
  expect(done.status).toBe("complete");
  const total = (key: "goodQty" | "scrapQty" | "setupHours" | "runHours" | "downHours") =>
    done.bookings.reduce((sum, b) => sum + b[key], 0);
  expect(total("goodQty")).toBe(1000);
  expect(total("scrapQty")).toBe(12);
  expect(total("setupHours")).toBeCloseTo(0.5, 1);
  expect(total("runHours")).toBeCloseTo(1, 1);
  expect(total("downHours")).toBeCloseTo(0.25, 1);
  expect(new Set(done.bookings.map((b) => b.operatorCode))).toEqual(new Set([operatorCode]));
  expect(done.bookings.map((b) => b.downtimeReasonCode)).toContain("FORKLIFT");
});

test("hands the clock over at a shift change, and stops with nothing more to count", async ({
  page,
  request,
}) => {
  const job = await floorJob(request);
  const { woNo, machineCode, operationId, operatorCode } = job;
  const night = `ZZ Night ${job.code}`;
  const nightCode = `ZZNI${job.code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: nightCode,
    description: night,
  });
  await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
  await backdate(request, machineCode, 60);
  await page.goto(`/floor?machine=${machineCode}`);
  const panel = page.getByRole("region", { name: "Running timer" });
  await expect(panel).toContainText(job.operator);

  // A second person on the run: a press, the name, Save.
  await panel.getByRole("button", { name: "Add person" }).click();
  const helpers = page.getByRole("dialog", { name: "Who else is on this job?" });
  await helpers.getByRole("button", { name: night }).click();
  await helpers.getByRole("button", { name: "Save" }).click();
  await expect(helpers).toBeHidden();
  await expect(panel).toContainText(`${job.operator} + ${night}`);

  // Two presses: Hand over, and the name.
  await page.getByRole("button", { name: "Hand over" }).click();
  const taking = page.getByRole("dialog", { name: "Who is taking over?" });
  await expect(taking.getByRole("button", { name: job.operator })).toHaveCount(0);
  await taking.getByRole("button", { name: night }).click();
  await expect(taking).toBeHidden();
  await expect(panel).not.toContainText(job.operator);
  await expect(panel).toContainText(night);
  await expect(panel.getByRole("heading")).toHaveText("Run");

  // Nothing typed: it says so once, then stops with none.
  await backdate(request, machineCode, 30);
  await page.getByRole("button", { name: "Stop" }).click();
  const stop = page.getByRole("dialog");
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop.getByRole("alert")).toContainText("press again to stop with 0 good");
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop).toBeHidden();
  const { bookings } = await bookingsOf(request, woNo);
  const hours = (code: string) =>
    bookings.filter((b) => b.operatorCode === code).reduce((sum, b) => sum + b.runHours, 0);
  expect(hours(operatorCode)).toBeCloseTo(1, 1);
  expect(hours(nightCode)).toBeCloseTo(0.5, 1);
});

test("a machine with sizes is one tablet, and search opens on it", async ({ page, request }) => {
  // The Jumbo: the line's own machine carries another size.
  const head = await floorJob(request);
  const size = await floorJob(request);
  await rpc(request, "updateMachine", {
    code: size.machineCode,
    planningResourceCode: head.machineCode,
  });

  // A tablet left on the carried size opens the line, with the jobs of both.
  await page.goto(`/floor?machine=${size.machineCode}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(head.machineCode);
  await expect(page.locator("header")).toContainText(`With ${size.machineCode}`);
  const list = toRun(page);
  await expect(list.getByRole("button")).toHaveCount(2);
  await expect(list.getByRole("button").filter({ hasText: String(size.woNo) })).toContainText(
    size.machineCode,
  );
  await expect(page.getByRole("region", { name: "Booked today" })).toContainText("Made");

  // Search, by its button and by Ctrl+K, finds the floor's jobs and nothing from the office.
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const search = page.getByRole("dialog");
  await expect(search.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(search).toBeVisible();
  await search.getByRole("searchbox").fill(size.code);
  const jobs = search.getByRole("region", { name: "Jobs" });
  await expect(jobs).toContainText(String(size.woNo));
  await expect(search.getByRole("region")).toHaveCount(1);
  await jobs.getByRole("button").first().click();
  await expect(search).toBeHidden();
  await expect(page.getByRole("article", { name: `Job ${size.woNo}` })).toContainText(
    `On ${size.machineCode}`,
  );
  await page.getByRole("button", { name: "All jobs" }).click();

  // The machine picker lists the line once.
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Change machine" }).click();
  const tile = page.getByRole("button", { name: size.machineCode });
  await expect(tile).toHaveCount(1);
  await expect(tile).toContainText(head.machineCode);
  await expect(tile).toContainText("This tablet");
});

test("books counts while the run keeps going, and looks ahead at another job", async ({
  page,
  request,
}) => {
  test.slow();
  const { woNo, machineCode, operationId, operatorCode } = await floorJob(request);
  await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
  await backdate(request, machineCode, 30);
  await page.goto(`/floor?machine=${machineCode}`);
  const panel = page.getByRole("region", { name: "Running timer" });
  await expect(page.getByRole("timer")).toHaveText(/^30:\d\d$/);

  // A count of 250 books the first half hour; the clock starts over and the run goes on.
  await page.getByRole("button", { name: "Add count" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Book and keep running" })).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Good" }).fill("250");
  // A stray touch beside the dialog does not throw the count away.
  await page.mouse.click(5, 5);
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByRole("textbox", { name: "Good" })).toHaveValue("250");
  await dialog.getByRole("button", { name: "Book and keep running" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole("heading")).toHaveText("Run");
  await expect(panel).toContainText("250 of 1,000 booked");
  await expect(page.getByRole("timer")).toHaveText(/^00:\d\d$/);
  await expect(page.getByRole("region", { name: "Booked here" })).toContainText(
    "250 good in 30 min run",
  );

  // The jobs can be looked through without touching the clock.
  await page.getByRole("button", { name: "All jobs" }).click();
  await expect(toRun(page)).toContainText("Nothing else is planned");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const find = page.getByRole("dialog");
  await find.getByRole("searchbox").fill(String(woNo));
  await page.keyboard.press("Enter");
  await expect(find).toBeHidden();
  await expect(page.getByRole("article", { name: `Job ${woNo}` })).toContainText("750 to run");
  await expect(page.getByRole("timer")).toBeVisible();

  // The office takes 50 back: the correction has no operator, so the tablet says who made it.
  const { bookings } = await rpc<{
    bookings: ReadonlyArray<{ id: number; goodQty: number }>;
  }>(request, "getWorksOrder", { woNo });
  const counted = bookings.find((b) => b.goodQty > 0)!;
  await rpc(request, "correctBooking", { bookingId: counted.id, goodQty: -50 });
  await page.reload();
  const correction = page
    .getByRole("region", { name: "Booked here" })
    .getByRole("listitem")
    .filter({ hasText: "-50 good" });
  await expect(correction).toContainText(/Corrected by \S/);
});

for (const [name, viewport] of [
  ["upright", { width: 800, height: 1280 }],
  ["small", { width: 1024, height: 600 }],
  ["large", { width: 1920, height: 1080 }],
] as const) {
  test(`keeps the clock and every button on the screen of a tablet that is ${name}`, async ({
    page,
    request,
  }) => {
    const { machineCode, operationId, operatorCode } = await floorJob(request);
    await page.setViewportSize(viewport);
    await page.goto(`/floor?machine=${machineCode}`);
    await toRun(page).getByRole("button").click();
    for (const button of ["Start setup", "Start run", "Start downtime"]) {
      await expect(page.getByRole("button", { name: button })).toBeInViewport({ ratio: 1 });
    }
    // Just started, so "Started by mistake?" takes its room too.
    await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
    await page.reload();
    await expect(page.getByRole("timer")).toBeInViewport({ ratio: 1 });
    for (const button of ["Started by mistake?", "Add person", "Add count", "Downtime", "Stop"]) {
      await expect(page.getByRole("button", { name: button })).toBeInViewport({ ratio: 1 });
    }
    await page.getByRole("button", { name: "Stop" }).click();
    const stop = page.getByRole("dialog");
    await expect(stop.getByRole("button", { name: "Stop and book" })).toBeInViewport({ ratio: 1 });
    await expect(stop.getByRole("button", { name: "0", exact: true })).toBeInViewport({
      ratio: 1,
    });
  });
}

test("says when the tablet loses the server, keeps the clock going, and catches up by itself", async ({
  page,
  request,
}) => {
  const { woNo, machineCode, operationId, operatorCode } = await floorJob(request);
  await rpc(request, "startTimer", { machineCode, operationId, kind: "setup", operatorCode });
  await page.goto(`/floor?machine=${machineCode}`);
  const clock = page.getByRole("timer").first();
  await expect(clock).toBeVisible({ timeout: 30_000 });
  const lost = page.getByRole("status").filter({ hasText: "Can't reach the server" });
  await expect(lost).toBeHidden();

  // The Wi-Fi drops: it says so, and the clock and the job stay on the screen.
  await page.context().setOffline(true);
  await expect(lost).toBeVisible();
  const stood = (await clock.textContent()) ?? "";
  await expect(clock).not.toHaveText(stood);
  await expect(page.locator("main")).toContainText(String(woNo));

  // Back again, without a touch.
  await page.context().setOffline(false);
  await expect(lost).toBeHidden({ timeout: 20_000 });
  await expect(clock).toBeVisible();
});

test("a tablet nobody touches says when the server is down, and goes to sign-in when signed out", async ({
  browser,
  request,
}) => {
  test.slow();
  const { machineCode } = await floorJob(request);
  const page = await pageAs(browser, ["shopfloor"]);
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  await expect(toRun(page).getByRole("button")).toHaveCount(1);
  const lost = page.getByRole("status").filter({ hasText: "Can't reach the server" });
  // The browser asks `/api/live` every ten seconds.
  const SOON = { timeout: 20_000 };

  // The Wi-Fi is fine, but the site answers with an error.
  const broken = /\/(rpc|api\/live)\/?(\?.*)?$/;
  await page.route(broken, (route) => route.fulfill({ status: 503, body: "down" }));
  await expect(lost).toBeVisible(SOON);
  await expect(toRun(page).getByRole("button")).toHaveCount(1);
  await page.unroute(broken);
  await expect(lost).toBeHidden(SOON);

  await page.context().clearCookies();
  await expect(page).toHaveURL(/\/sign-in\?redirect=%2Ffloor/, SOON);
  await page.context().close();
});

test("the office sees a running timer, corrects it and stops it", async ({ page, request }) => {
  test.slow();
  const { code, woNo, machineCode, operationId, operator, operatorCode } = await floorJob(request);
  const colleague = `ZZ Colleague ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZCO${code.slice(-4)}`,
    description: colleague,
  });
  await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
  await backdate(request, machineCode, 90);

  await page.goto("/planning?layout=calendar");
  const planned = page.getByRole("listitem", { name: `${machineCode}, job ${woNo}` });
  await expect(planned).toContainText(operator, { timeout: 30_000 });
  await expect(planned.getByRole("timer")).toHaveText(/^1:30:\d\d$/);
  await planned.getByRole("link", { name: String(woNo) }).click();

  // On the job: the wrong person, and it was downtime.
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  const row = page.getByRole("listitem", { name: `${machineCode}, job ${woNo}` });
  await row.getByRole("button", { name: "Correct" }).click();
  const correct = page.getByRole("dialog");
  await correct.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: colleague }).click();
  await correct.getByRole("button", { name: "Save" }).click();
  await expect(correct).toBeHidden();
  await expect(row).toContainText(colleague);

  await row.getByRole("button", { name: "Stop" }).click();
  const stop = page.getByRole("dialog");
  const complete = stop.getByRole("checkbox", { name: "Operation complete" });
  await expect(complete).toBeChecked();
  await stop.getByRole("spinbutton", { name: "Good" }).fill("250");
  await expect(stop.getByText("750 short of the 1,000 planned.")).toBeVisible();
  // A partial run: the rest is run later.
  await complete.click();
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop).toBeHidden();
  await expect(row).toHaveCount(0);
  const { bookings, status } = await bookingsOf(request, woNo);
  expect(status).toBe("in_progress");
  expect(bookings.filter((b) => b.goodQty !== 0)).toMatchObject([
    { goodQty: 250, operatorCode: `ZZCO${code.slice(-4)}` },
  ]);
  expect(totalHours(bookings, "runHours")).toBeCloseTo(1.5, 1);

  // A timer started by mistake is thrown away without booking.
  await rpc(request, "startTimer", { machineCode, operationId, kind: "setup", operatorCode });
  await page.reload();
  await row.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard" }).click();
  await expect(row).toHaveCount(0);
  expect((await bookingsOf(request, woNo)).bookings).toHaveLength(bookings.length);
});

test("stopping a run in the office completes the step, stopping a setup does not", async ({
  page,
  request,
}) => {
  test.slow();
  const { woNo, machineCode, operationId, operatorCode } = await floorJob(request);
  await rpc(request, "startTimer", { machineCode, operationId, kind: "setup", operatorCode });
  await backdate(request, machineCode, 60);
  await page.goto(`/production/${woNo}`);
  const row = page.getByRole("listitem", { name: `${machineCode}, job ${woNo}` });
  const stop = page.getByRole("dialog");
  const complete = stop.getByRole("checkbox", { name: "Operation complete" });
  await row.getByRole("button", { name: "Stop" }).click({ timeout: 30_000 });
  await expect(complete).not.toBeChecked();
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop).toBeHidden();
  await expect(row).toHaveCount(0);
  expect((await bookingsOf(request, woNo)).status).toBe("in_progress");

  await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
  await backdate(request, machineCode, 30);
  await page.reload();
  await row.getByRole("button", { name: "Stop" }).click({ timeout: 30_000 });
  await stop.getByRole("spinbutton", { name: "Good" }).fill("980");
  await expect(complete).toBeChecked();
  await expect(stop.getByText("20 short of the 1,000 planned.")).toBeVisible();
  await stop.getByRole("button", { name: "Stop and book" }).click();
  await expect(stop).toBeHidden();
  await expect(row).toHaveCount(0);
  expect((await bookingsOf(request, woNo)).status).toBe("complete");
});

test("the shop floor role runs timers but does not correct them", async ({ browser, request }) => {
  const { woNo, machineCode, operationId, operatorCode } = await floorJob(request);
  await rpc(request, "startTimer", { machineCode, operationId, kind: "setup", operatorCode });
  const page = await pageAs(browser, ["shopfloor"]);
  await page.goto(`/production/${woNo}`);
  const row = page.getByRole("listitem", { name: `${machineCode}, job ${woNo}` });
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("button", { name: "Correct" })).toHaveCount(0);
  await page.goto(`/floor?machine=${machineCode}`);
  await expect(page.getByRole("button", { name: "Start run" })).toBeEnabled();
  await page.getByRole("button", { name: "Started by mistake?" }).click();
  await page.getByRole("button", { name: "Throw away" }).click();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await page.context().close();

  // Read-only staff can look, and start nothing.
  const viewer = await pageAs(browser, ["readonly"]);
  await viewer.goto(`/floor?machine=${machineCode}`);
  await toRun(viewer)
    .getByRole("button", { name: String(woNo) })
    .click();
  await expect(viewer.getByText("your account can't book production")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Start run" })).toHaveCount(0);
  await viewer.context().close();
});

test.describe("an operator's own account", () => {
  // Signs in by itself: linking the shared test account would change the other tests.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("links once, and the office can unlink it", async ({ page }) => {
    const email = `zz-floor-${Date.now().toString(36)}@rlpackaging.ca`;
    await signIn(page.request, email);
    const { woNo, machineCode, operator } = await floorJob(page.request);

    await page.goto(`/floor?machine=${machineCode}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
    await page.getByRole("button", { name: "Who is running it?" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox", { name: /my own account/ }).click();
    await dialog.getByRole("button", { name: operator }).click();
    await expect(dialog).toBeHidden();

    // From now on the timers are theirs without asking.
    await page.reload();
    await expect(page.locator("header")).toContainText(operator);
    await expect(page.getByRole("button", { name: "Who is running it?" })).toHaveCount(0);
    await toRun(page)
      .getByRole("button", { name: String(woNo) })
      .click();
    await page.getByRole("button", { name: "Start run" }).click();
    await expect(page.getByRole("region", { name: "Running timer" })).toContainText(operator);

    await page.goto("/setup/codes?kind=operator");
    const account = page.getByRole("combobox", { name: `Account of ${operator}` });
    await expect(account).toHaveValue(email, { timeout: 30_000 });
    await page
      .getByRole("row")
      .filter({ has: account })
      .getByRole("button", { name: "Unlink" })
      .click();
    await expect(account).toHaveValue("");
  });
});

test("leaves a step whose time is entered by hand to the office", async ({ page, request }) => {
  const { code, woNo, machineCode, operationId } = await floorJob(request);
  // An operation code whose time is entered by hand (WIPm003), on the job's only step.
  const operationCode = `ZZMT${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operation_code",
    code: operationCode,
    description: `ZZ Manual ${code}`,
    attributes: { manualTime: true },
  });
  await rpc(request, "updateJobOperation", { operationId, operationCode });

  await page.goto(`/floor?machine=${machineCode}`);
  const list = toRun(page);
  await expect(list).toContainText(String(woNo));
  await expect(list).toContainText("Time by hand");
  await list
    .getByRole("button")
    .filter({ hasText: String(woNo) })
    .click();
  await expect(page.getByRole("heading", { name: "Can't start this job" })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Time on this step is entered by hand" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Start run/ })).toHaveCount(0);
});

test("won't start a job the office put on hold, and says why", async ({ page, request }) => {
  const { woNo, machineCode } = await floorJob(request);
  await rpc(request, "holdWorksOrder", { woNo, reason: "ZZ wrong board came in" });
  await page.goto(`/floor?machine=${machineCode}`);
  const list = toRun(page);
  await expect(list).toContainText("ZZ wrong board came in");
  await list
    .getByRole("button")
    .filter({ hasText: String(woNo) })
    .click();
  await expect(page.getByRole("heading", { name: "Can't start this job" })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "This job is on hold: ZZ wrong board came in." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Start (setup|run)/ })).toHaveCount(0);
});

test("times multi-op steps beside each other on one machine", async ({ page, request }) => {
  const first = await floorJob(request);
  const second = await floorJob(request);
  // Both jobs' steps carry a multi-op operation code (WIPm003) on the first job's machine.
  const operationCode = `ZZMO${first.code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operation_code",
    code: operationCode,
    description: `ZZ Multi ${first.code}`,
    attributes: { multiOp: true },
  });
  await rpc(request, "updateJobOperation", {
    operationId: first.operationId,
    operationCode,
  });
  await rpc(request, "updateJobOperation", {
    operationId: second.operationId,
    machineCode: first.machineCode,
    operationCode,
  });
  const machineCode = first.machineCode;
  for (const job of [first, second]) {
    await rpc(request, "startTimer", {
      machineCode,
      operationId: job.operationId,
      kind: "run",
      operatorCode: first.operatorCode,
    });
  }

  await page.goto(`/floor?machine=${machineCode}`);
  const together = page.getByRole("region", { name: "Timed together" });
  await expect(together).toContainText("Timed on this machine (multi-op):");
  await expect(
    together.getByRole("button", { name: new RegExp(`Job ${first.woNo}`) }),
  ).toHaveAttribute("aria-pressed", "true");
  await together.getByRole("button", { name: new RegExp(`Job ${second.woNo}`) }).click();
  await expect(
    together.getByRole("button", { name: new RegExp(`Job ${second.woNo}`) }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("pauses the clock, resumes it, and books the time without the pauses", async ({
  page,
  request,
}) => {
  test.slow();
  const { woNo, machineCode, operationId, operatorCode } = await floorJob(request);
  await rpc(request, "startTimer", { machineCode, operationId, kind: "setup", operatorCode });
  await backdate(request, machineCode, 30);
  await page.goto(`/floor?machine=${machineCode}`);
  const running = page.getByRole("region", { name: "Running timer" });
  await expect(running.getByRole("timer", { name: "Setup time" })).toHaveText(/^30:\d\d$/);

  // Pausing asks why. The clock stands still, and the tablet says for how long it has been paused.
  await running.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Lunch" }).click();
  const paused = page.getByRole("region", { name: "Paused timer" });
  await expect(paused.getByRole("heading")).toHaveText("Paused: Lunch");
  const clock = paused.getByRole("timer", { name: "Setup time" });
  const stood = await clock.textContent();
  await expect(paused.getByRole("timer", { name: "Paused for" })).toHaveText(
    /^00:(0[2-9]|[1-5]\d)$/,
  );
  await expect(clock).toHaveText(stood ?? "");

  // Resumed, paused again, and stopped and booked while paused.
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(running.getByRole("heading")).toHaveText("Setup");
  await running.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "No reason" }).click();
  await expect(paused.getByRole("heading")).toHaveText("Paused");
  await page.getByRole("button", { name: "Stop & book" }).click();
  await expect(page.getByRole("timer")).toHaveCount(0);
  const booked = await bookingsOf(request, woNo);
  expect(totalHours(booked.bookings, "setupHours")).toBeCloseTo(0.5, 1);

  // Stop for now: the machine is free, nothing is booked, and the time is kept for the job.
  await rpc(request, "startTimer", { machineCode, operationId, kind: "run", operatorCode });
  await backdate(request, machineCode, 20);
  await page.reload();
  await running.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stop for now" }).click();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByText("20 min stopped for now earlier")).toBeVisible();
  expect((await bookingsOf(request, woNo)).bookings).toHaveLength(booked.bookings.length);
});

test("planning's notice pops up on the tablet until it is closed there", async ({
  page,
  request,
}) => {
  const { machineCode } = await floorJob(request);
  const message = `ZZ forklift down ${machineCode}`;

  // Planning sends it, to this machine only, so other tablets under test carry on.
  await page.goto("/planning?layout=calendar");
  const send = page.getByRole("dialog");
  // The header is drawn before the page is live; press again until the dialog opens.
  await expect(async () => {
    await page.getByRole("button", { name: /Notice to the floor/ }).click();
    await expect(send).toBeVisible({ timeout: 1000 });
  }).toPass();
  await send.getByRole("textbox", { name: "Message" }).fill(message);
  await send.getByRole("button", { name: machineCode, exact: true }).click();
  await send.getByRole("button", { name: `Send to ${machineCode}` }).click();
  await expect(send.getByRole("region", { name: "Showing on the floor" })).toContainText(
    `Closed on 0 of 1 tablets · still showing on ${machineCode}`,
  );

  // On the tablet it stays over everything until somebody presses Got it.
  await page.goto(`/floor?machine=${machineCode}`);
  const notice = page.getByRole("alertdialog");
  await expect(notice).toContainText(message);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Got it" }).click();
  await expect(notice).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(machineCode);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  const notices = await rpc<ReadonlyArray<{ id: number; message: string }>>(
    request,
    "floorNotices",
    null,
  );
  const sent = notices.find((n) => n.message === message)!;
  await rpc(request, "withdrawFloorNotice", { noticeId: sent.id });
});

test("the tablet opens the CAD, finds dies, and shows the closed days", async ({
  page,
  request,
}) => {
  const { woNo, specNo, machineCode, code } = await floorJob(request);
  // The item's CAD, and a die to look up.
  const upload = await request.post(
    `/files/attachments?kind=spec&key=${specNo}&fileName=${code}-cad.pdf`,
    {
      data: Buffer.from("%PDF-1.4\n% ZZ test CAD\n"),
      headers: { "content-type": "application/pdf" },
    },
  );
  expect(upload.status(), await upload.text()).toBeLessThan(300);
  const die = `ZZD${code.slice(-5)}`;
  await rpc(request, "createTooling", { kind: "die", number: die, location: "ZZ shelf 4" });

  await page.goto(`/floor?machine=${machineCode}`);
  await toRun(page)
    .getByRole("button")
    .filter({ hasText: String(woNo) })
    .click();
  const files = page.getByRole("region", { name: "CAD and drawings" });
  await files.getByRole("button", { name: new RegExp(`${code}-cad.pdf`) }).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.locator("iframe")).toHaveAttribute("src", /\/files\/attachments\/\d+$/);
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toBeHidden();

  // A die: where it is kept.
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog");
  await search.getByRole("searchbox").fill(die);
  await search.getByRole("region", { name: "Dies" }).getByRole("button").first().click();
  await expect(search.getByRole("article", { name: `Die ${die}` })).toContainText("ZZ shelf 4");
  await search.getByRole("button", { name: "Close" }).click();

  // The day opens the month, closed days greyed.
  await page.getByRole("button", { name: /open the calendar/ }).click();
  const calendar = page.getByRole("dialog");
  await expect(calendar.getByRole("list")).toBeVisible();
  await expect(calendar.locator("li[data-closed]").first()).toContainText("Closed");
  await calendar.getByRole("button", { name: "Next month" }).click();
  await expect(calendar.locator("li[data-closed]").first()).toBeVisible();
});
