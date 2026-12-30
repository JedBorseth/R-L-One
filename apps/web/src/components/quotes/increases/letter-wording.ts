import type { PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import { linePrice, qty, todayIso } from "@/lib/format";

/**
 * What the letter that tells a customer about a price increase says (go-live questionnaire Q7):
 * the % and the date it starts, and each of their prices before and after. Never costs or
 * margins. React-free, so the letter's PDF (./pdf/) and the plain text for an email share it.
 */

export const COMPANY = "RL Packaging";

/** 8 → "8%", 7.71 → "7.71%", -2.5 → "-2.5%". */
export const pctText = (pct: number) =>
  `${Number(pct.toFixed(3)).toLocaleString("en-CA", { maximumFractionDigits: 3 })}%`;

/** "January 1, 2027" for letters. */
export const longDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
};

/** A quoted lot is a price for that quantity; a price list has no one quantity, so it is each. */
const isLot = (item: PriceIncreaseLetterItem) =>
  item.priceUnitCode === "LOT" && item.basis === "break";

export const unitText = (item: PriceIncreaseLetterItem) =>
  item.priceUnitCode === "THO" ? "per 1,000" : isLot(item) ? "lot" : "each";

/** "From 0" reads as "Any quantity"; a band starts at its quantity, a break is that quantity. */
export const quantityText = (item: PriceIncreaseLetterItem) =>
  item.basis === "band"
    ? item.quantity <= 1
      ? "Any quantity"
      : `${qty(item.quantity)} and over`
    : qty(item.quantity);

/** Prices are per each in the database; a per-1,000 or a lot price reads as such. */
export const shown = (item: PriceIncreaseLetterItem, value: number) =>
  item.priceUnitCode === "THO"
    ? linePrice(value * 1000, 1000)
    : isLot(item)
      ? linePrice(value * item.quantity, 0)
      : linePrice(value, 1);

/** A price with its unit: "2.24 each", "1,150.00 per 1,000". */
export const priceText = (item: PriceIncreaseLetterItem, value: number) =>
  `${shown(item, value)} ${unitText(item)}`;

/** The letter's heading line. */
export const letterHeading = (letter: PriceIncreaseLetter) =>
  `Price adjustment effective ${longDate(letter.effectiveDate)}`;

/** The body of the letter, after "Hello,". */
export const paragraphs = (letter: PriceIncreaseLetter) => {
  const starts = longDate(letter.effectiveDate);
  const change =
    letter.pct > 0
      ? `prices on your items will increase by ${pctText(letter.pct)}`
      : `prices on your items will change by ${pctText(letter.pct)}`;
  return [
    `Thank you for your business with ${COMPANY}. We are writing to let you know about a price adjustment on your orders.`,
    "Over the past year our corrugated board suppliers have raised their prices, and costs for labour, freight and other materials have gone up as well. We have held our prices as long as we could and kept this change as small as possible.",
    `Starting ${starts}, ${change}. Orders we receive before that date will be billed at your current pricing.${
      letter.items.length > 0 ? " Your new prices are listed below." : ""
    }`,
    "If you have any questions, or would like to talk about order quantities or scheduling that could help offset the change, please give us a call.",
    "We appreciate working with you.",
  ];
};

/** The letter as plain text, for an email. */
export const letterText = (letter: PriceIncreaseLetter, signedBy: string): string =>
  [
    longDate(todayIso()),
    "",
    letter.customerName,
    "",
    letterHeading(letter),
    "",
    "Hello,",
    "",
    ...paragraphs(letter).flatMap((p) => [p, ""]),
    ...(letter.items.length > 0
      ? [
          ...letter.items.map(
            (i) =>
              `${i.partNo}${i.customerRef ? ` (${i.customerRef})` : ""} ${i.description}, ${quantityText(i)}: ${shown(i, i.oldPrice)} -> ${shown(i, i.newPrice)} ${unitText(i)} (${letter.currencyCode})`,
          ),
          "",
        ]
      : []),
    signedBy,
    COMPANY,
  ].join("\n");
