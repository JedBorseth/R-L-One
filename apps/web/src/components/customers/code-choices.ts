import { useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { accountCodesAtom, currencyChoicesAtom, taxCodeChoicesAtom } from "@/rpc/customers";

export interface CodeOption {
  readonly value: string;
  readonly label: string;
}

/** "GST5 · GST 5%" for each code, plus `keep` when it is no longer in the table. */
const optionsOf = (codes: ReadonlyArray<ReferenceCode>, keep: string | null): Array<CodeOption> => [
  ...codes.map((c) => ({
    value: c.code,
    label: c.description ? `${c.code} · ${c.description}` : c.code,
  })),
  ...(keep && !codes.some((c) => c.code === keep) ? [{ value: keep, label: keep }] : []),
];

/** A code select's value for "none". */
export const NO_CODE = "__none";

/**
 * The choices for a code an account or delivery address may carry or leave empty: `none`
 * first, then the table's codes, and `keep` (the code it has) when that is no longer in the
 * table. `offered` is false while the table is empty and it has no code: nothing to choose.
 */
export const useAccountCodeOptions = (
  kind: Parameters<typeof accountCodesAtom>[0],
  keep: string | null,
  none: string,
) => {
  const codes = optionsOf(
    AsyncResult.getOrElse(useAtomValue(accountCodesAtom(kind)), () => []),
    keep,
  );
  return { options: [{ value: NO_CODE, label: none }, ...codes], offered: codes.length > 0 };
};

/**
 * The tax codes set up under Setup > Codes, for a customer or delivery address. `loaded` is
 * false until they arrive, so a form can tell "none set up" from "still loading".
 */
export const useTaxCodeOptions = (keep: string | null = null) => {
  const result = useAtomValue(taxCodeChoicesAtom);
  return {
    options: optionsOf(AsyncResult.isSuccess(result) ? result.value : [], keep),
    loaded: AsyncResult.isSuccess(result),
  };
};

/**
 * The tax code field's hint: what the chosen code is, or, before one is chosen, that an
 * exempt customer takes a zero-rated code.
 */
export const taxCodeHint = (options: ReadonlyArray<CodeOption>, value: string): string => {
  const chosen = options.find((o) => o.value === value);
  return chosen
    ? `Invoices are taxed at ${chosen.label}, unless the delivery address has its own.`
    : "What its invoices are taxed at. Pick a zero-rated code for an exempt customer.";
};

/** Where an account is: Canada, or the US. */
export const COUNTRY_OPTIONS: ReadonlyArray<CodeOption> = [
  { value: "CA", label: "Canada (CA)" },
  { value: "US", label: "United States (US)" },
];

/** The zero-rated code for goods exported to the US (Setup > Codes). */
export const EXPORT_TAX_CODE = "Z";

/**
 * Under the tax code of a US account taxed at another code: goods exported to the US are
 * zero-rated. Null when that does not apply, or the zero-rated code is not set up.
 */
export const exportTaxHint = (
  options: ReadonlyArray<CodeOption>,
  value: string,
  country: string,
): string | null =>
  country === "US" && value !== EXPORT_TAX_CODE && options.some((o) => o.value === EXPORT_TAX_CODE)
    ? `A US customer's goods are exported: they are usually taxed at ${EXPORT_TAX_CODE}, zero-rated.`
    : null;

/** The delivery codes set up under Setup > Codes, plus `keep` when it is no longer there. */
export const useDeliveryCodeOptions = (keep: string | null = null): Array<CodeOption> => {
  const result = useAtomValue(accountCodesAtom("delivery_code"));
  return optionsOf(AsyncResult.isSuccess(result) ? result.value : [], keep);
};

/** The currencies a customer can trade in; CAD while they load. */
export const useCurrencyOptions = (keep: string) => {
  const result = useAtomValue(currencyChoicesAtom);
  const options = optionsOf(AsyncResult.isSuccess(result) ? result.value : [], keep);
  return options.length > 0 ? options : [{ value: keep, label: keep }];
};
