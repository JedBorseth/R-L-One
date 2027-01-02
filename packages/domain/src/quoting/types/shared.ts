/** Small helpers the quote types in this folder share. */

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `v`, or an empty record when it is anything else. */
export const recordOf = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});

export const boolOr = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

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

/** A gross profit % as a fraction, 95% at most. */
export const gpFraction = (pct: number) => Math.min(0.95, Math.max(0, pct / 100));
