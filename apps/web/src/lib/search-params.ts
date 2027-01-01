/**
 * Plain parsers for route search params.
 *
 * A route's `validateSearch` stays in the router's route tree, which ships in the entry chunk
 * every page loads (the sign-in page included), so it must not import Effect Schema, the RPC
 * contract or any component. These parsers have no dependencies beyond
 * `@rl-one/domain/literals`: a value of the wrong type
 * is dropped, and the page treats it as not given.
 *
 * The router has already JSON-decoded each value: `?all=true` is `true` and `?order=12` is `12`.
 * The app's own links quote a text that looks like a number (`?job="10239"`), but an address
 * typed by hand doesn't, so a text param takes a number too.
 *
 * The router lays what `validateSearch` returns over what the address held, so a key left out
 * reaches the page as it was typed, whatever its type. A dropped value is therefore returned as
 * undefined; a validator written by hand is wrapped in `onlyParams`, which does that.
 */

import { isItemNo } from "@rl-one/domain/literals";

type Parser<A> = (value: unknown) => A | undefined;

type Parsed<S> = { readonly [K in keyof S]?: S[K] extends Parser<infer A> ? A | undefined : never };

/** `validateSearch` for the params in `shape`; any of the wrong type is undefined. */
export const searchParams =
  <const S extends Record<string, Parser<unknown>>>(shape: S) =>
  (search: Record<string, unknown>): Parsed<S> => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(shape)) {
      const value = shape[key]?.(search[key]);
      if (value !== undefined || key in search) out[key] = value;
    }
    return out as Parsed<S>;
  };

/** A `validateSearch` written by hand: what it leaves out of the address never reaches the page. */
export const onlyParams =
  <A extends object>(validate: (search: Record<string, unknown>) => A) =>
  (search: Record<string, unknown>): A => ({
    ...Object.fromEntries(Object.keys(search).map((key) => [key, undefined])),
    ...validate(search),
  });

/** Any text. A job number or a code that is all digits arrives from the URL as a number. */
export const string: Parser<string> = (value) =>
  typeof value === "string"
    ? // The database takes no NUL (%00).
      value.replaceAll("\0", "")
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : undefined;

/** A day on the calendar, `2026-12-31`. Anything else (`soon`, `2026`, February 31) drops. */
export const day: Parser<string> = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) ? value : undefined;
};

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
