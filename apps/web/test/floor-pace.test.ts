import { describe, expect, it } from "vitest";
import { minutesText, runPace, setupPace } from "../src/components/floor/pace.ts";

describe("shop-floor pace", () => {
  it("says what a run should have made and how long is left", () => {
    expect(runPace({ elapsedSeconds: 1800, runSpeed: 4000, remainingQty: 5000 })).toEqual({
      expected: 2000,
      minutesLeft: 45,
    });
  });

  it("stops at what was left to make", () => {
    expect(runPace({ elapsedSeconds: 7200, runSpeed: 4000, remainingQty: 5000 })).toEqual({
      expected: 5000,
      minutesLeft: 0,
    });
  });

  it("says nothing without a run speed or anything left", () => {
    expect(runPace({ elapsedSeconds: 60, runSpeed: 0, remainingQty: 10 })).toBeNull();
    expect(runPace({ elapsedSeconds: 60, runSpeed: 100, remainingQty: 0 })).toBeNull();
  });

  it("counts earlier setup on the job, and goes negative when it runs over", () => {
    expect(setupPace({ elapsedSeconds: 600, bookedHours: 0.25, plannedMinutes: 50 })).toEqual({
      used: 0.5,
      minutesLeft: 25,
    });
    expect(setupPace({ elapsedSeconds: 3600, bookedHours: 0, plannedMinutes: 50 })).toEqual({
      used: 1,
      minutesLeft: -10,
    });
    expect(setupPace({ elapsedSeconds: 60, bookedHours: 0, plannedMinutes: 0 })).toBeNull();
  });

  it("writes minutes as people say them", () => {
    expect([0, 45, 59.7, 80, 120].map(minutesText)).toEqual([
      "0 min",
      "45 min",
      "1 h",
      "1 h 20 min",
      "2 h",
    ]);
  });
});
