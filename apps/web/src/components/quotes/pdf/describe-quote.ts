import { Quote, QuoteBreak } from "@rl-one/domain";
import {
  type OneTimeCharge,
  type OtherPrice,
  otherWayBreak,
  otherWayRun,
  perPalletOfResult,
  type QuoteDescription,
  type QuoteFreight,
  type QuotingContext,
  quoteEngine,
  quoteFreight,
  ratesOfQuote,
  runQuote,
  storedOtherPrice,
  withQuoteRates,
} from "@rl-one/domain/quoting";
import { storedOneTime } from "../quote-copy";

/** A quote with what its engine says about it, as the copy prints it. */
export interface DocItem {
  readonly quote: Quote;
  readonly description: QuoteDescription | null;
  readonly oneTime: ReadonlyArray<OneTimeCharge>;
  /** A second price for each break, printed under its own. */
  readonly otherPrice?: OtherPrice | null | undefined;
  /** Pieces per pallet; null when not known. */
  readonly perPallet: number | null;
  /** The freight beside each price; left out or empty when there is none. */
  readonly freight?: ReadonlyArray<QuoteFreight> | undefined;
}

/**
 * What the engine says about `quote` for its copy, priced at the quote's own exchange rates. A
 * quote whose copy gives only one of its two prices reads as that one all through.
 */
export const describeQuote = (quote: Quote, setupCtx: QuotingContext): DocItem => {
  const item = describeSaved(quote, setupCtx);
  const other = item.otherPrice ?? null;
  if (other === null || quote.copy.prices === "both") return item;
  if (quote.copy.prices === "own") return { ...item, otherPrice: null };
  const ctx = withQuoteRates(setupCtx, ratesOfQuote(quote, setupCtx.settings));
  const way = otherWayRun(quote.quoteType, quote.inputs, ctx);
  return {
    ...item,
    quote: new Quote({
      ...quote,
      breaks: quote.breaks.flatMap((b) => {
        const at = otherWayBreak(other, b);
        return at === null ? [] : [new QuoteBreak({ ...at })];
      }),
    }),
    description: way?.run.description ?? item.description,
    perPallet: way ? perPalletOfResult(way.run.result) : item.perPallet,
    otherPrice: null,
  };
};

const describeSaved = (quote: Quote, setupCtx: QuotingContext): DocItem => {
  const ctx = withQuoteRates(setupCtx, ratesOfQuote(quote, setupCtx.settings));
  const savedOneTime = storedOneTime(quote.results);
  const perPallet = perPalletOfResult(quote.results);
  try {
    if (savedOneTime !== null) {
      // Stored results already hold one-time charges; skip re-running full costing on print.
      const engine = quoteEngine(quote.quoteType);
      const inputs = engine.normalize(quote.inputs, ctx);
      return {
        quote,
        description: engine.describe(inputs, ctx),
        oneTime: savedOneTime,
        otherPrice: storedOtherPrice(quote.results),
        perPallet,
        freight: quoteFreight(quote.results),
      };
    }
    const run = runQuote(quote.quoteType, quote.inputs, ctx);
    return {
      quote,
      description: run.description,
      oneTime: run.result.oneTime,
      otherPrice: run.result.otherPrice ?? null,
      perPallet: perPalletOfResult(run.result),
      freight: quoteFreight(run.result),
    };
  } catch {
    return { quote, description: null, oneTime: savedOneTime ?? [], perPallet };
  }
};
