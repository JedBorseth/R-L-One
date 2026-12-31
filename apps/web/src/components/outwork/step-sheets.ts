import type { JobOperation, Machine, WorksOrder } from "@rl-one/domain";

/** Machines that cut the blanks out of the sheet: before them a job runs as sheets. */
const CUTS = ["die_cutter", "slotter", "slitter"] as const;
/** A guillotine cuts pads and partitions out of the sheet. No capability says so: its name does. */
const GUILLOTINE = /guillotine/i;

/** The job's sheets a supplier's step works on, when it comes before they are cut. */
export interface StepSheets {
  readonly sheets: number;
  /** Boxes (or other pieces) those sheets make. */
  readonly makes: number;
  readonly numberUp: number;
}

/**
 * The sheets a step still has to do, when the job reaches it as sheets: a step of ours that cuts
 * the blanks comes after it. A laminator sent boxes to count would laminate twice the sheets of a
 * 2-up job. Null when the step comes after cutting, or nothing says how the sheet is cut. A
 * guillotine before a step that a die cutter still follows only squares the sheet: it is a sheet
 * yet.
 */
export const stepSheets = (
  job: Pick<WorksOrder, "operations" | "quantity" | "numberUp" | "boardLayout">,
  operationId: number,
  machines: ReadonlyArray<Pick<Machine, "code" | "description" | "capabilities">>,
): StepSheets | null => {
  const step = job.operations.find((op) => op.id === operationId);
  if (!step || job.quantity <= 0) return null;
  const machineOf = (op: JobOperation) => machines.find((m) => m.code === op.machineCode);
  const cuts = (op: JobOperation) =>
    (machineOf(op)?.capabilities ?? []).some((c) => (CUTS as ReadonlyArray<string>).includes(c));
  // A supplier's step can stand on our guillotine without being cut there.
  const guillotines = (op: JobOperation) =>
    !op.outsideProcessCode && GUILLOTINE.test(machineOf(op)?.description ?? "");
  const before = job.operations.filter((op) => op.seq < step.seq);
  const after = job.operations.filter((op) => op.seq > step.seq);
  const dieCutAfter = after.some(cuts);
  const cutBefore = before.some(cuts) || (before.some(guillotines) && !dieCutAfter);
  if (cutBefore || !(dieCutAfter || after.some(guillotines))) return null;
  const makes = step.remainingQty > 0 ? step.remainingQty : step.plannedQty;
  const perBox = job.boardLayout ? job.boardLayout.blanks / job.quantity : 1;
  const sheets = Math.ceil((makes * perBox) / job.numberUp);
  return sheets > 0 ? { sheets, makes, numberUp: job.numberUp } : null;
};
