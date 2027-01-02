import type * as Statement from "effect/sql/Statement";

/** A list's condition on a filter that may be left out, to spread among the others. */
export const ifGiven = <A>(
  value: A | undefined,
  where: (value: A) => Statement.Fragment,
): ReadonlyArray<Statement.Fragment> => (value === undefined ? [] : [where(value)]);

/** The columns a save names, for `sql.update`: one left `undefined` stays as it is. */
export const onlyGiven = (columns: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(columns).filter(([, value]) => value !== undefined));
