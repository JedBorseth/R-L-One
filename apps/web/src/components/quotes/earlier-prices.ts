import type { Quote, QuoteVersion } from "@rl-one/domain";
import type { EarlierPrices } from "@rl-one/domain/quoting";

/**
 * The prices of the version a requote was made from, which the customer has: shown beside the new
 * ones. Null for a first quote, for staff who don't see prices, and when the customer's copy gives
 * the quote's other price (a partition the other way), which is not the one on screen.
 */
export const earlierPricesOf = (
  quote: Pick<Quote, "requoteOf" | "versions" | "copy">,
): EarlierPrices | null => {
  if (quote.requoteOf === null || quote.copy.prices === "other") return null;
  const before = quote.versions.find((v) => v.reference === quote.requoteOf);
  return before === undefined || before.prices.length === 0
    ? null
    : { reference: before.reference, prices: before.prices };
};

/**
 * The newer version of a quote that is still a draft: until it goes out the customer holds this
 * one, which can still be won, lost or converted.
 */
export const requoteInHand = (
  quote: Pick<Quote, "quoteNo" | "versions" | "replacedBy">,
): QuoteVersion | undefined =>
  quote.replacedBy === null
    ? quote.versions.find(
        (v) => v.quoteNo > quote.quoteNo && v.status === "draft" && v.sentAt === null,
      )
    : undefined;
