import type { JobOperation } from "@rl-one/domain";
import { expect, it } from "vitest";
import { opState } from "../src/components/production/step-state.ts";

const step = (facts: Partial<JobOperation>) =>
  ({
    completedAt: null,
    outsideProcessCode: null,
    plannedOn: null,
    bookedQty: 0,
    scrappedQty: 0,
    setupHours: 0,
    runHours: 0,
    downHours: 0,
    bookingCount: 0,
    ...facts,
  }) as JobOperation;

it("runs only while a clock is on it", () => {
  expect(opState(step({}), true)).toBe("running");
  expect(opState(step({ bookedQty: 40, bookingCount: 1 }), false)).toBe("started");
  expect(opState(step({ setupHours: 0.5, bookingCount: 1 }), false)).toBe("started");
});

it("has not started once its only booking is corrected to nothing", () => {
  expect(opState(step({ bookingCount: 2 }), false)).toBe("unplanned");
});
