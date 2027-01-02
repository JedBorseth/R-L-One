import { day } from "@/lib/search-params";

/**
 * What the print pages read from their address. Routes ship these in the entry chunk, so nothing
 * here imports a component (`lib/search-params.ts`).
 */

export const positive = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** `?copy=1`, as typed or as the app's own links write it. */
export const ticked = (value: unknown) => value === true || value === "1" || value === 1;

/** Documents by number and by date; either end may be left open. */
export interface PrintRange {
  readonly fromNo?: number;
  readonly toNo?: number;
  readonly from?: string;
  readonly to?: string;
}

/** The range in an address or as typed in `RangeBoxes`, without what can't be read. */
export const rangeOf = (search: { readonly [K in keyof PrintRange]?: unknown }): PrintRange => {
  const fromNo = positive(search.fromNo);
  const toNo = positive(search.toNo);
  const from = day(search.from);
  const to = day(search.to);
  return {
    ...(fromNo === undefined ? {} : { fromNo }),
    ...(toNo === undefined ? {} : { toNo }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
};

export const isRange = (search: PrintRange) => Object.keys(rangeOf(search)).length > 0;
