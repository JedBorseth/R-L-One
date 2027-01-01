import { num, r2, unpricedColumns } from "./common.ts";
import type { QuoteDescription } from "./types.ts";

/**
 * What the item a quote becomes is called (docs/quoting.md, "Convert"): the title somebody typed on
 * the quote, which is what the office and the customer know it by, with its size when the title
 * leaves it out. `worked` (the engine's words) when nobody typed one.
 */
export const convertedDescription = (
  title: string,
  worked: string,
  described: Pick<QuoteDescription, "title"> & {
    readonly dims?: Partial<NonNullable<QuoteDescription["dims"]>> | null;
  },
): string => {
  const own = title.trim();
  if (own === "") return worked;
  const sizes = [described.dims?.length, described.dims?.width, described.dims?.depth].filter(
    (n): n is number => n !== undefined && n > 0,
  );
  const numbers = new Set((own.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  // To the hundredth: a title rounds 38.625 to 38.63.
  const said = (n: number) => [...numbers].some((x) => Math.abs(x - n) < 0.0051);
  if (sizes.every(said) || described.title === "" || own.includes(described.title)) return own;
  return `${own}, ${described.title}`;
};

/**
 * The truck freight the quote works out beside a break's price, per piece (a box quote's truck, or
 * the freight zone's); null when it works out none. Freight typed to be billed separately is a
 * one-time charge instead, and freight in the price is not here either.
 */
export const freightEach = (result: unknown, breakSeq: number): number | null => {
  if (typeof result !== "object" || result === null) return null;
  const columns = (result as { readonly columns?: unknown }).columns;
  const column: unknown = Array.isArray(columns) ? columns[breakSeq - 1] : undefined;
  if (typeof column !== "object" || column === null) return null;
  const { values } = column as { readonly values?: { readonly freightPc?: unknown } };
  const each = num(values?.freightPc as number | undefined);
  return each > 0 ? each : null;
};

/** A quantity's freight beside its price, in C$. */
export interface QuoteFreight {
  readonly quantity: number;
  readonly each: number;
  /** What an order for that quantity is billed. */
  readonly total: number;
}

/**
 * The freight of each quantity, from a quote's results or from what is left of them for staff
 * who don't see costs (`freight`). Empty when the quote has none beside its prices.
 */
export const quoteFreight = (result: unknown): ReadonlyArray<QuoteFreight> => {
  if (typeof result !== "object" || result === null) return [];
  const { columns, freight } = result as {
    readonly columns?: unknown;
    readonly freight?: unknown;
  };
  if (Array.isArray(freight)) return freight as ReadonlyArray<QuoteFreight>;
  if (!Array.isArray(columns)) return [];
  return columns.flatMap((c: unknown, i) => {
    const each = freightEach(result, i + 1);
    const quantity = num((c as { readonly qty?: number } | null)?.qty);
    return each === null || !(quantity > 0) ? [] : [{ quantity, each, total: r2(each * quantity) }];
  });
};

/**
 * Whether a break with no board price behind it (`unpricedBoardMessage`) can still be sold: only
 * at a price somebody typed. The price RL One worked out leaves the board out.
 */
export const unpricedBreaks = (
  result: unknown,
  breaks: ReadonlyArray<{
    readonly seq: number;
    readonly quantity: number;
    readonly priceOverride: boolean;
  }>,
): ReadonlyArray<{ readonly seq: number; readonly why: string; readonly typed: boolean }> => {
  const columns = unpricedColumns(result);
  return breaks.flatMap((b) => {
    const hit = columns.find((c) => Math.abs(c.qty - b.quantity) < 0.005);
    return hit === undefined ? [] : [{ seq: b.seq, why: hit.why, typed: b.priceOverride }];
  });
};
