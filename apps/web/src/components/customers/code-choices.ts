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

export const NO_CODE = "__none";

export interface CodeOption {
  readonly value: string;
  readonly label: string;
}

/** `keep` is added when it is no longer in the table. */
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

export const namedOptions = (codes: ReadonlyArray<ReferenceCode>, keep: string | null = null) =>
  optionsOf(codes, keep, (code, description) => `${description} (${code})`);

/** Nothing until it has come. */
export const useListed = <A>(
  atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>>,
): ReadonlyArray<A> => AsyncResult.getOrElse(useAtomValue(atom), () => []);

/** None until it loads. */
export const useCodeOptions = (
  codes: typeof taxCodeChoicesAtom | ReturnType<typeof accountCodesAtom>,
  keep: string | null = null,
) => optionsOf(useListed<ReferenceCode>(codes), keep);

/** `offered` is false while the table is empty and it has no code: nothing to choose. */
export const useAccountCodeOptions = (
  kind: Parameters<typeof accountCodesAtom>[0],
  keep: string | null,
  none: string,
) => {
  const codes = useCodeOptions(accountCodesAtom(kind), keep);
  return { options: [{ value: NO_CODE, label: none }, ...codes], offered: codes.length > 0 };
};

/** `loaded` is false until they arrive, so a form can tell "none set up" from "still loading". */
export const useTaxCodeOptions = (keep: string | null = null) => ({
  options: useCodeOptions(taxCodeChoicesAtom, keep),
  loaded: AsyncResult.isSuccess(useAtomValue(taxCodeChoicesAtom)),
});

export const taxCodeHint = (options: ReadonlyArray<CodeOption>, value: string): string => {
  const chosen = options.find((o) => o.value === value);
  return chosen
    ? `Invoices are taxed at ${chosen.label}, unless it delivers to another province.`
    : "What its invoices are taxed at. Pick a zero-rated code for an exempt customer.";
};

export const COUNTRY_OPTIONS: ReadonlyArray<CodeOption> = [
  { value: "CA", label: "Canada (CA)" },
  { value: "US", label: "United States (US)" },
];

export const countriesWith = (country: string | undefined): ReadonlyArray<CodeOption> =>
  country === undefined || COUNTRY_OPTIONS.some((o) => o.value === country)
    ? COUNTRY_OPTIONS
    : [...COUNTRY_OPTIONS, { value: country, label: country }];

export interface TaxSuggestion {
  readonly place: TaxPlaceKey;
  readonly code: string;
  readonly label: string;
}

/**
 * Null when the place is not known, or has no code there that can still be picked from `options`.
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

export const taxSuggestionHint = (
  suggestion: TaxSuggestion | null,
  value: string,
): string | null =>
  suggestion === null || suggestion.code === value
    ? null
    : `Setup > Tax by province has ${suggestion.label} for ${
        suggestion.place === "US" ? "the United States" : taxPlaceName(suggestion.place)
      }.`;

export const useDeliveryCodeOptions = (keep: string | null) =>
  useCodeOptions(accountCodesAtom("delivery_code"), keep);

/** Not changed for them: plenty of US customers buy in Canadian dollars. */
export const usCurrencyHint = (country: string, currencyCode: string): string | undefined =>
  country === "US" && currencyCode !== "USD"
    ? `In the United States, but quoted and invoiced in ${currencyCode}. Pick USD if they pay in US dollars.`
    : undefined;

export const useCurrencyOptions = (keep: string) => {
  const options = useCodeOptions(currencyChoicesAtom, keep);
  return options.length > 0 ? options : [{ value: keep, label: keep }];
};
