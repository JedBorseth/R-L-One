import type { QuoteTypeId } from "@rl-one/domain";
import {
  otherWayBreak,
  otherWayRun,
  type QuotingContext,
  storedOtherPrice,
  swapOtherPrice,
} from "@rl-one/domain/quoting";

/**
 * What quote `q` sells at break `b` at its second price: `otherUnitPrice` with `storedOtherPrice`,
 * in SQL. A quote with none, or none for the quantity, sells at its own.
 */
export const SECOND_PRICE = (q: string, b: string) => {
  const add = `(${q}.results->'otherPrice'->'addByQty'->>(trim_scale(${b}.quantity)::text))::float8`;
  const each = `(col->>'pricePerPc')::float8`;
  return `coalesce(round((${b}.unit_price + coalesce(
    (SELECT round((${each} + ${add})::numeric, 3)
            - CASE WHEN col->'values'->>'minApplied' = '1' THEN ${each}::numeric
                   ELSE round(${each}::numeric, 3) END
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${q}.results->'columns') = 'array'
                                    THEN ${q}.results->'columns' ELSE '[]' END) col
     WHERE (col->>'qty')::numeric = ${b}.quantity LIMIT 1),
    ${add}::numeric))::numeric, 3), ${b}.unit_price)`;
};

/** What a conversion reads of a quote's price. */
interface SoldBreak {
  readonly quantity: number;
  readonly unitPrice: number;
  readonly unitCost: number;
  readonly total: number;
}

/**
 * A quote as if its second price were its own (docs/quoting.md, "Both prices"): its inputs, the
 * results the engine gives them, and each break's price and cost that way. Null when the quote
 * has no second price. A price typed for a break moves both, so the other follows it.
 */
export const soldTheOtherWay = <B extends SoldBreak>(
  quote: {
    readonly quoteType: QuoteTypeId;
    readonly inputs: unknown;
    readonly results: unknown;
    readonly breaks: ReadonlyArray<B>;
  },
  ctx: QuotingContext,
): {
  readonly inputs: unknown;
  readonly results: unknown;
  readonly breaks: ReadonlyArray<B>;
} | null => {
  const other = storedOtherPrice(quote.results);
  const way = other === null ? null : otherWayRun(quote.quoteType, quote.inputs, ctx);
  if (other === null || way === null) return null;
  return {
    inputs: way.run.inputs,
    results: { ...way.run.result, otherPrice: swapOtherPrice(other) },
    breaks: quote.breaks.map((b) => {
      const sold = (otherWayBreak(other, b) as B | null) ?? b;
      return { ...sold, unitCost: Math.max(0, b.unitCost + way.addsToCost(b.quantity)) };
    }),
  };
};
