import { HOME_CURRENCY, type PriceCurrency, type QuoteBreak } from "@rl-one/domain";
import { r2, roundUnitPrice } from "@rl-one/domain/quoting";
import { formatMoney } from "@/lib/format";

/**
 * What a quoted quantity comes to in the customer's currency; null when that is Canadian. It is
 * their price each, at the 3 decimals it is quoted to, times the quantity: what the customer's
 * copy, the order and the invoice say. Converting the Canadian total can be dollars off.
 */
export const foreignBreakTotal = (
  b: Pick<QuoteBreak, "quantity" | "unitPrice">,
  { currencyCode, exchangeRate }: PriceCurrency,
) =>
  b.unitPrice === null || currencyCode === HOME_CURRENCY || !exchangeRate
    ? null
    : r2(roundUnitPrice(b.unitPrice / exchangeRate) * b.quantity);

/** "$3,415.49 ($2,588.17 USD)": a quantity's total, and what the customer pays for it. */
export const formatBreakTotalIn = (
  b: Pick<QuoteBreak, "quantity" | "unitPrice" | "total">,
  currency: PriceCurrency,
) => {
  const foreign = foreignBreakTotal(b, currency);
  return foreign === null
    ? formatMoney(b.total)
    : `${formatMoney(b.total)} (${formatMoney(foreign)} ${currency.currencyCode})`;
};
