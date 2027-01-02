import type { QuotingMachine } from "../../Quote.ts";
import type { QuotingContext } from "../types.ts";
import { BOXES_RATES_KEY, type BoxMachineRate, boxesRates, machineCalc } from "./boxes/rates.ts";
import type { CustomRates, CustomWorkCentre } from "./custom.ts";

/**
 * A Custom quote offers, beside its own work centres, the Boxes rates' machines at those rates and
 * each active machine in Setup that no rate names (docs/quoting.md, "Every machine on a Custom
 * quote"). The extra ones are added when a quote is priced and never saved with the custom rate
 * table, so a rate has one home.
 *
 * A machine with no rate is offered at $0 and said to have none (`noCentreRate`).
 */

/** "box:aopack". */
export const BOX_CENTRE = "box:";
/** "machine:ZZ1". */
export const SETUP_CENTRE = "machine:";

/** The custom table's own work centres for Boxes rates' machines. */
const OWN_CENTRE: Readonly<Record<string, string>> = {
  wc_flatbed: "flatbed",
  wc_rotary: "rotary",
  wc_slitter: "slitter",
};
const NOT_OFFERED: ReadonlySet<string> = new Set([...Object.values(OWN_CENTRE), "tbd"]);

export const boxMachineOfCentre = (key: string): string | null =>
  key.startsWith(BOX_CENTRE) ? key.slice(BOX_CENTRE.length) : (OWN_CENTRE[key] ?? null);

const codeOf = (code: string | null | undefined): string => (code ?? "").trim().toUpperCase();

const boxCentre = (
  row: BoxMachineRate,
  machine: QuotingMachine | undefined,
  ctx: QuotingContext,
): CustomWorkCentre => ({
  key: `${BOX_CENTRE}${row.key}`,
  name: row.label,
  kind: "machine",
  // The row's hourly rate is for its whole crew.
  ratePerHr: machineCalc(row, ctx.settings).hourly,
  crew: Math.max(1, machine?.operators ?? 1),
  defaultSetupMin: Math.round(row.setupHrs * 60 * 10) / 10,
  defaultRunPerHr: row.pcsPerHr,
  unitLabel: row.basis === "sheet" ? "sheets" : "pcs",
  active: true,
  machineCode: row.machineCode,
});

const setupCentre = (m: QuotingMachine): CustomWorkCentre => {
  const crew = Math.max(1, m.operators);
  return {
    key: `${SETUP_CENTRE}${m.code}`,
    name: m.description.trim() || m.code,
    kind: "machine",
    ratePerHr: m.labourRate * crew + m.variableRate + m.fixedRate,
    crew,
    defaultSetupMin: m.setupMinutes,
    defaultRunPerHr: m.runSpeed,
    unitLabel: "pcs",
    active: true,
    machineCode: m.code,
  };
};

/**
 * Its own work centres come first and stay as they are, so a saved quote prices as it did; one
 * that shares a Boxes rates' machine and names none takes that machine.
 */
export const withEveryMachine = (rates: CustomRates, ctx: QuotingContext): CustomRates => {
  const boxes = boxesRates(ctx.savedRates(BOXES_RATES_KEY)).machines;
  const machines = ctx.machines ?? [];
  const byCode = new Map(machines.map((m) => [codeOf(m.code), m]));
  const own = rates.workcenters.map((w) => {
    if (codeOf(w.machineCode) !== "") return w;
    const shared = boxes.find((b) => b.key === OWN_CENTRE[w.key]);
    return shared?.machineCode ? { ...w, machineCode: shared.machineCode } : w;
  });
  const fromBoxes = boxes
    .filter((b) => !NOT_OFFERED.has(b.key))
    .map((b) => boxCentre(b, byCode.get(codeOf(b.machineCode)), ctx));
  const listed = [...own, ...fromBoxes];
  const named = new Set(listed.map((w) => codeOf(w.machineCode)));
  const others = machines.filter((m) => !named.has(codeOf(m.code))).map(setupCentre);
  return { ...rates, workcenters: [...listed, ...others] };
};

export const noCentreRate = (w: CustomWorkCentre): string | null =>
  w.ratePerHr > 0
    ? null
    : `${w.name} has no rate yet, so the price has nothing in it for this step. Enter its rate ${
        w.key.startsWith(BOX_CENTRE)
          ? "on Quoting rates, under Boxes"
          : w.key.startsWith(SETUP_CENTRE)
            ? "in Setup › Machines"
            : "on Quoting rates, under Custom"
      }.`;
