import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { fillMoment } from "./dates.ts";
import { newJob, rpc } from "./print-helpers.ts";

/**
 * A tablet or office computer set to US Pacific time, an hour behind the plant in winter since
 * British Columbia stopped changing its clocks: it shows the plant's times, and a time typed on
 * it is the plant's.
 */
test.use({
  storageState: STAFF_STATE,
  timezoneId: "America/Los_Angeles",
  viewport: { width: 1680, height: 900 },
});

const HOUR = 3_600_000;
/** The plant's clock, worked out here and not by the app: 7 hours behind UTC. */
const plant = (at: Date) => new Date(at.getTime() - 7 * HOUR).toISOString();
/** "12/31/26 2:48 p.m." */
const shown = (at: Date) => {
  const [, yy, mm, dd, hh, min] = /^\d\d(\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(plant(at))!;
  const hour = Number(hh);
  return `${mm}/${dd}/${yy} ${hour % 12 || 12}:${min} ${hour < 12 ? "a.m." : "p.m."}`;
};

interface Job {
  readonly operations: ReadonlyArray<{ readonly id: number }>;
  readonly bookings: ReadonlyArray<{
    readonly bookedAt: string;
    readonly goodQty: number;
    readonly runHours: number;
  }>;
}

test("a device in another time zone shows and takes the plant's times", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request);
  const operatorCode = `ZZOP${code.slice(-4)}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operatorCode,
    description: `ZZ Operator ${code}`,
  });
  const job = () => rpc<Job>(request, "getWorksOrder", { woNo });
  const step = (await job()).operations[0]!;
  await rpc(request, "startTimer", {
    machineCode,
    operationId: step.id,
    kind: "run",
    operatorCode,
  });

  // The run really started three hours ago: typed as the clock on the wall said then.
  await page.goto(`/production/${woNo}`);
  const clock = page.getByRole("list", { name: "Running timers" }).getByRole("listitem");
  const started = new Date(Math.floor((Date.now() - 3 * HOUR) / 60_000) * 60_000);
  await clock.getByRole("button", { name: "Correct" }).click();
  const dialog = page.getByRole("dialog");
  await fillMoment(dialog, "Started at", plant(started).slice(0, 16));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(clock).toContainText(`since ${shown(started)}`);
  await expect(clock.getByRole("timer")).toHaveText(/^3:0\d:\d\d$/);

  // It stopped an hour and a half later, again typed.
  const stopped = new Date(started.getTime() + 1.5 * HOUR);
  await clock.getByRole("button", { name: "Stop" }).click();
  await dialog.getByLabel("Good").fill("40");
  await fillMoment(dialog, "Stopped at", plant(stopped).slice(0, 16));
  // A part of the run, so the step is left open: a run stopped here completes it otherwise.
  await dialog.getByRole("checkbox", { name: "Operation complete" }).click();
  await dialog.getByRole("button", { name: "Stop and book" }).click();
  await expect(dialog).toBeHidden();
  // Started before the plant's midnight and stopped after it, each day has its own booking.
  const { bookings } = await job();
  const booking = bookings.find((b) => b.goodQty === 40);
  expect(new Date(booking!.bookedAt)).toEqual(stopped);
  expect(bookings.reduce((sum, b) => sum + b.runHours, 0)).toBeCloseTo(1.5, 2);
  const booked = page.getByRole("row").filter({ hasText: operatorCode });
  await expect(booked).toHaveCount(bookings.length);
  await expect(booked.filter({ hasText: shown(stopped) })).toBeVisible();
  const status = page.locator('[data-col="status"]').filter({ hasText: "Started" });
  await expect(status).toBeVisible();

  // Taken back to nothing: the correction says who made it, and the step has not started.
  for (const { bookedAt } of bookings) {
    await booked
      .filter({ hasText: shown(new Date(bookedAt)) })
      .getByRole("button", { name: /^Edit booking of/ })
      .click();
    await dialog.getByRole("spinbutton", { name: "Good" }).fill("0");
    await dialog.getByRole("spinbutton", { name: "Run hours" }).fill("0");
    await dialog.getByRole("button", { name: "Save correction" }).click();
    await expect(dialog).toBeHidden();
  }
  await expect(
    page.getByRole("row").filter({ hasText: "Corrected by" }).filter({ hasText: "-40" }),
  ).toBeVisible();
  await expect(status).toBeHidden();
});
