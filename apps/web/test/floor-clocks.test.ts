import type { ProductionBooking } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { bookedElsewhere } from "@/components/floor/booked-elsewhere";
import { longClock } from "@/components/floor/long-clock";

const now = new Date("2026-12-31T20:00:00Z");
const hours = (n: number) => n * 3600;
const ask = (
  kind: "setup" | "run" | "down",
  seconds: number,
  job: { setupMinutes?: number; runSpeed?: number; remainingQty?: number } | null = {},
  pausedFor = 0,
  at = now,
) =>
  longClock({
    timer: { kind, startedAt: new Date(at.getTime() - (seconds + pausedFor) * 1000) },
    job: job && { setupMinutes: 0, runSpeed: 0, remainingQty: 0, ...job },
    seconds,
    pausedFor,
    now: at,
  });

describe("a clock that looks forgotten", () => {
  it("is one far past its standard, never one a little over", () => {
    expect(ask("setup", hours(1.9), { setupMinutes: 15 })).toBeNull();
    expect(ask("setup", hours(6.3), { setupMinutes: 30 })).toEqual({ plannedMinutes: 30 });
    expect(ask("setup", hours(4), { setupMinutes: 90 })).toBeNull();
    expect(ask("setup", hours(3))).toEqual({ plannedMinutes: null });
    const run = { runSpeed: 1000, remainingQty: 2000 };
    expect(ask("run", hours(5), run)).toBeNull();
    expect(ask("run", hours(6.5), run)).toEqual({ plannedMinutes: 120 });
  });

  it("is one past a full day where nothing says how long it takes", () => {
    expect(ask("run", hours(7.5))).toBeNull();
    expect(ask("run", hours(8.5))).toEqual({ plannedMinutes: null });
    expect(ask("down", hours(9), null)).toBeNull();
    expect(ask("down", hours(12.5), null)).toEqual({ plannedMinutes: null });
  });

  it("is one left on, or paused, since an earlier day", () => {
    // 20:00 UTC is 1 p.m. in the plant: 14 hours before is the day before.
    expect(ask("setup", hours(1.5), { setupMinutes: 60 }, hours(13))).not.toBeNull();
    expect(ask("run", 1800, { runSpeed: 1, remainingQty: 100 })).toBeNull();
    // Started at 9 p.m. and still on at 6:30 a.m., when the day shift comes in.
    const morning = new Date("2027-01-01T13:30:00Z");
    const long = { runSpeed: 1000, remainingQty: 5000 };
    expect(ask("run", hours(9.5), long, 0, morning)).toEqual({ plannedMinutes: 300 });
    expect(ask("down", hours(9.5), null, 0, morning)).not.toBeNull();
  });

  it("is not one that only ran past midnight, on a night shift", () => {
    // 07:12 UTC is 12:12 a.m. in the plant, and 1 a.m. is 08:00.
    const justAfter = new Date("2027-01-01T07:12:00Z");
    expect(
      ask("run", hours(1) + 5, { runSpeed: 1000, remainingQty: 1000 }, 0, justAfter),
    ).toBeNull();
    expect(ask("run", hours(1) + 5, {}, 0, justAfter)).toBeNull();
    expect(ask("down", hours(1.5), null, 0, justAfter)).toBeNull();
    const atSix = new Date("2027-01-01T13:00:00Z");
    expect(ask("run", hours(7.5), { runSpeed: 1000, remainingQty: 5000 }, 0, atSix)).toBeNull();
    // What was planned still says when it is far over.
    expect(ask("setup", hours(3), { setupMinutes: 30 }, 0, justAfter)).toEqual({
      plannedMinutes: 30,
    });
  });
});

describe("a run another screen ended", () => {
  const timer = {
    id: 7,
    kind: "run",
    operationId: 3,
    startedAt: new Date("2026-12-31T18:00:00Z"),
  } as const;
  const booking = (over: Partial<ProductionBooking>) =>
    ({
      operationId: 3,
      goodQty: 36,
      scrapQty: 0,
      operatorCode: "ZZO",
      bookedAt: new Date("2026-12-31T19:57:00Z"),
      idempotencyKey: "timer:7",
      ...over,
    }) as ProductionBooking;
  const say = (bookings: ReadonlyArray<ProductionBooking> | null) =>
    bookedElsewhere(timer, bookings, () => "ZZ Operator", "2026-12-31" as never);

  it("says who booked how many, when, and never to start again", () => {
    const text = say([booking({}), booking({ operationId: 4, goodQty: 999 })]);
    expect(text).toMatch(/^36 good already booked by ZZ Operator at 12:57\sp\.m\./);
    expect(text).toContain("not booked as well");
    for (const t of [text, say(null), say([])]) expect(t).not.toMatch(/start/i);
  });

  it("adds up counts booked since the clock started, and says when there are none", () => {
    expect(
      say([booking({ goodQty: 20, scrapQty: 2 }), booking({ goodQty: 16, idempotencyKey: "x" })]),
    ).toMatch(/^36 good and 2 scrap already booked/);
    const earlier = booking({
      idempotencyKey: "timer:6",
      bookedAt: new Date("2026-12-31T17:00:00Z"),
    });
    expect(say([earlier])).toContain("no count was booked");
  });
});
