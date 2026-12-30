import { useAtomValue } from "@effect/atom-react";
import { HOME_CURRENCY, HOME_PRICE_CURRENCY, type PriceCurrency } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { exchangeRatesAtom } from "@/rpc/quoting-setup";
import { suppliersAtom } from "@/rpc/suppliers";

/** An order, invoice, PO, supplier or customer: its currency, and the rate it holds if any. */
export interface InCurrency {
  readonly currencyCode?: string | undefined;
  readonly exchangeRate?: number | null | undefined;
}

/** The record's currency with its rate: the one it holds, else today's. */
export type RateFor = (record: InCurrency | null | undefined) => PriceCurrency;

const rateFor =
  (today: number | null): RateFor =>
  (record) => {
    const currencyCode = record?.currencyCode ?? HOME_CURRENCY;
    return currencyCode === HOME_CURRENCY
      ? HOME_PRICE_CURRENCY
      : {
          currencyCode,
          exchangeRate: record?.exchangeRate ?? (currencyCode === "USD" ? today : null),
        };
  };

/**
 * What a US dollar price comes to in Canadian dollars, for every screen that shows or takes one:
 * `buying` for what RL pays suppliers, `selling` for what customers pay. The rate is the order's,
 * invoice's or PO's own when it holds one, else the rate one raised today would take.
 */
export function useCadRates(): { readonly buying: RateFor; readonly selling: RateFor } {
  const rates = AsyncResult.getOrElse(useAtomValue(exchangeRatesAtom), () => null);
  return useMemo(
    () => ({ buying: rateFor(rates?.buying ?? null), selling: rateFor(rates?.selling ?? null) }),
    [rates],
  );
}

/** The currency of a supplier's prices and POs, with today's rate; Canadian until one is chosen. */
export function useSupplierCurrency(supplierCode: string | null | undefined): PriceCurrency {
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []);
  const { buying } = useCadRates();
  return buying(suppliers.find((s) => s.code === supplierCode));
}
