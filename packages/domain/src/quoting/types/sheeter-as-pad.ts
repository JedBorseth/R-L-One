import { inchesText, intText, num, unitPriceText } from "../common.ts";
import type { CalcResult, QuoteEngine, QuotingContext } from "../types.ts";
import type { BoxesInputs } from "./boxes/inputs.ts";
import type { SheeterInputs } from "./sheeter.ts";

/**
 * One sheet off a roll can be quoted two ways, which do not cost it alike (docs/quoting.md, "A
 * sheet as a pad"): Sheeter & laminating takes the roll stock and a flat charge a sheet, as rl-erp
 * did; a pad off a roll takes the trim, the sheeter's set-up and run, and the small-run handling.
 * Neither price is changed. The sheeter quote says what the pad would be when the two differ by
 * more than 1%, so a short run is not sold without its set-up unnoticed, and at which margin: a pad
 * quote starts at a margin of its own, so its price is another until the two are the same.
 */
const APART = 0.01;

const padInputs = (
  pad: QuoteEngine<BoxesInputs>,
  inputs: SheeterInputs,
  result: CalcResult,
  ctx: QuotingContext,
): BoxesInputs => {
  const quantities = result.columns.map((c) => c.qty).filter((q) => q > 0);
  return pad.normalize(
    {
      L: num(inputs.sheetL),
      W: num(inputs.sheetW),
      machines: {},
      rollStock: {
        material: inputs.material,
        costPerTon: inputs.costPerTon,
        weightPerMSF: inputs.weightPerMSF,
        cut: "sheeted",
      },
      columns: { mode: "qty", values: quantities },
      // The same gross profit a break, so only the costing differs.
      gpByCol: Object.fromEntries(result.columns.map((c) => [`q${c.qty}`, c.gpPct])),
    },
    ctx,
  );
};

export const withPadPrice = (
  engine: QuoteEngine<SheeterInputs>,
  pad: QuoteEngine<BoxesInputs>,
): QuoteEngine<SheeterInputs> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    if (inputs.laminate || !(num(inputs.sheetL) > 0 && num(inputs.sheetW) > 0)) return result;
    const asPad = pad.calc(padInputs(pad, inputs, result, ctx), ctx).columns;
    const apart = result.columns.flatMap((c) => {
      const other = asPad.find((p) => p.qty === c.qty);
      if (!other || other.unpriced !== undefined || c.unpriced !== undefined) return [];
      if (!(c.pricePerPc > 0 && other.pricePerPc > 0)) return [];
      return Math.abs(other.pricePerPc / c.pricePerPc - 1) < APART
        ? []
        : [
            {
              margin: `${c.gpPct.toFixed(1)}%`,
              prices: `${unitPriceText(other.pricePerPc)} at ${intText(c.qty)}`,
              not: unitPriceText(c.pricePerPc),
            },
          ];
    });
    if (apart.length === 0) return result;
    const oneMargin = new Set(apart.map((a) => a.margin)).size === 1;
    const said = apart.map((a) =>
      oneMargin ? `${a.prices}, not ${a.not}` : `${a.prices} (${a.margin} margin), not ${a.not}`,
    );
    const margin = oneMargin ? `this quote's ${apart[0]!.margin} margin` : "this quote's margins";
    return {
      ...result,
      warnings: [
        ...result.warnings,
        `As a pad off the roll at ${margin}, this ${inchesText(num(inputs.sheetW))} × ${inchesText(num(inputs.sheetL))} sheet is ${said.join("; ")}. A pad pays for the roll's trim, the sheeter's set-up and small-run handling; this type charges the board and a flat amount a sheet. Quote a short run as a pad, at the same margin to get these prices.`,
      ],
    };
  },
});
