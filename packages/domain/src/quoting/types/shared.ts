import { num, numOr } from "../common.ts";

/** Small helpers the quote types in this folder share. */

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `v`, or an empty record when it is anything else. */
export const recordOf = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});

export const boolOr = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/** A number, or null when it is missing, blank or not one. */
export const numOrNull = (v: unknown): number | null => {
  const n = numOr(v, Number.NaN);
  return Number.isFinite(n) ? n : null;
};

/** A number not below 0, or `fallback` when it is missing, blank or not one. */
export const sizeOr = (v: unknown, fallback: number) => Math.max(0, numOr(v, fallback));

/** The `keys` of a stored record as `read` reads them, each missing one taking its default. */
export const readKeys = <V, K extends string>(
  raw: Readonly<Record<string, unknown>>,
  defaults: Readonly<Record<K, V>>,
  keys: ReadonlyArray<K>,
  read: (v: unknown, fallback: V) => V,
) => Object.fromEntries(keys.map((key) => [key, read(raw[key], defaults[key])])) as Record<K, V>;

/** A stored board's upgrades. */
export const readUpgrades = (v: unknown): Record<string, boolean | string> =>
  Object.fromEntries(
    Object.entries(recordOf(v)).filter(
      (e): e is [string, boolean | string] => typeof e[1] === "boolean" || typeof e[1] === "string",
    ),
  );

/** `{ key: true }` when the stored inputs say so, else nothing: these are left out when off. */
export const flagIf = <K extends string>(
  raw: Readonly<Record<string, unknown>>,
  key: K,
): { readonly [P in K]?: true } =>
  (raw[key] === true ? { [key]: true } : {}) as { readonly [P in K]?: true };

/** a ÷ b, 0 when there is nothing to divide by. */
export const div = (a: number, b: number) => (b && Number.isFinite(b) ? a / b : 0);

/** To 0.001 (an exact half goes up, unlike `round`). */
export const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Whole pieces along a span. */
export const fit = (span: number, piece: number) =>
  piece > 0 && span > 0 ? Math.max(0, Math.floor(span / piece + 1e-9)) : 0;

/** The quantity columns as typed: whole, above 0, each once, smallest first. */
export const wholeQuantities = (values: ReadonlyArray<number>) =>
  [...new Set(values.map((v) => Math.round(num(v))).filter((v) => v > 0))].sort((a, b) => a - b);

/** A gross profit % as a fraction, 95% at most. */
export const gpFraction = (pct: number) => Math.min(0.95, Math.max(0, pct / 100));

/** The `keys` of `from` that say something: one that is missing, blank or 0 is left out. */
export const pickSet = <T, K extends keyof T>(
  from: T,
  keys: ReadonlyArray<K>,
): { readonly [P in K]?: NonNullable<T[P]> } =>
  Object.fromEntries(keys.flatMap((key) => (from[key] ? [[key, from[key]]] : []))) as {
    readonly [P in K]?: NonNullable<T[P]>;
  };
