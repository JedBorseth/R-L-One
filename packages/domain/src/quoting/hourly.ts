import { marginOf, num, numOr } from "./common.ts";
import type { BaseInputs, CalcColumn, CalcRow, QuoteEngine } from "./types.ts";

/**
 * What a break earns an hour, and a price from a target (docs/quoting.md, "Price an hour"): the
 * price less what is bought for the job, over the hours it takes. A target sets the price instead
 * of the margin: what is bought, at cost, plus the target for the hours.
 */
export const MAX_TARGET_HOURLY = 10_000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const RATE_ROW: CalcRow = {
  key: "perHour",
  label: "$ an hour",
  fmt: "money",
  hint: "The price less board and what is bought in, over the labour hours",
};

/** `engine` with a $ an hour on each break; `boughtOf` is what is bought for one piece. */
export const withHourlyRate = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  boughtOf: (col: CalcColumn, inputs: I) => number,
): QuoteEngine<I> => {
  const priced = (col: CalcColumn, inputs: I): CalcColumn => {
    const hours = col.labourHrs;
    if (!(hours > 0) || !(col.qty > 0)) return col;
    const bought = boughtOf(col, inputs);
    const target = num(inputs.targetHourly);
    if (!(target > 0)) {
      return {
        ...col,
        values: { ...col.values, perHour: (col.total - bought * col.qty) / hours },
      };
    }
    const price = bought + (target * hours) / col.qty;
    return {
      ...col,
      pricePerPc: price,
      total: price * col.qty,
      marginPct: marginOf(price, col.costPerPc),
      values: {
        ...col.values,
        // A minimum the margin's price was raised to is not this price's.
        ...(col.values.minApplied === undefined ? {} : { minApplied: 0 }),
        perHour: target,
        hourlyPrice: price,
        hourlyTotal: price * col.qty,
      },
    };
  };
  return {
    ...engine,
    normalize: (raw, ctx) => {
      const inputs = engine.normalize(raw, ctx);
      const target = Math.min(
        MAX_TARGET_HOURLY,
        numOr(isRecord(raw) ? raw.targetHourly : undefined, 0),
      );
      return target > 0 ? { ...inputs, targetHourly: target } : inputs;
    },
    calc: (inputs, ctx) => {
      const result = engine.calc(inputs, ctx);
      const columns = result.columns.map((c) => priced(c, inputs));
      if (!columns.some((c) => c.values.perHour !== undefined)) return result;
      const target = num(inputs.targetHourly);
      const at = result.rows.findIndex((r) => r.key === "labourHrs");
      const rows = [
        ...result.rows.slice(0, at < 0 ? undefined : at + 1),
        RATE_ROW,
        ...(at < 0 ? [] : result.rows.slice(at + 1)),
      ];
      if (!(target > 0)) return { ...result, columns, rows };
      return {
        ...result,
        columns,
        rows: [
          ...rows,
          {
            key: "hourlyPrice",
            label: `Selling price at $${target.toFixed(2)} an hour`,
            fmt: "money4",
            strong: true,
            section: "Price from an hourly rate",
          },
          { key: "hourlyTotal", label: "Total $ at that price", fmt: "money", strong: true },
        ],
        // Both are prices from the margin.
        nearBreaks: [],
        alternatives: [],
      };
    },
  };
};
