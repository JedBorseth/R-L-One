import { useAtomValue } from "@effect/atom-react";
import {
  type ReferenceCode,
  type TaxPlace,
  type TaxPlaceKey,
  taxPlaceName,
  taxPlaceOf,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { accountCodesAtom, currencyChoicesAtom, taxCodeChoicesAtom } from "@/rpc/customers";
import { provinceTaxCodesAtom } from "@/rpc/setup";

/** A code select's value for "none". */
export const NO_CODE = "__none";

export interface CodeOption {
  readonly value: string;
  readonly label: string;
}

/** A choice for each code, plus `keep` when it is no longer in the table. */
const optionsOf = (
  codes: ReadonlyArray<ReferenceCode>,
  keep: string | null,
  labelOf = (code: string, description: string) => `${code} · ${description}`,
): Array<CodeOption> => [
  ...codes.map(({ code, description }) => ({
    value: code,
    label: description ? labelOf(code, description) : code,
  })),
  ...(keep && !codes.some((c) => c.code === keep) ? [{ value: keep, label: keep }] : []),
];

/** The same, "Jo Bloggs (JB)", for codes people know by their names. */
export const namedOptions = (codes: ReadonlyArray<ReferenceCode>, keep: string | null = null) =>
  optionsOf(codes, keep, (code, description) => `${description} (${code})`);

/** What a list holds; nothing until it has come. */
export const useListed = <A>(
  atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>>,
): ReadonlyArray<A> => AsyncResult.getOrElse(useAtomValue(atom), () => []);

/** The choices in a table of codes: none until it loads. */
export const useCodeOptions = (
  codes: typeof taxCodeChoicesAtom | ReturnType<typeof accountCodesAtom>,
  keep: string | null = null,
) => optionsOf(useListed<ReferenceCode>(codes), keep);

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
  const codes = useCodeOptions(accountCodesAtom(kind), keep);
  return { options: [{ value: NO_CODE, label: none }, ...codes], offered: codes.length > 0 };
};

/**
 * The tax codes set up under Setup > Codes, for a customer or delivery address. `loaded` is
 * false until they arrive, so a form can tell "none set up" from "still loading".
 */
export const useTaxCodeOptions = (keep: string | null = null) => ({
  options: useCodeOptions(taxCodeChoicesAtom, keep),
  loaded: AsyncResult.isSuccess(useAtomValue(taxCodeChoicesAtom)),
});

/**
 * The tax code field's hint: what the chosen code is, or, before one is chosen, that an
 * exempt customer takes a zero-rated code.
 */
export const taxCodeHint = (options: ReadonlyArray<CodeOption>, value: string): string => {
  const chosen = options.find((o) => o.value === value);
  return chosen
    ? `Invoices are taxed at ${chosen.label}, unless it delivers to another province.`
    : "What its invoices are taxed at. Pick a zero-rated code for an exempt customer.";
};

/** Where an account is: Canada, or the US. */
export const COUNTRY_OPTIONS: ReadonlyArray<CodeOption> = [
  { value: "CA", label: "Canada (CA)" },
  { value: "US", label: "United States (US)" },
];

/** Those, and the country an address is already in when it is neither. */
export const countriesWith = (country: string | undefined): ReadonlyArray<CodeOption> =>
  country === undefined || COUNTRY_OPTIONS.some((o) => o.value === country)
    ? COUNTRY_OPTIONS
    : [...COUNTRY_OPTIONS, { value: country, label: country }];

/** The tax code Setup > Tax by province has for where a customer is. */
export interface TaxSuggestion {
  readonly place: TaxPlaceKey;
  readonly code: string;
  readonly label: string;
}

/**
 * The code to suggest for a customer's billing address: Setup > Tax by province's for its
 * province or country, so the form and the invoices follow one table. Null when the place is not
 * known, or has no code there that can still be picked from `options`.
 */
export const useTaxSuggestion = (options: ReadonlyArray<CodeOption>) => {
  const table = useListed(provinceTaxCodesAtom);
  return (address: TaxPlace): TaxSuggestion | null => {
    const place = taxPlaceOf(address);
    const code = table.find((row) => row.place === place)?.taxCode;
    const option = options.find((o) => o.value === code);
    return place === null || !option ? null : { place, code: option.value, label: option.label };
  };
};

/** Under a tax code other than the one suggested: which that is. Null when it is that one. */
export const taxSuggestionHint = (
  suggestion: TaxSuggestion | null,
  value: string,
): string | null =>
  suggestion === null || suggestion.code === value
    ? null
    : `Setup > Tax by province has ${suggestion.label} for ${
        suggestion.place === "US" ? "the United States" : taxPlaceName(suggestion.place)
      }.`;

/** The delivery codes set up under Setup > Codes, plus `keep` when it is no longer there. */
export const useDeliveryCodeOptions = (keep: string | null) =>
  useCodeOptions(accountCodesAtom("delivery_code"), keep);

/**
 * Under the currency of an account in the US still on another one. It is not changed for them:
 * plenty of US customers buy in Canadian dollars.
 */
export const usCurrencyHint = (country: string, currencyCode: string): string | undefined =>
  country === "US" && currencyCode !== "USD"
    ? `In the United States, but quoted and invoiced in ${currencyCode}. Pick USD if they pay in US dollars.`
    : undefined;

/** The currencies a customer can trade in; CAD while they load. */
export const useCurrencyOptions = (keep: string) => {
  const options = useCodeOptions(currencyChoicesAtom, keep);
  return options.length > 0 ? options : [{ value: keep, label: keep }];
};
