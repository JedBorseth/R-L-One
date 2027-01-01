import { HOME_CURRENCY, type PriceCurrency } from "@rl-one/domain";
import { readNumber } from "@/lib/format";

/** The second box of a price: its currency, and how much of it one dollar in the first is. */
export interface PriceTwin {
  readonly own: string;
  readonly other: string;
  readonly per: number;
}

const converts = ({ currencyCode, exchangeRate }: PriceCurrency) =>
  currencyCode !== HOME_CURRENCY && exchangeRate !== null && exchangeRate > 0 ? exchangeRate : null;

/** The Canadian box beside a price kept in `currency`; null when that is Canadian already. */
export const cadTwin = (currency: PriceCurrency): PriceTwin | null => {
  const rate = converts(currency);
  return rate === null ? null : { own: currency.currencyCode, other: HOME_CURRENCY, per: rate };
};

/** The box in `currency` beside a price kept in Canadian dollars; null when that is Canadian. */
export const foreignTwin = (currency: PriceCurrency): PriceTwin | null => {
  const rate = converts(currency);
  return rate === null ? null : { own: HOME_CURRENCY, other: currency.currencyCode, per: 1 / rate };
};

/** "C$", "US$", else the currency's code. */
export const currencySign = (code: string) =>
  code === HOME_CURRENCY ? "C$" : code === "USD" ? "US$" : code;

/**
 * A price as a box holds it: to `decimals` places, with no more zeros than cents need, or than
 * `least` places where a screen shows more.
 */
const asTyped = (value: number, decimals: number, least = 2) => {
  const [whole, part = ""] = value.toFixed(decimals).split(".");
  const kept = part.replace(/0+$/, "").padEnd(Math.min(least, decimals), "0");
  return kept === "" ? String(whole) : `${whole}.${kept}`;
};

/** A typed price times `per`, as its box shows it; "" for what is blank or not a number. */
export const convertedPrice = (value: unknown, per: number, decimals: number, least?: number) => {
  const n = value === undefined || value === null ? null : readNumber(String(value));
  return n === null ? "" : asTyped(n * per, decimals, least);
};

/** "US$1 = C$1.38": the rate two linked boxes convert at. */
export const twinRateText = (twin: PriceTwin) => {
  const [code, rate] =
    twin.other === HOME_CURRENCY ? [twin.own, twin.per] : [twin.other, 1 / twin.per];
  return `${currencySign(code)}1 = C$${asTyped(rate, 4)}`;
};
