import { HOME_CURRENCY, type PriceCurrency, type QuoteBreak } from "@rl-one/domain";
import { foreignTotal } from "@rl-one/domain/quoting";
import { formatMoney } from "@/lib/format";

type Sold = Pick<QuoteBreak, "quantity" | "unitPrice" | "total" | "atMinimum">;

/**
 * What a quoted quantity comes to in the customer's currency (`foreignTotal`), as the customer's
 * copy, the order and the invoice say; null when that is Canadian.
 */
export const foreignBreakTotal = (b: Sold, { currencyCode, exchangeRate }: PriceCurrency) =>
  b.unitPrice === null || currencyCode === HOME_CURRENCY || !exchangeRate
    ? null
    : foreignTotal({ ...b, unitPrice: b.unitPrice }, exchangeRate);

/** "$3,415.49 ($2,588.17 USD)": a quantity's total, and what the customer pays for it. */
export const formatBreakTotalIn = (b: Sold, currency: PriceCurrency) => {
  const foreign = foreignBreakTotal(b, currency);
  return foreign === null
    ? formatMoney(b.total)
    : `${formatMoney(b.total)} (${formatMoney(foreign)} ${currency.currencyCode})`;
};
