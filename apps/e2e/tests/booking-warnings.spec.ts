import { expect, test } from "./fixtures.ts";
import {
  addToBatch,
  firstStep,
  jobForToday,
  jobOf,
  jobToBook,
  openJob,
  openOnJob,
} from "./jobs.ts";
import { createTestMachine } from "./print-helpers.ts";
import { closeWith } from "./records.ts";
import { choose, openDialog, openPage, press, says } from "./screen.ts";
import { openOnTablet, runningTimer, toRun } from "./tablet.ts";

test.describe.configure({ timeout: 120_000 });

test("the booking dialog warns that the job sheet is not printed, and books it", async ({
  page,
  rpc,
}) => {
  const { woNo, operator } = await jobToBook(rpc);
  await openJob(page, woNo);
  const book = await openOnJob(page, "Book production");
  // Said before Book is pressed.
  await says(book.getByTestId("booking-warning"), "Job sheet not printed: book anyway?");
  await book.getByRole("spinbutton", { name: "Good" }).fill("100");
  await choose(book, "Operator", operator);
  // The stock is left for later here.
  await book.getByRole("spinbutton", { name: "Quantity to stock" }).fill("0");
  // One press books it: no second question.
  await press(book, "Book", { exact: true });
  await expect(book).toBeHidden();
  await expect.poll(async () => (await jobOf(rpc, woNo)).operations[0]!.bookedQty).toBe(100);
});

test("batch bookings warn on a line nothing has reached yet, and book it", async ({
  page,
  rpc,
}) => {
  const { woNo, operator } = await jobToBook(rpc);
  const second = await createTestMachine(rpc, { description: "ZZ test folder" });
  await rpc.addJobOperation({ woNo, seq: 20, machineCode: second });
  await rpc.markJobSheetPrinted({ woNo });

  await openPage(page, "/bookings/batch", "Batch bookings");
  const good = await addToBatch(page, woNo, 20);

  const [step10, step20] = (await jobOf(rpc, woNo)).operations;
  const lines = page.getByRole("table", { name: "Batch lines" });
  // Step 10 is loaded by the printed sheet; step 20 waits for good from step 10.
  await expect(lines.locator(`[data-line="${step10!.id}"]`)).not.toContainText("book anyway?");
  await expect(
    lines.locator(`[data-line="${step20!.id}"]`).getByTestId("booking-warning"),
  ).toContainText("Nothing has reached this step from the one before it yet: book anyway?");

  await good.fill("300");
  await page.getByRole("checkbox", { name: `Complete, job ${woNo} step 20` }).click();
  await page.getByRole("combobox", { name: "Operator", exact: true }).click();
  await page.getByRole("option", { name: operator }).click();
  await expect(page.getByText("They are booked with the rest when you press Book.")).toBeVisible();
  await press(page, "Book 1 line");
  await expect(page.getByText("Booked 1 line")).toBeVisible();
  expect((await jobOf(rpc, woNo)).operations.map((step) => step.bookedQty)).toEqual([0, 300]);
});

test.describe("the tablet", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

  test("warns that the job sheet is not printed when starting and stopping, and books it", async ({
    page,
    rpc,
  }) => {
    const { woNo, machineCode, operator } = await jobForToday(rpc);

    await page.goto(`/floor?machine=${machineCode}`);
    await says(toRun(page), String(woNo), "Job sheet not printed");
    await openOnTablet(page, woNo);

    // Warned before starting, and it still starts.
    await expect(page.getByRole("heading", { name: "Ready to start" })).toBeVisible();
    await says(page.getByTestId("booking-warning"), "Job sheet not printed: start anyway?");
    await press(page, "Start run");
    await press(page.getByRole("dialog"), operator);
    await expect(runningTimer(page).getByRole("heading")).toHaveText("Run");

    // Warned again where the run is counted and booked, and it is booked.
    const stop = await openDialog(page, "Stop");
    await says(stop.getByTestId("booking-warning"), "Job sheet not printed: book anyway?");
    await stop.getByRole("textbox", { name: "Good" }).fill("250");
    await closeWith(stop, "Stop and book");
    expect((await firstStep(rpc, woNo)).bookedQty).toBe(250);
  });
});
