import { type SheetMisfit, sheetMisfits } from "../../Estimating.ts";
import { inchesText } from "../../Inches.ts";
import type { BaseInputs, QuoteEngine, QuotingContext } from "../types.ts";
import { DIE_CUTTER_LABELS } from "./boxes/geometry.ts";
import type { DieCutter } from "./boxes/inputs.ts";

/**
 * Whether the sheet a die cut quote asks for goes through its die cutter: the sheet limits typed
 * on Setup › Machines for the machine its rate row names (docs/quoting.md, "Die cut sheets and the
 * machine"). A warning, never a refusal. A machine with no limits is said to have none, so nobody
 * takes silence for a sheet that fits.
 */

const sixteenths = (inches: number) => Math.round(inches * 16);

const misfitText = (m: SheetMisfit) =>
  `${m.limit === "max" ? "over" : "under"} the ${inchesText(m.limit16ths / 16)} in ${m.limit === "max" ? "most" : "least"} it takes in ${m.dimension}`;

/** A machine a box quote runs on: what staff call it, and the RL One machine its rate row names. */
export interface FitMachine {
  readonly label: string;
  readonly code: string | null;
}

type Limits = Parameters<typeof sheetMisfits>[0];

const limitsOf = (code: string | null, ctx: QuotingContext): Limits | null => {
  const named = code?.trim().toUpperCase();
  const m = named ? ctx.machines?.find((x) => x.code.toUpperCase() === named) : undefined;
  if (!m) return null;
  const limits = {
    minSheetWidth16ths: m.minSheetWidth16ths ?? null,
    maxSheetWidth16ths: m.maxSheetWidth16ths ?? null,
    minSheetLength16ths: m.minSheetLength16ths ?? null,
    maxSheetLength16ths: m.maxSheetLength16ths ?? null,
  };
  return Object.values(limits).every((v) => v === null) ? null : limits;
};

/** What the price panel calls the line that says whether the blank fits. */
export const FITS_MACHINES = "Fits the machines";

/**
 * Whether a box's blank goes through the machines ticked on its quote, by the same limits as a die
 * cut sheet's. A machine with none is named, and so is a quote with no machine: a box is never
 * priced as if somebody had checked that it can be made. The blank may be fed either way round.
 */
export const withBlankFit = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  machinesOf: (inputs: I, ctx: QuotingContext) => ReadonlyArray<FitMachine>,
  blankOf: (inputs: I, ctx: QuotingContext) => { readonly w: number; readonly l: number },
): QuoteEngine<I> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const blank = blankOf(inputs, ctx);
    if (!(blank.w > 0 && blank.l > 0)) return result;
    const machines = machinesOf(inputs, ctx).map((m) => ({ ...m, limits: limitsOf(m.code, ctx) }));
    const unchecked = machines.filter((m) => m.limits === null).map((m) => m.label);
    const size = `${inchesText(blank.w)} × ${inchesText(blank.l)}`;
    const warnings = machines.flatMap(({ label, limits }) => {
      if (limits === null) return [];
      const [w, l] = [sixteenths(blank.w), sixteenths(blank.l)];
      const asIs = sheetMisfits(limits, { width16ths: w, length16ths: l });
      const turned = sheetMisfits(limits, { width16ths: l, length16ths: w });
      return asIs.length === 0 || turned.length === 0
        ? []
        : [`The ${size} blank may not fit the ${label}: ${asIs.map(misfitText).join(", and ")}.`];
    });
    const value =
      machines.length === 0
        ? "Not checked: no machine is ticked"
        : unchecked.length === 0
          ? warnings.length === 0
            ? "Yes, by the limits in Setup › Machines"
            : "No: see the warning"
          : `Not checked for ${unchecked.join(", ")}: no sheet limits in Setup › Machines`;
    return {
      ...result,
      summary: [...result.summary, { label: FITS_MACHINES, value }],
      warnings: [...result.warnings, ...warnings],
    };
  },
});

export const withCutterFit = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  /** The cutter the inputs are die cut on; null when they are not die cut. */
  cutterOf: (inputs: I) => DieCutter | null,
  /** The RL One machine code each cutter's rate row names. */
  codeOf: (cutter: DieCutter, ctx: QuotingContext) => string | null | undefined,
): QuoteEngine<I> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const cutter = cutterOf(inputs);
    const code = cutter && codeOf(cutter, ctx)?.trim().toUpperCase();
    const machine = code ? ctx.machines?.find((m) => m.code.toUpperCase() === code) : undefined;
    if (!cutter || !machine) return result;
    const name = DIE_CUTTER_LABELS[cutter];
    const limits = {
      minSheetWidth16ths: machine.minSheetWidth16ths ?? null,
      maxSheetWidth16ths: machine.maxSheetWidth16ths ?? null,
      minSheetLength16ths: machine.minSheetLength16ths ?? null,
      maxSheetLength16ths: machine.maxSheetLength16ths ?? null,
    };
    if (Object.values(limits).every((v) => v === null)) {
      return {
        ...result,
        summary: [
          ...result.summary,
          {
            label: "Fits the machine",
            value: `Not checked: ${name} has no sheet limits in Setup › Machines`,
          },
        ],
      };
    }
    const sheets = result.columns.flatMap((c) => c.orderSheets);
    const warnings = sheets.flatMap(({ sheetW, sheetL }) => {
      const out = sheetMisfits(limits, {
        width16ths: sixteenths(sheetW),
        length16ths: sixteenths(sheetL),
      });
      return out.length === 0
        ? []
        : [
            `The ${inchesText(sheetW)} × ${inchesText(sheetL)} sheet may not fit the ${name}: ${out.map(misfitText).join(", and ")}. Change the number out or the machine.`,
          ];
    });
    return warnings.length === 0
      ? result
      : { ...result, warnings: [...new Set([...result.warnings, ...warnings])] };
  },
});
