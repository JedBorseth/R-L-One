import { expect, it } from "vitest";
import { type EfficiencyLine, efficiencyOf } from "../src/index.ts";

const line = (woNo: number, over: Partial<EfficiencyLine>) =>
  ({
    machineCode: "ZZGLU",
    woNo,
    seq: 10,
    goodQty: 100,
    setupHours: 0,
    runHours: 0,
    stdSetupHours: 0,
    stdRunHours: 0,
    ...over,
  }) as EfficiencyLine;

it("sets a job's standard time against that job's own hours, never another's", () => {
  const timed = line(1, { runHours: 2, stdRunHours: 1 });
  const uncounted = line(2, { goodQty: 0, runHours: 6 });
  const untimed = line(3, { stdRunHours: 5 });
  const noSpeed = line(4, { runHours: 3 });
  expect(efficiencyOf([timed]).rate).toBe(0.5);
  // Boxes counted with no time booked, and a machine with no speed, are no part of it.
  expect(efficiencyOf([timed, untimed, noSpeed]).rate).toBe(0.5);
  expect(efficiencyOf([untimed]).rate).toBeNull();
  // Time with nothing made is time lost.
  expect(efficiencyOf([timed, uncounted]).rate).toBe(0.125);
  // A step's time and count on two days are one job's.
  expect(
    efficiencyOf([
      line(5, { goodQty: 0, setupHours: 1 }),
      line(5, { stdSetupHours: 0.5, stdRunHours: 0.5 }),
    ]),
  ).toMatchObject({ steps: 1, standardHours: 1, actualHours: 1, rate: 1 });
});
