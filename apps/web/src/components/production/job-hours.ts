import type { JobOperation } from "@rl-one/domain";

/**
 * The machine hours a job's steps were planned to take against those booked on them: each step's
 * setup plus its planned quantity at its run speed. Down time is not in either. `noSpeed` names
 * the machines whose run can't be worked out, so their steps are planned at their setup only.
 */
export const plannedAndBookedHours = (
  steps: ReadonlyArray<
    Pick<
      JobOperation,
      "machineCode" | "setupMinutes" | "runSpeed" | "plannedQty" | "setupHours" | "runHours"
    >
  >,
) => {
  let planned = 0;
  let booked = 0;
  const noSpeed = new Set<string>();
  for (const s of steps) {
    planned += s.setupMinutes / 60;
    if (s.runSpeed > 0) planned += s.plannedQty / s.runSpeed;
    else noSpeed.add(s.machineCode);
    booked += s.setupHours + s.runHours;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { planned: round(planned), booked: round(booked), noSpeed: [...noSpeed] };
};
