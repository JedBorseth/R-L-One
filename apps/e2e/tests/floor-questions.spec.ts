import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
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
  return { ...job, first: first!, step, timer, operator };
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
  await dialog.getByRole("textbox", { name: "Minutes" }).click();
  for (const key of ["4", "5"]) {
    await dialog.getByRole("button", { name: key, exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Book 45 min" }).click();
  await expect(dialog).toBeHidden();
  const panel = page.getByRole("region", { name: "Running timer" });
  await expect(panel.getByRole("heading")).toHaveText("Run");
  await expect(page.getByRole("timer")).toHaveText(/^00:\d\d$/);
  expect((await jobOf(request, woNo)).bookings).toMatchObject([{ setupHours: 0.75 }]);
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
