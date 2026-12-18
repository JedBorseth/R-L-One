/**
 * Plain parsers for route search params.
 *
 * A route's `validateSearch` stays in the router's route tree, which ships in the entry chunk
 * every page loads (the sign-in page included), so it must not import Effect Schema, the RPC
 * contract or any component. These parsers have no dependencies beyond
 * `@rl-one/domain/literals`: a value of the wrong type
 * is dropped, and the page treats it as not given.
 *
 * The router has already JSON-decoded each value (`?all=true` is `true`, `?order=12` is `12`,
 * and a string that looks like a number arrives quoted), so a parser only checks the type.
 */

import { isItemNo } from "@rl-one/domain/literals";

type Parser<A> = (value: unknown) => A | undefined;

type Parsed<S> = { readonly [K in keyof S]?: S[K] extends Parser<infer A> ? A | undefined : never };

/** `validateSearch` for the params in `shape`; the rest, and any of the wrong type, drop. */
export const searchParams =
  <const S extends Record<string, Parser<unknown>>>(shape: S) =>
  (search: Record<string, unknown>): Parsed<S> => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(shape)) {
      const value = shape[key]?.(search[key]);
      if (value !== undefined) out[key] = value;
    }
    return out as Parsed<S>;
  };

export const string: Parser<string> = (value) => (typeof value === "string" ? value : undefined);

export const boolean: Parser<boolean> = (value) => (typeof value === "boolean" ? value : undefined);

export const number: Parser<number> = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** An item number. An old one that is all digits (200247) arrives from the URL as a number. */
export const itemNo: Parser<string> = (value) => {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && isItemNo(text) ? text : undefined;
};

/** A code (a rep's). One that is all digits arrives from the URL as a number. */
export const code: Parser<string> = (value) => {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && text !== "" ? text : undefined;
};

/** One of `values`. */
export const literal =
  <const L extends string>(values: ReadonlyArray<L>): Parser<L> =>
  (value) =>
    typeof value === "string" && (values as ReadonlyArray<string>).includes(value)
      ? (value as L)
      : undefined;

/** The Rep and Starred only filters of a list (`components/watching/follow-filters.tsx`). */
export const followSearch = { rep: code, starred: boolean } as const;

/**
 * The open tab of a record page (`components/app/record-tabs.tsx`), `?tab=documents`; left out
 * for the first. Any word passes: a tab the page hasn't got, or the user may not see, is the
 * first tab.
 */
export const recordTab = { tab: string } as const;
