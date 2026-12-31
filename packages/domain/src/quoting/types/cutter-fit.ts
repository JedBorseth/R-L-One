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
