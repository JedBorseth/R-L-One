import type { QuotingMachine } from "../../Quote.ts";
import type { QuotingContext } from "../types.ts";
import { BOXES_RATES_KEY, type BoxMachineRate, boxesRates, machineCalc } from "./boxes/rates.ts";
import type { CustomRates, CustomWorkCentre } from "./custom.ts";

/**
 * Every machine RL has, for a Custom quote's operations (docs/quoting.md, "Every machine on a
 * Custom quote"). Nobody keeps a second list: beside its own work centres (Quoting rates ›
 * Custom), a Custom quote offers the Boxes rates' machines at those rates, and then each active
 * machine in Setup that no rate names, at Setup's own rate. The extra ones are added when a quote
 * is priced and never saved with the custom rate table, so a rate has one home.
 *
 * A machine with no rate is offered all the same, at $0: the form and the warnings say so
 * (`noCentreRate`), as a made-up figure would look like a real one.
 */

/** The key of a Boxes rates' machine on a custom operation: "box:aopack". */
export const BOX_CENTRE = "box:";
/** The key of a machine only Setup has: "machine:ZZ1". */
export const SETUP_CENTRE = "machine:";

/** Boxes rates' machines the custom table has a work centre for, by the centre's key. */
const OWN_CENTRE: Readonly<Record<string, string>> = {
  wc_flatbed: "flatbed",
  wc_rotary: "rotary",
  wc_slitter: "slitter",
};
const NOT_OFFERED: ReadonlySet<string> = new Set([...Object.values(OWN_CENTRE), "tbd"]);

/** The Boxes rates' machine a custom operation runs on, by its work centre's key; null for others. */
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
 * The custom rate table with every machine RL has. Its own work centres come first and stay as
 * they are, so a saved quote prices as it did; one that shares a Boxes rates' machine and names
 * none itself takes that machine, so its step reaches the route.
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

/** Where staff enter a work centre's rate. */
export const centreRateHome = (key: string): string =>
  key.startsWith(BOX_CENTRE)
    ? "on Quoting rates, under Boxes"
    : key.startsWith(SETUP_CENTRE)
      ? "in Setup › Machines"
      : "on Quoting rates, under Custom";

/** What to say of an operation whose work centre has no hourly rate; null when it has one. */
export const noCentreRate = (w: CustomWorkCentre): string | null =>
  w.ratePerHr > 0
    ? null
    : `${w.name} has no rate yet, so the price has nothing in it for this step. Enter its rate ${centreRateHome(w.key)}.`;
