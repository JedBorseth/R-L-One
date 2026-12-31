import { describe, expect, it } from "vitest";
import {
  completePayload,
  isComplete,
  runTogetherWith,
  shortOfPlan,
} from "../src/components/production/operation-complete.ts";

const op = { plannedQty: 1000, bookedQty: 0, last: false };
const last = { ...op, last: true };

describe("Operation complete", () => {
  it("follows the good quantity until somebody sets it", () => {
    expect(isComplete(null, 600)).toBe(true);
    expect(isComplete(null, 0)).toBe(false);
    expect(isComplete(false, 600)).toBe(false);
    expect(isComplete(true, 0)).toBe(true);
  });

  it("says how far short of the plan the step is", () => {
    expect(shortOfPlan(op, 600)).toBe(
      "400 short of the 1,000 planned. Untick if you are running the rest later.",
    );
    expect(shortOfPlan({ ...op, bookedQty: 400 }, 600)).toBeNull();
    expect(shortOfPlan(op, 1100)).toBeNull();
    expect(shortOfPlan({ ...op, plannedQty: 0 }, 5)).toBeNull();
  });

  it("completes the step, but never where nothing good was made", () => {
    expect(completePayload(null, 600, op)).toEqual({ completeOperation: true });
    expect(completePayload(null, 600, last)).toEqual({ completeOperation: true });
    expect(completePayload(null, 1000, op)).toEqual({ completeOperation: true });
    expect(completePayload(null, 0, last)).toEqual({});
    expect(completePayload(null, 0, { ...last, bookedQty: 1000 })).toEqual({});
  });

  it("leaves a last step that reaches its plan to complete itself", () => {
    expect(completePayload(null, 1000, last)).toEqual({});
    expect(completePayload(null, 400, { ...last, bookedQty: 600 })).toEqual({});
  });

  it("sends a choice made by hand as it stands", () => {
    expect(completePayload(false, 1000, last)).toEqual({ completeOperation: false });
    expect(completePayload(true, 1000, last)).toEqual({ completeOperation: true });
    expect(completePayload(true, 0, op)).toEqual({ completeOperation: true });
  });
});

describe("Run together with it", () => {
  const step = (seq: number, plannedQty = 1000, handWork = false) => ({
    seq,
    plannedQty,
    handWork,
  });

  it("offers the earlier steps the same count fits, in their order", () => {
    const [cut, print, sheets, bench, glue] = [
      step(20),
      step(10),
      step(5, 500),
      step(15, 1000, true),
      step(30),
    ] as const;
    const open = [glue, cut, sheets, bench, print];
    expect(runTogetherWith(glue, open)).toEqual([print, cut]);
    expect(runTogetherWith(print, open)).toEqual([]);
    expect(runTogetherWith(undefined, open)).toEqual([]);
  });
});
