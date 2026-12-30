import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, PriceCurrency, Quote } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { queryIf } from "@/rpc/allowed";
import { customerAtom } from "@/rpc/customers";
import { exchangeRatesAtom } from "@/rpc/quoting-setup";

/**
 * What a customer pays in. Quotes and items keep their prices in Canadian dollars; for a US dollar
 * customer the screens show and take both. `usdSell` is a quote's own US$ selling rate; without
 * it, Setup's, which a new order would take.
 */
export function useCustomerCurrency(
  customerCode: string | null,
  usdSell: number | null = null,
): PriceCurrency {
  const { canCall } = useAccess();
  const customer = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(customerCode !== null && canCall("getCustomer"), () =>
        customerAtom(customerCode as CustomerCode),
      ),
    ),
    () => null,
  );
  const { selling } = useCadRates();
  return selling({
    currencyCode: customer?.currencyCode,
    exchangeRate: customer?.currencyCode === "USD" ? usdSell : null,
  });
}

/** The currency of a quote's customer, at the rate their copy of the quote prints at. */
export const useQuoteCurrency = (quote: Pick<Quote, "customerCode" | "usdSell">) =>
  useCustomerCurrency(quote.customerCode, quote.usdSell);

/**
 * The standard US$ price per pallet, which an order in US dollars charges whatever an item's own
 * price converts to (docs/quoting.md, "The pallet charge"); null for another currency, or with
 * none set.
 */
export function useStandardUsdPallet({ currencyCode }: PriceCurrency): number | null {
  const rates = AsyncResult.getOrElse(useAtomValue(exchangeRatesAtom), () => null);
  return currencyCode === "USD" ? (rates?.usdPalletPrice ?? null) : null;
}
