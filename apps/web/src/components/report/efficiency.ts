import type { EfficiencyLine } from "@rl-one/domain";
import { roundTo } from "@/components/report/report";

type Line = EfficiencyLine;

export const sumOf = (rows: ReadonlyArray<Line>, pick: (l: Line) => number) =>
  rows.reduce((total, l) => total + pick(l), 0);

const stdHours = (l: Line) => l.stdSetupHours + l.stdRunHours;
export const actualHours = (l: Line) => l.setupHours + l.runHours;

/** Something was made on a step with no run speed: there is no standard to set its time against. */
export const noSpeed = (l: Line) => l.goodQty > 0 && l.stdRunHours === 0;

/**
 * Standard time over time booked (setup and run), percent, of the job steps that have both; null
 * when none has. A step counted without its time (booked by the office, or on other dates) would
 * lend its standard hours to the other jobs' time, and one with no run speed its time to their
 * standard, so each is left out whole.
 */
export const efficiencyOf = (rows: ReadonlyArray<Line>) => {
  const steps = new Map<string, Array<Line>>();
  for (const l of rows) {
    const key = `${l.machineCode}/${l.woNo}/${l.seq}`;
    steps.set(key, [...(steps.get(key) ?? []), l]);
  }
  const measured = [...steps.values()]
    .filter((lines) => !lines.some(noSpeed) && sumOf(lines, actualHours) > 0)
    .flat();
  const actual = sumOf(measured, actualHours);
  return actual > 0 ? roundTo((sumOf(measured, stdHours) / actual) * 100, 1) : null;
};
