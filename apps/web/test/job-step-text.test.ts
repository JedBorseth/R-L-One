import type { JobStep } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  stepLine,
  stepSentence,
  stepStatusShort,
} from "../src/components/production/job-step-text";

const step = (state: JobStep["state"], waitsFor: JobStep["waitsFor"] = null, of = 3): JobStep =>
  ({ no: 2, of, state, waitsFor }) as JobStep;

describe("a job's step in words", () => {
  it("says which step it is and whether it is the one to run", () => {
    const first = { no: 1, machineCode: "ZZA" };
    expect(stepSentence(step("current"))).toBe("Step 2 of 3, the current step");
    expect(stepSentence(step("later", first))).toBe("Step 2 of 3, after step 1, ZZA");
    expect(stepSentence(step("started", first))).toBe(
      "Step 2 of 3, in progress; step 1, ZZA is not finished",
    );
    expect(stepSentence(step("done"))).toBe("Step 2 of 3, all booked");
    expect(stepLine(step("current"))).toBe("Step 2/3, current step");
    expect(stepLine(step("later", first))).toBe("Step 2/3, after step 1, ZZA");
    expect(stepStatusShort(step("later", first))).toBe("After 1: ZZA");
  });

  it("says nothing for a job of one step", () => {
    expect(stepSentence(step("current", null, 1))).toBe("");
    expect(stepLine(step("current", null, 1))).toBe("");
    expect(stepLine(undefined)).toBe("");
  });
});
