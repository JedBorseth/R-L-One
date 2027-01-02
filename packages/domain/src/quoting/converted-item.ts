import { isRecord, num, r2, unpricedColumns } from "./common.ts";
import type { QuoteDescription } from "./types.ts";

/**
 * What the item a quote becomes is called (docs/quoting.md, "Convert"): the title typed on the
 * quote, with its size when the title leaves it out, else `worked` (the engine's words).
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
 * The truck freight worked out beside a break's price, per piece; null when there is none. Freight
 * billed separately is a one-time charge, and freight in the price is not here either.
 */
export const freightEach = (result: unknown, breakSeq: number): number | null => {
  const columns = isRecord(result) ? result.columns : undefined;
  const column: unknown = Array.isArray(columns) ? columns[breakSeq - 1] : undefined;
  const values = isRecord(column) ? column.values : undefined;
  const each = num(isRecord(values) ? values.freightPc : undefined);
  return each > 0 ? each : null;
};

export interface QuoteFreight {
  readonly quantity: number;
  readonly each: number;
  readonly total: number;
}

/**
 * From a quote's results, or from what is left of them for staff who don't see costs (`freight`).
 */
export const quoteFreight = (result: unknown): ReadonlyArray<QuoteFreight> => {
  if (!isRecord(result)) return [];
  const { columns, freight } = result;
  if (Array.isArray(freight)) return freight as ReadonlyArray<QuoteFreight>;
  if (!Array.isArray(columns)) return [];
  return columns.flatMap((c: unknown, i) => {
    const each = freightEach(result, i + 1);
    const quantity = num((c as { readonly qty?: number } | null)?.qty);
    return each === null || !(quantity > 0) ? [] : [{ quantity, each, total: r2(each * quantity) }];
  });
};

/**
 * A break with no board price (`unpricedBoardMessage`) can be sold only at a typed price: the one
 * RL One worked out leaves the board out.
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
