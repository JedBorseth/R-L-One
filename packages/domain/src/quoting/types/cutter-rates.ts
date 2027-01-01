import { benefitsTotal, num } from "../common.ts";
import { machineFigures } from "../machine-rates.ts";
import type { BaseInputs, QuoteEngine, QuotingContext } from "../types.ts";
import { DIE_CUTTER_LABELS } from "./boxes/geometry.ts";
import type { DieCutter } from "./boxes/inputs.ts";
import { BOXES_RATES_KEY, boxesRates, machineCalc } from "./boxes/rates.ts";
import { customRates } from "./custom.ts";
import { partitionRates } from "./partition/rates.ts";

/**
 * What a die cutter costs an hour and where that figure is entered (docs/quoting.md, "One die
 * cutter, one rate"). Boxes, partitions and Custom quotes each have a rate row of their own for
 * the same machine, so the three can differ until every row names the RL One machine and Setup ›
 * Machines has its rate. The costing says which rate it used, and what the others are.
 */

/** The quote types that have a die cutter rate of their own, as staff know them. */
export type CutterRateTable = "Boxes" | "Partitions" | "Custom";

export interface CutterRate {
  readonly table: CutterRateTable;
  /** $ an hour as the quote type prices it, whatever it adds in it. */
  readonly hourly: number;
  /** "Setup › Machines (ZZ1)", or "Quoting rates › Boxes, $150.00 plus 20.00% benefits". */
  readonly from: string;
}

/** The die cutters more than one table rates. */
export const RATED_CUTTERS = ["rotary", "flatbed", "handfed"] as const satisfies ReadonlyArray<
  Exclude<DieCutter, "jumbo">
>;

const CUSTOM_CENTRE: Readonly<Partial<Record<DieCutter, string>>> = {
  rotary: "wc_rotary",
  flatbed: "wc_flatbed",
};

const dollars = (v: number) => `$${v.toFixed(2)}`;

/** Each table's rate for a die cutter; a table with no rate for it is left out. */
export const cutterRates = (cutter: DieCutter, ctx: QuotingContext): ReadonlyArray<CutterRate> => {
  const benefits = benefitsTotal(ctx.settings);
  const from = (
    table: CutterRateTable,
    code: string | null | undefined,
    wages: number,
    burdened: boolean,
  ) => {
    const named = code?.trim().toUpperCase();
    const machine = named ? ctx.machines?.find((m) => m.code.toUpperCase() === named) : undefined;
    if (machine && machineFigures(machine) !== null) return `Setup › Machines (${machine.code})`;
    return burdened && benefits > 0
      ? `Quoting rates › ${table}, ${dollars(wages)} plus ${(benefits * 100).toFixed(2)}% benefits`
      : `Quoting rates › ${table}`;
  };
  const box = boxesRates(ctx.savedRates(BOXES_RATES_KEY)).machines.find((m) => m.key === cutter);
  const part = cutter === "jumbo" ? undefined : partitionRates(ctx).machines[cutter];
  const centre = customRates(ctx).workcenters.find((w) => w.key === CUSTOM_CENTRE[cutter]);
  const rates: ReadonlyArray<CutterRate | null> = [
    box
      ? {
          table: "Boxes",
          hourly: machineCalc(box, ctx.settings).hourly,
          from: from("Boxes", box.machineCode, num(box.wages), !box.noBen),
        }
      : null,
    part
      ? {
          table: "Partitions",
          hourly: num(part.wages) * (1 + (part.noBen ? 0 : benefits)) + num(part.machine),
          from: from("Partitions", part.machineCode, num(part.wages), !part.noBen),
        }
      : null,
    centre
      ? {
          table: "Custom",
          hourly: centre.ratePerHr,
          from: from("Custom", centre.machineCode, centre.ratePerHr, false),
        }
      : null,
  ];
  return rates.filter((r): r is CutterRate => r !== null && r.hourly > 0);
};

/** "$150.00 on Partitions quotes and $100.00 on Custom ones", those that differ from `than`. */
const others = (rates: ReadonlyArray<CutterRate>, than: number) => {
  const differ = rates.filter((r) => Math.abs(r.hourly - than) >= 0.005);
  return differ.map((r) => `${dollars(r.hourly)} on ${r.table} quotes`).join(" and ");
};

/** A die cutter whose rate is not the same on every quote type, in words; null when it is. */
export const cutterRatesDiffer = (cutter: DieCutter, ctx: QuotingContext): string | null => {
  const rates = cutterRates(cutter, ctx);
  const [first] = rates;
  return first === undefined || others(rates, first.hourly) === ""
    ? null
    : `${DIE_CUTTER_LABELS[cutter]} die cutter: ${rates
        .map((r) => `${dollars(r.hourly)} an hour on ${r.table} quotes (${r.from})`)
        .join(", ")}.`;
};

/** `engine` with the hourly rate of each die cutter it runs, and where it comes from, in its costing. */
export const withCutterRate = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  table: CutterRateTable,
  cuttersOf: (inputs: I) => ReadonlyArray<DieCutter>,
): QuoteEngine<I> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const said = [...new Set(cuttersOf(inputs))].flatMap((cutter) => {
      const rates = cutterRates(cutter, ctx);
      const own = rates.find((r) => r.table === table);
      if (!own) return [];
      const differ = others(rates, own.hourly);
      return [
        {
          label: `${DIE_CUTTER_LABELS[cutter]} die cutter rate`,
          value: `${dollars(own.hourly)} an hour, from ${own.from}${differ === "" ? "" : `. The same machine is ${differ}`}`,
        },
      ];
    });
    return said.length === 0 ? result : { ...result, summary: [...result.summary, ...said] };
  },
});
