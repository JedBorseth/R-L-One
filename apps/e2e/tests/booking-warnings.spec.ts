import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { createTestMachine, newJob, rpc } from "./print-helpers.ts";

/**
 * A booking on a step whose job sheet is not printed, or that nothing has reached yet, is warned
 * and booked anyway (PCKt003): the old system refuses it, RL One does not, by the owner's
 * decision of 2026-12-18 (docs/departures.md, "Booking rules"). The office's booking dialog,
 * batch bookings and the shop-floor tablet. Every record is a made-up ZZ one.
 */
test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 120_000 });

interface Job {
  readonly status: string;
  readonly operations: ReadonlyArray<{ readonly id: number; readonly bookedQty: number }>;
  readonly bookings: ReadonlyArray<{ readonly goodQty: number; readonly runHours: number }>;
}
const jobOf = (request: APIRequestContext, woNo: number) =>
  rpc<Job>(request, "getWorksOrder", { woNo });

/** An operator to book with, named after the job's customer. */
async function operatorFor(request: APIRequestContext, code: string) {
  const operatorCode = `ZZOP${code.slice(-4)}`;
  const operator = `ZZ Operator ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: operator,
  });
  return { operatorCode, operator };
}

test("the booking dialog warns that the job sheet is not printed, and books it", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  const { operator } = await operatorFor(request, code);

  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: "Book production" }).first().click();
  const book = page.getByRole("dialog", { name: "Book production" });
  await expect(book.getByRole("heading", { name: "Book production" })).toBeVisible();
  // Said before Book is pressed.
  await expect(book.getByTestId("booking-warning")).toContainText(
    "Job sheet not printed: book anyway?",
  );
  await book.getByRole("spinbutton", { name: "Good" }).fill("100");
  await book.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: operator }).click();
  // The stock is left for later here.
  await book.getByRole("spinbutton", { name: "Quantity to stock" }).fill("0");
  // One press books it: no second question.
  await book.getByRole("button", { name: "Book", exact: true }).click();
  await expect(book).toBeHidden();
  await expect.poll(async () => (await jobOf(request, woNo)).operations[0]!.bookedQty).toBe(100);
});

test("batch bookings warn on a line nothing has reached yet, and book it", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  const { operator } = await operatorFor(request, code);
  const second = await createTestMachine(request, { description: "ZZ test folder" });
  await rpc(request, "addJobOperation", { woNo, seq: 20, machineCode: second });
  await rpc(request, "markJobSheetPrinted", { woNo });

  await page.goto("/bookings/batch");
  await expect(page.getByRole("heading", { name: "Batch bookings", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  // The page renders on the server first: until React hydrates, typing is lost.
  await expect(async () => {
    await page.getByLabel("Job no.").fill(String(woNo));
    await page.getByRole("button", { name: "Add job" }).click();
    await expect(page.getByRole("textbox", { name: `Good, job ${woNo} step 20` })).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });

  const [step10, step20] = (await jobOf(request, woNo)).operations;
  const lines = page.getByRole("table", { name: "Batch lines" });
  // Step 10 is loaded by the printed sheet; step 20 waits for good from step 10.
  await expect(lines.locator(`[data-line="${step10!.id}"]`)).not.toContainText("book anyway?");
  await expect(
    lines.locator(`[data-line="${step20!.id}"]`).getByTestId("booking-warning"),
  ).toContainText("Nothing has reached this step from the one before it yet: book anyway?");

  await page.getByRole("textbox", { name: `Good, job ${woNo} step 20` }).fill("300");
  await page.getByRole("checkbox", { name: `Complete, job ${woNo} step 20` }).click();
  await page.getByRole("combobox", { name: "Operator", exact: true }).click();
  await page.getByRole("option", { name: operator }).click();
  await expect(page.getByText("They are booked with the rest when you press Book.")).toBeVisible();
  await page.getByRole("button", { name: "Book 1 line" }).click();
  await expect(page.getByText("Booked 1 line")).toBeVisible();
  const job = await jobOf(request, woNo);
  expect(job.operations[1]!.bookedQty).toBe(300);
  expect(job.operations[0]!.bookedQty).toBe(0);
});

test.describe("the tablet", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

  /** Plans an operation for today, or the last day the machine worked. */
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

  test("warns that the job sheet is not printed when starting and stopping, and books it", async ({
    page,
    request,
  }) => {
    const { code, woNo, machineCode } = await newJob(request);
    const { operator } = await operatorFor(request, code);
    const operationId = (await jobOf(request, woNo)).operations[0]!.id;
    await planToday(request, operationId);

    await page.goto(`/floor?machine=${machineCode}`);
    const list = page.getByRole("region", { name: "To run now" });
    await expect(list).toContainText(String(woNo), { timeout: 30_000 });
    await expect(list).toContainText("Job sheet not printed");
    await list
      .getByRole("button")
      .filter({ hasText: String(woNo) })
      .click();

    // Warned before starting, and it still starts.
    await expect(page.getByRole("heading", { name: "Ready to start" })).toBeVisible();
    await expect(page.getByTestId("booking-warning")).toContainText(
      "Job sheet not printed: start anyway?",
    );
    await page.getByRole("button", { name: "Start run" }).click();
    await page.getByRole("dialog").getByRole("button", { name: operator }).click();
    const panel = page.getByRole("region", { name: "Running timer" });
    await expect(panel.getByRole("heading")).toHaveText("Run");

    // Warned again where the run is counted and booked, and it is booked.
    await page.getByRole("button", { name: "Stop" }).click();
    const stop = page.getByRole("dialog");
    await expect(stop.getByTestId("booking-warning")).toContainText(
      "Job sheet not printed: book anyway?",
    );
    await stop.getByRole("textbox", { name: "Good" }).fill("250");
    await stop.getByRole("button", { name: "Stop and book" }).click();
    await expect(stop).toBeHidden();
    const job = await jobOf(request, woNo);
    expect(job.operations[0]!.bookedQty).toBe(250);
  });
});
