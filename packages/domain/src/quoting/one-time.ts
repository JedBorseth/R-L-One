import { numOr, r2 } from "./common.ts";
import type { BaseInputs, OneTimeCharge, OneTimeInput, QuoteEngine } from "./types.ts";

/**
 * Plates, dies and tooling billed once (docs/quoting.md, "Plates, dies and tooling"). The quote
 * types that need them have fields of their own (plates where it prints, the die where it is
 * die cut, a custom quote's tooling). Any other job can need one too, so every quote type takes
 * a list of them, which joins the engine's own one-time charges and so prints and converts the
 * same way. None of it is in the unit price.
 */

export const MAX_ONE_TIME_CHARGES = 6;
export const ONE_TIME_LABEL_MAX = 60;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `{ toConfirm: true }` when a stored flag says so, else nothing. */
export const toConfirmIf = (v: unknown): { readonly toConfirm?: true } =>
  v === true ? { toConfirm: true } : {};

/**
 * What a one-time charge is, from its own words: "Print plates", "Cutting die", anything else
 * tooling.
 */
export const oneTimeKind = (label: string): OneTimeCharge["kind"] =>
  /plate/i.test(label) ? "plates" : /\bdie\b/i.test(label) ? "die" : "tooling";

/**
 * A field's one-time charge: its amount, or "to be confirmed" when that is ticked; none when
 * neither.
 */
export const oneTimeCharge = (
  charge: Pick<OneTimeCharge, "key" | "label" | "kind">,
  amount: number,
  toConfirm: boolean | undefined,
): ReadonlyArray<OneTimeCharge> =>
  toConfirm
    ? [{ ...charge, amount: 0, toConfirm: true }]
    : amount > 0
      ? [{ ...charge, amount }]
      : [];

/** Tolerant read of a stored list. */
const readOneTime = (raw: unknown): ReadonlyArray<OneTimeInput> =>
  Array.isArray(raw)
    ? raw
        .filter(isRecord)
        .slice(0, MAX_ONE_TIME_CHARGES)
        .map((c) => ({
          label: typeof c.label === "string" ? c.label.slice(0, ONE_TIME_LABEL_MAX) : "",
          amount: Math.max(0, numOr(c.amount, 0)),
          ...toConfirmIf(c.toConfirm),
        }))
    : [];

/** The list as the result's charges. An unnamed row is "Tooling"; an empty one is nothing. */
const asCharges = (list: ReadonlyArray<OneTimeInput>): ReadonlyArray<OneTimeCharge> =>
  list.flatMap((c, i) => {
    const label = c.label.trim() || "Tooling";
    return oneTimeCharge(
      { key: `extra${i}`, label, kind: oneTimeKind(label) },
      r2(c.amount),
      c.toConfirm,
    );
  });

/** `engine` with the list of one-time charges every quote type takes. */
export const withOneTimeCharges = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const list = readOneTime(isRecord(raw) ? raw.oneTimeCharges : undefined);
    return list.length === 0 ? inputs : { ...inputs, oneTimeCharges: list };
  },
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const extra = asCharges(inputs.oneTimeCharges ?? []);
    return extra.length === 0 ? result : { ...result, oneTime: [...result.oneTime, ...extra] };
  },
});
