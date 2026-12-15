import { useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { currencyChoicesAtom, taxCodeChoicesAtom } from "@/rpc/customers";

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

/** The currencies a customer can trade in; CAD while they load. */
export const useCurrencyOptions = (keep: string) => {
  const result = useAtomValue(currencyChoicesAtom);
  const options = optionsOf(AsyncResult.isSuccess(result) ? result.value : [], keep);
  return options.length > 0 ? options : [{ value: keep, label: keep }];
};
