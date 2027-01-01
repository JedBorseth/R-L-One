import type { CompanySettings, PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import { signOff } from "@/components/email/sign-off";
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

/**
 * A break is its quantity; a price list's price starts at one. From 0 that is "Any quantity", or
 * "Other quantities" when `items`, the letter's, also have the item's breaks.
 */
export const quantityText = (
  item: PriceIncreaseLetterItem,
  items: ReadonlyArray<PriceIncreaseLetterItem>,
) => {
  if (item.basis === "break") return qty(item.quantity);
  if (item.quantity > 1) return `${qty(item.quantity)} and over`;
  return items.some((i) => i.basis === "break" && i.partNo === item.partNo)
    ? "Other quantities"
    : "Any quantity";
};

const amount = (item: PriceIncreaseLetterItem, value: number) =>
  item.priceUnitCode === "THO"
    ? linePrice(value * 1000, 1000)
    : isLot(item)
      ? linePrice(value * item.quantity, 0)
      : linePrice(value, 1);

/** Prices are per each in the database; a per-1,000 or a lot price reads as such. */
export const shown = (item: PriceIncreaseLetterItem, value: number) => `$${amount(item, value)}`;

/** A price with its unit: "$2.240 each", "$1,150.00 per 1,000". */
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
    // By ship date, as the app bills (docs/departures.md, "Price increases apply by ship date").
    `Starting ${starts}, ${change}. What we ship before that date is billed at your current prices. What we ship on or after it is billed at the new prices, including orders you have already placed.${
      letter.items.length > 0 ? " Your current and new prices are listed below." : ""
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
              `${i.partNo}${i.customerRef ? ` (${i.customerRef})` : ""} ${i.description}, ${quantityText(i, letter.items)}: ${shown(i, i.oldPrice)} -> ${shown(i, i.newPrice)} ${unitText(i)} (${letter.currencyCode})`,
          ),
          "",
        ]
      : []),
    signedBy,
    COMPANY,
  ].join("\n");

/** What the email says; the letter itself is the PDF. */
export const letterEmailText = (
  letter: PriceIncreaseLetter,
  senderName: string,
  company: CompanySettings | null,
): string =>
  [
    "Hello,",
    "",
    `Attached is our letter about a price adjustment effective ${longDate(letter.effectiveDate)}${
      letter.items.length > 0 ? ", with your new prices" : ""
    }.`,
    "",
    "If you have any questions, please reply to this email or give us a call.",
    "",
    signOff(senderName, company),
  ].join("\n");
