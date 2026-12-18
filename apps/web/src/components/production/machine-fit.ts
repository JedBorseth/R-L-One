import {
  type JobFit,
  type JobMisfit,
  jobMisfits,
  keptAlternates,
  type Machine,
  type SheetSize,
  sheetOnMachine,
  type WorksOrder,
} from "@rl-one/domain";
import { resourceOf } from "@/components/planning/model";
import { formatInteger, inches } from "@/lib/format";

/**
 * A job against the machines' limits (OrderlineBOX's "outside machine tolerances"): its sheet,
 * a box's panels, its quantity and its board. Adding a step or moving one checks the machine
 * and offers the machines the job fits.
 */

/** What the machine limits read of a job. */
export const jobFitOf = (job: WorksOrder): JobFit => ({
  sheet:
    job.sheetWidth16ths === null || job.sheetLength16ths === null
      ? null
      : { width16ths: job.sheetWidth16ths, length16ths: job.sheetLength16ths },
  panels:
    job.panelLength16ths === null || job.panelWidth16ths === null
      ? null
      : { length16ths: job.panelLength16ths, width16ths: job.panelWidth16ths },
  quantity: job.quantity,
  numberUp: job.numberUp,
  blanks:
    job.blanksWidth16ths === null || job.blanksLength16ths === null
      ? null
      : { width16ths: job.blanksWidth16ths, length16ths: job.blanksLength16ths },
  tooling: {
    crossScoreLines: job.crossScoreLines,
    reverseScoreLines: job.reverseScoreLines,
    numberOutDeckle: job.numberOutDeckle,
  },
});

/**
 * The ways a job is outside a machine's limits, in sentences: "The 25" × 50" sheet is wider
 * than 20" for JSP. Its panels are larger than 40" for JSP."
 */
export const misfitSentence = (
  machineCode: string,
  fit: JobFit,
  misfits: ReadonlyArray<JobMisfit>,
  /** With it, a sheet the machine trims is described with its trim. */
  machine?: Machine,
): string => {
  const sheetWords: Array<string> = [];
  const others: Array<string> = [];
  for (const m of misfits) {
    switch (m.dimension) {
      case "width":
        sheetWords.push(`${m.limit === "max" ? "wider" : "narrower"} than ${inches(m.limit16ths)}`);
        break;
      case "length":
        sheetWords.push(`${m.limit === "max" ? "longer" : "shorter"} than ${inches(m.limit16ths)}`);
        break;
      case "chop":
        sheetWords.push(
          `${m.limit === "max" ? "longer" : "shorter"} than its ${inches(m.limit16ths)} cut length`,
        );
        break;
      case "panel":
        others.push(
          `Its panels are ${m.limit === "max" ? "larger" : "smaller"} than ${inches(m.limit16ths)} for ${machineCode}.`,
        );
        break;
      case "quantity":
        others.push(`The quantity is above ${machineCode}'s ${formatInteger(m.limitQty)} limit.`);
        break;
      case "board":
        others.push(
          `It runs less board than ${machineCode}'s ${formatInteger(m.limitFt2)} ft² minimum.`,
        );
        break;
      case "tools":
        others.push(`It needs ${m.needed} scoring tools; ${machineCode} takes ${m.limitCount}.`);
        break;
      case "reverseTools":
        others.push(
          `It needs ${m.needed} reverse scoring tools; ${machineCode} takes ${m.limitCount}.`,
        );
        break;
      case "knives":
        others.push(`It needs ${m.needed} knives; ${machineCode} takes ${m.limitCount}.`);
        break;
    }
  }
  const size = (s: SheetSize) => `${inches(s.width16ths)} × ${inches(s.length16ths)}`;
  const fed = machine ? sheetOnMachine(machine, fit) : fit.sheet;
  const trimmed =
    fed !== null &&
    (fit.sheet === null ||
      fed.width16ths !== fit.sheet.width16ths ||
      fed.length16ths !== fit.sheet.length16ths);
  const sheet =
    sheetWords.length > 0
      ? `The ${fit.sheet ? `${size(fit.sheet)} ` : ""}sheet${trimmed ? ` (${size(fed)} with ${machineCode}'s trim)` : ""} is ${sheetWords.join(", ")} for ${machineCode}.`
      : null;
  return [sheet, ...others].filter((t) => t !== null).join(" ");
};

/**
 * Machines that could take a step off `machineCode` and that the job fits: active, on the
 * same planning resource or running the same operation code.
 */
export function fittingMachines(
  machineCode: string,
  operationCode: string | null,
  fit: JobFit,
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<Machine> {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const resource = resourceOf(machineCode, byCode);
  const current = byCode.get(machineCode);
  const opCode = operationCode ?? current?.operationCode ?? null;
  const fits = (m: Machine | undefined): m is Machine =>
    m?.active === true && m.code !== machineCode && jobMisfits(m, fit).length === 0;
  // Its kept alternates first (WIPm002a), in their order, then the ones worked out.
  const kept = current
    ? keptAlternates(current, fit.sheet?.width16ths ?? null)
        .map((code) => byCode.get(code))
        .filter(fits)
    : [];
  const worked = machines
    .filter(
      (m) =>
        fits(m) &&
        !kept.includes(m) &&
        (resourceOf(m.code, byCode) === resource ||
          (opCode !== null && m.operationCode === opCode)),
    )
    .sort((a, b) => a.code.localeCompare(b.code));
  return [...kept, ...worked];
}

/** How a job sits on a machine: what is outside its limits, and where else it fits. */
export function machineCheck(
  machine: Machine | undefined,
  operationCode: string | null,
  fit: JobFit,
  machines: ReadonlyArray<Machine>,
): { readonly misfits: ReadonlyArray<JobMisfit>; readonly fitsOn: ReadonlyArray<Machine> } {
  const misfits = machine ? jobMisfits(machine, fit) : [];
  return {
    misfits,
    fitsOn:
      machine && misfits.length > 0
        ? fittingMachines(machine.code, operationCode, fit, machines)
        : [],
  };
}
