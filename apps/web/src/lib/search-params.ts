/**
 * Plain parsers for route search params.
 *
 * A route's `validateSearch` stays in the router's route tree, which ships in the entry chunk
 * every page loads (the sign-in page included), so it must not import Effect Schema, the RPC
 * contract or any component. These parsers have no dependencies: a value of the wrong type
 * is dropped, and the page treats it as not given.
 *
 * The router has already JSON-decoded each value (`?all=true` is `true`, `?order=12` is `12`,
 * and a string that looks like a number arrives quoted), so a parser only checks the type.
 */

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

/** One of `values`. */
export const literal =
  <const L extends string>(values: ReadonlyArray<L>): Parser<L> =>
  (value) =>
    typeof value === "string" && (values as ReadonlyArray<string>).includes(value)
      ? (value as L)
      : undefined;
