import { expect, test } from "./fixtures.ts";
import { addToBatch, jobOf, jobToBook } from "./jobs.ts";
import { loseFirstAnswer } from "./lost-answer.ts";
import { closeWith } from "./records.ts";
import { isRefused, openDialog } from "./screen.ts";

/**
 * Counts typed on the shop floor and in the office are booked once and never lost: a dropped
 * connection, two people on one booking, and another screen changing the run meanwhile. Every
 * record is a made-up ZZ one.
 */
test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 120_000 });

test("a batch pressed again after a lost answer is booked once", async ({ page, rpc }) => {
  const { woNo, operator } = await jobToBook(rpc);
  await page.goto("/bookings/batch");
  const good = await addToBatch(page, woNo);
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

  await loseFirstAnswer(page, "bookProductionBatch");
  const book = page.getByRole("button", { name: "Book 1 line" });
  await book.click();
  await expect.poll(async () => (await jobOf(rpc, woNo)).bookings.length).toBe(1);
  await expect(good).toHaveValue("400");
  await expect(book).toBeEnabled();
  await book.click();
  await expect(good).toHaveCount(0);
  expect((await jobOf(rpc, woNo)).operations[0]!.bookedQty).toBe(400);
});

test("leaving a batch with a line filled in asks first", async ({ page, rpc }) => {
  const { woNo } = await jobToBook(rpc);
  await page.goto("/bookings/batch");
  const good = await addToBatch(page, woNo);
  await good.fill("400");
  await page.getByRole("link", { name: `${woNo}`, exact: true }).click();
  await expect(page.getByText("Some lines are filled in but not booked.")).toBeVisible();
  await expect(page).toHaveURL(/\/bookings\/batch/);
});

test("a correction made meanwhile is not taken off twice", async ({ page, rpc }) => {
  const { woNo, operationId, operatorCode } = await jobToBook(rpc);
  const booking = await rpc.bookProduction({
    operationId,
    goodQty: 500,
    operatorCode,
    completeOperation: false,
  });
  await page.goto(`/production/${woNo}`);
  const dialog = await openDialog(page, /^Edit booking of/);
  const good = dialog.getByRole("spinbutton", { name: "Good" });
  await expect(good).toHaveValue("500");

  // Emptied by mistake: that is not a 0.
  await good.fill("");
  await good.press("Control+Enter");
  await expect(dialog.getByText("Enter the good quantity, or 0 to cancel")).toBeVisible();

  // Somebody else takes the same 100 off first.
  await rpc.correctBooking({ bookingId: booking.id, goodQty: -100 });
  await good.fill("400");
  await isRefused(dialog, "Save correction", "it now stands at 400 good");
  expect((await jobOf(rpc, woNo)).operations[0]!.bookedQty).toBe(400);
});

test("a count being typed outlives another screen's change to the run", async ({ page, rpc }) => {
  const { woNo, machineCode, operationId, operatorCode } = await jobToBook(rpc);
  const timer = await rpc.startTimer({ machineCode, operationId, kind: "run", operatorCode });
  await page.goto(`/floor?machine=${machineCode}`);
  const dialog = await openDialog(page, "Add count");
  const good = dialog.getByRole("textbox", { name: "Good" });
  await good.fill("250");

  // The office books 100 on the run meanwhile, and leaves it running.
  await rpc.stopTimer({ timerId: timer.id, goodQty: 100, next: { kind: "run" } });
  await expect(dialog.getByText("changed from another screen: 100 are booked now")).toBeVisible({
    timeout: 45_000,
  });
  await expect(good).toHaveValue("250");
  await closeWith(dialog, "Book and keep running");
  expect((await jobOf(rpc, woNo)).operations[0]!.bookedQty).toBe(350);
});

test("bookings say when a job number can't be one, instead of listing every booking", async ({
  page,
}) => {
  await page.goto("/bookings?job=abc");
  await expect(page.getByText("“abc” is not a job number.")).toBeVisible();
});
