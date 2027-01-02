import { atMinimum, intText, num, r2, r4 } from "./common.ts";
import { reprice } from "./price-extras.ts";
import type { BaseInputs, CalcColumn, QuoteEngine, QuotingContext } from "./types.ts";

const withPriceRows = (col: CalcColumn): CalcColumn => ({
  ...col,
  values: {
    ...col.values,
    ...(col.values.pxPrice === undefined
      ? { unitPrice: r4(col.pricePerPc), marginPct: col.marginPct, price: col.total }
      : { pxPrice: col.pricePerPc }),
  },
});

/**
 * The least a break is billed. It goes on after the extras, so a bought-in part counts towards the
 * minimum. A price from a target $ an hour is left as asked.
 */
export const withOrderMinimum = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  minimumOf: (ctx: QuotingContext) => number,
): QuoteEngine<I> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const minimum = num(minimumOf(ctx));
    if (!(minimum > 0) || num(inputs.targetHourly) > 0) return result;
    const hit: Array<number> = [];
    const columns = result.columns.map((col) => {
      const raised = atMinimum(col, minimum);
      if (raised === null) return col;
      hit.push(col.qty);
      return withPriceRows(raised);
    });
    if (hit.length === 0) return result;
    return {
      ...result,
      columns,
      nearBreaks: result.nearBreaks.map((nb) => {
        const now = columns.find((c) => c.key === nb.columnKey);
        const pricePerPc = Math.max(nb.pricePerPc, minimum / nb.qty);
        return {
          ...nb,
          pricePerPc,
          note: now ? reprice(nb.note, [pricePerPc, now.pricePerPc]) : nb.note,
        };
      }),
      warnings: [
        ...result.warnings,
        `Minimum order charge ($${r2(minimum).toFixed(2)}) applies at ${hit.map(intText).join(", ")}.`,
      ],
    };
  },
});
