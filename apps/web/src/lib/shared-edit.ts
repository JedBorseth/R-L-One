/**
 * Two people editing one record: what a form does with what the other one saved while it was
 * open. No React and no Effect in it, so it can be tested alone (`components/shared-edit.tsx`).
 */

/** JSON with object keys sorted, so equal values compare equal whatever their key order. */
const text = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  ) ?? "undefined";

export const sameValue = (a: unknown, b: unknown): boolean => a === b || text(a) === text(b);

export interface Merged<V> {
  /** The form with everything the other person changed that was not changed here. */
  readonly values: V;
  /** What both changed, each to something else: `values` holds what was typed here. */
  readonly clashes: ReadonlyArray<keyof V>;
  /** Everything the other person changed. */
  readonly theirs: ReadonlyArray<keyof V>;
}

/**
 * Puts what someone else saved (`now`) into a form that was opened on `opened` and holds
 * `typed`: field by field, theirs where nothing was typed.
 */
export const mergeEdits = <V extends object>(opened: V, typed: V, now: V): Merged<V> => {
  const keys = Object.keys(now) as Array<keyof V>;
  const theirs = keys.filter((key) => !sameValue(opened[key], now[key]));
  const clashes = theirs.filter(
    (key) => !sameValue(typed[key], opened[key]) && !sameValue(typed[key], now[key]),
  );
  const values = { ...typed };
  for (const key of theirs) if (!clashes.includes(key)) values[key] = now[key];
  return { values, clashes, theirs };
};

/** What a save sends as `opened`: the fields of the record it saves, as the form opened with them. */
export const openedWith = <R extends object>(
  opened: R,
  fields: ReadonlyArray<keyof R>,
): Record<string, unknown> =>
  JSON.parse(JSON.stringify(Object.fromEntries(fields.map((f) => [f, opened[f] ?? null]))));
