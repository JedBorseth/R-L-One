import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * Counts typed on the shop floor and in the office are booked once and never lost: a dropped
 * connection, two people on one booking, and another screen changing the run meanwhile. Every
 * record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 120_000 });

const RPC = /\/rpc\/?(\?.*)?$/;

interface Job {
  readonly operations: ReadonlyArray<{ readonly id: number; readonly bookedQty: number }>;
  readonly bookings: ReadonlyArray<{ readonly id: number; readonly goodQty: number }>;
}
const jobOf = (request: APIRequestContext, woNo: number) =>
  rpc<Job>(request, "getWorksOrder", { woNo });

/** A job for 1,000 with an operator to book it with. */
async function jobToBook(request: APIRequestContext) {
  const job = await newJob(request);
  const operatorCode = `ZZOP${job.code.slice(-4)}`;
  const operator = `ZZ Operator ${job.code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operator,
  });
  const operationId = (await jobOf(request, job.woNo)).operations[0]!.id;
  return { ...job, operationId, operatorCode, operator };
}

/** Lets the first call of `tag` reach the server, then loses its answer. */
async function loseAnswer(page: Page, tag: string) {
  let lost = false;
  await page.route(RPC, async (route) => {
    if (lost || !route.request().postData()?.includes(`"${tag}"`)) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

/** The batch page with the job's line on it. The page is typed on again until React has it. */
async function batchLine(page: Page, woNo: number) {
  await page.goto("/bookings/batch");
  await expect(async () => {
    await page.getByLabel("Job no.").fill(String(woNo));
    await page.getByRole("button", { name: "Add job" }).click();
    await expect(page.getByRole("textbox", { name: `Good, job ${woNo} step 10` })).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
  return page.getByRole("textbox", { name: `Good, job ${woNo} step 10` });
}

test("a batch pressed again after a lost answer is booked once", async ({ page, request }) => {
  const { woNo, operator } = await jobToBook(request);
  const good = await batchLine(page, woNo);
  await page.getByRole("combobox", { name: "Operator", exact: true }).click();
  await page.getByRole("option", { name: operator }).click();

  // The job's number in the count is asked about; a box that can't be read is marked.
  await good.fill(String(woNo));
  await expect(page.getByText(`${woNo} is this job's number.`)).toBeVisible();
  await good.fill("4x0");
  await expect(good).toHaveAttribute("aria-invalid", "true");
  await good.fill("400");
  await expect(good).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("checkbox", { name: `Complete, job ${woNo} step 10` }).click();

  await loseAnswer(page, "bookProductionBatch");
  const book = page.getByRole("button", { name: "Book 1 line" });
  await book.click();
  await expect.poll(async () => (await jobOf(request, woNo)).bookings.length).toBe(1);
  await expect(good).toHaveValue("400");
  await expect(book).toBeEnabled();
  await book.click();
  await expect(good).toHaveCount(0);
  expect((await jobOf(request, woNo)).operations[0]!.bookedQty).toBe(400);
});

test("leaving a batch with a line filled in asks first", async ({ page, request }) => {
  const { woNo } = await jobToBook(request);
  const good = await batchLine(page, woNo);
  await good.fill("400");
  await page.getByRole("link", { name: `${woNo}`, exact: true }).click();
  await expect(page.getByText("Some lines are filled in but not booked.")).toBeVisible();
  await expect(page).toHaveURL(/\/bookings\/batch/);
});

test("a correction made meanwhile is not taken off twice", async ({ page, request }) => {
  const { woNo, operationId, operatorCode } = await jobToBook(request);
  const booking = await rpc<{ id: number }>(request, "bookProduction", {
    operationId,
    goodQty: 500,
    operatorCode,
    completeOperation: false,
  });
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: /^Edit booking of/ }).click();
  const dialog = page.getByRole("dialog");
  const good = dialog.getByRole("spinbutton", { name: "Good" });
  await expect(good).toHaveValue("500");

  // Emptied by mistake: that is not a 0.
  await good.fill("");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog.getByText("Enter the good quantity, or 0 to cancel")).toBeVisible();

  // Somebody else takes the same 100 off first.
  await rpc(request, "correctBooking", { bookingId: booking.id, goodQty: -100 });
  await good.fill("400");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await expect(dialog.getByRole("alert")).toContainText("it now stands at 400 good");
  expect((await jobOf(request, woNo)).operations[0]!.bookedQty).toBe(400);
});

test("a count being typed outlives another screen's change to the run", async ({
  page,
  request,
}) => {
  const { woNo, machineCode, operationId, operatorCode } = await jobToBook(request);
  const timer = await rpc<{ id: number }>(request, "startTimer", {
    machineCode,
    operationId,
    kind: "run",
    operatorCode,
  });
  await page.goto(`/floor?machine=${machineCode}`);
  await page.getByRole("button", { name: "Add count" }).click();
  const dialog = page.getByRole("dialog");
  const good = dialog.getByRole("textbox", { name: "Good" });
  await good.fill("250");

  // The office books 100 on the run meanwhile, and leaves it running.
  await rpc(request, "stopTimer", { timerId: timer.id, goodQty: 100, next: { kind: "run" } });
  await expect(dialog.getByText("changed from another screen: 100 are booked now")).toBeVisible({
    timeout: 45_000,
  });
  await expect(good).toHaveValue("250");
  await dialog.getByRole("button", { name: "Book and keep running" }).click();
  await expect(dialog).toBeHidden();
  expect((await jobOf(request, woNo)).operations[0]!.bookedQty).toBe(350);
});

test("bookings say when a job number can't be one, instead of listing every booking", async ({
  page,
}) => {
  await page.goto("/bookings?job=abc");
  await expect(page.getByText("“abc” is not a job number.")).toBeVisible({ timeout: 30_000 });
});
