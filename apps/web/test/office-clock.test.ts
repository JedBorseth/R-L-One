import { plantInstant } from "@rl-one/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { correctedText } from "@/components/production/booked-by";
import { clockDoubt, clockText, type OfficeClock } from "@/components/production/clock-hours";
import { bookingDoubt, madeOnDoubt, madeOnProblem } from "@/components/production/made-on";

const at = (text: string) => plantInstant(text)!;

/** A clock read at `read`, as the office is about to stop it at `until` or start it at `from`. */
const clock = (
  from: string,
  until: string,
  over: {
    readonly read?: string;
    readonly kind?: OfficeClock["kind"];
    readonly paused?: number;
    readonly pausedAt?: string;
  } = {},
): OfficeClock => {
  const startedAt = at(from);
  const on = (at(over.read ?? until).getTime() - startedAt.getTime()) / 1000;
  const pausedSeconds = (over.paused ?? 0) * 60;
  return {
    timer: {
      startedAt,
      elapsedSeconds: on - pausedSeconds,
      pausedSeconds,
      pausedAt: over.pausedAt ? at(over.pausedAt) : null,
    },
    kind: over.kind ?? "run",
    startedAt,
    until: at(until),
  };
};
const planned = { setupMinutes: 30, runSpeed: 1000, remainingQty: 2000 };

describe("what the office's stop books", () => {
  it("says the hours, and each day's share of a clock on past midnight", () => {
    expect(clockText(clock("2026-12-31T20:30", "2026-12-31T23:59"), false)).toBe("3 h 29 min");
    expect(clockText(clock("2026-12-31T21:00", "2027-01-01T02:00"), false)).toBe(
      "5 h: 3 h on 12/31/26 and 2 h on 01/01/27",
    );
    expect(clockText(clock("2026-12-29T12:00", "2027-01-01T12:00"), false)).toBe(
      "72 h over 4 days, each day's share on its own day",
    );
    expect(clockText(clock("2026-12-31T21:00", "2026-12-31T20:00"), true)).toBeNull();
  });

  it("leaves pauses out, and says about where it can't tell when they were", () => {
    const paused = { paused: 30, read: "2026-12-31T15:00" };
    expect(clockText(clock("2026-12-31T12:00", "2026-12-31T15:00", paused), false)).toBe(
      "2 h 30 min",
    );
    expect(clockText(clock("2026-12-31T12:00", "2026-12-31T14:00", paused), true)).toBe(
      "about 1 h 30 min",
    );
    // Paused at 1 p.m. and still: a stop before then takes nothing off.
    const standing = { paused: 120, pausedAt: "2026-12-31T13:00", read: "2026-12-31T15:00" };
    expect(clockText(clock("2026-12-31T12:00", "2026-12-31T15:00", standing), false)).toBe("1 h");
    expect(clockText(clock("2026-12-31T12:00", "2026-12-31T12:45", standing), true)).toBe("45 min");
  });

  it("is asked about by the tablet's rule, never for an ordinary night shift", () => {
    expect(clockDoubt(clock("2026-12-31T22:00", "2027-01-01T03:00"), false, planned)).toBeNull();
    expect(clockDoubt(clock("2026-12-31T12:00", "2027-01-01T08:00"), true, planned)).toBe(
      "That is 20 h of run, on since 12/31/26 12:00 p.m., and 2 h was planned.",
    );
    // The time ends in a full stop of its own.
    expect(clockDoubt(clock("2026-12-31T12:00", "2027-01-01T08:00"), true, null)).toBe(
      "That is 20 h of run, on since 12/31/26 12:00 p.m.",
    );
    expect(
      clockDoubt(clock("2026-12-31T08:00", "2026-12-31T12:00", { kind: "setup" }), true, null),
    ).toContain("That is 4 h of setup");
    // A year back is refused by the server, not asked.
    expect(clockDoubt(clock("2026-01-01T12:00", "2027-01-01T12:00"), true, planned)).toBeNull();
  });
});

describe("the day work was made, and the day it was put right", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Ten past midnight on New Year's Day at the plant.
    vi.setSystemTime(at("2027-01-01T00:10"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks about a day long before the job was raised, not one just before", () => {
    const job = { woNo: 90001, raisedOn: "2026-12-30" };
    expect(madeOnDoubt("2026-12-31", [job])).toBeNull();
    // Run yesterday, or last week, and its job raised after.
    expect(madeOnDoubt("2026-12-29", [job])).toBeNull();
    expect(madeOnDoubt("2026-12-23", [job])).toBeNull();
    expect(madeOnDoubt("2026-12-22", [job])).toContain("before job 90001 was raised");
    expect(madeOnProblem("2026-01-01")).toBeNull();
    expect(madeOnDoubt("2026-01-01", [job])).toBe(
      "Made on 01/01/26 is before job 90001 was raised, on 12/30/26.",
    );
    expect(madeOnDoubt("2026-12-23", [job, { woNo: 90002, raisedOn: "2026-12-31" }])).toContain(
      "job 90002",
    );
    expect(madeOnDoubt("2026-01-01", [job, job, { woNo: 90002, raisedOn: "2026-12-31" }])).toBe(
      "Made on 01/01/26 is before 2 of these jobs were raised: 90001, 90002.",
    );
    expect(madeOnDoubt("2026-01-01", [{ woNo: 90003 }])).toBeNull();
  });

  it("asks about more than a day's hours on a new booking, as on a correction", () => {
    const job = { woNo: 90001, raisedOn: "2026-12-30" };
    const line = (run: number | undefined, woNo = 90001) => ({ ...job, woNo, hours: [1, run] });
    expect(bookingDoubt("2026-12-31", [line(undefined)])).toBeNull();
    expect(bookingDoubt("2026-12-31", [line(24)])).toBeNull();
    expect(bookingDoubt("2026-12-31", [line(999)])).toBe("999 hours is more than a day.");
    // In a batch it says whose.
    expect(bookingDoubt("2026-12-31", [line(8), line(80, 90002)])).toBe(
      "Job 90002: 80 hours is more than a day.",
    );
    expect(bookingDoubt("2026-12-31", [line(80), line(80, 90002)])).toBe(
      "2 of these lines have more than a day's hours: job 90001, 90002.",
    );
    expect(bookingDoubt("2026-01-01", [line(80)])).toBe(
      "Made on 01/01/26 is before job 90001 was raised, on 12/30/26. 80 hours is more than a day.",
    );
  });

  it("says when a correction was made, where that was another day", () => {
    const bookedAt = at("2026-12-31T23:50");
    const by = { correctedBy: "ZZ Office", bookedAt };
    expect(correctedText({ ...by, createdAt: at("2026-12-31T23:59") })).toBe(
      "Corrected by ZZ Office",
    );
    expect(correctedText({ ...by, createdAt: at("2027-01-01T00:10") })).toBe(
      "Corrected by ZZ Office on 01/01/27",
    );
  });
});
