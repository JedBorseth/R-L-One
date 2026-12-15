import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RouteOps } from "../estimating/RouteOps.ts";
import { SalesOrderLive } from "../sales/handlers.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";
import { ConvertQuote } from "./ConvertQuote.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuoteRepo } from "./QuoteRepo.ts";
import { QuotingSetupRepo } from "./QuotingSetupRepo.ts";

/**
 * The quote services over an engine registry (`QuoteEngines`), which the caller provides:
 * the live registry below, or a test's. Requires `SqlClient` and the shared services.
 */
export const QuotesServices = ConvertQuote.layer.pipe(
  Layer.provideMerge(QuoteRepo.layer),
  Layer.provideMerge(QuotingSetupRepo.layer),
  Layer.provide(SpecRepo.layer.pipe(Layer.provide(RouteOps.layer))),
  Layer.provide(SalesOrderLive),
);

/** Quotes, quoting settings and rate tables, priced by the real engines. */
export const QuotesLive = QuotesServices.pipe(Layer.provide(QuoteEngines.layer));

export const quotesHandlers = Effect.gen(function* () {
  const setup = yield* QuotingSetupRepo;
  const quotes = yield* QuoteRepo;
  const converter = yield* ConvertQuote;
  const handlers: Pick<
    QuoteHandlerFns,
    | "getQuotingSetup"
    | "updateQuotingSettings"
    | "setQuotingRates"
    | "listQuotes"
    | "summarizeQuotes"
    | "getQuote"
    | "rateQuote"
    | "createQuote"
    | "saveQuote"
    | "duplicateQuote"
    | "deleteQuote"
    | "sendQuote"
    | "requoteQuote"
    | "setQuoteStatus"
    | "submitQuote"
    | "withdrawQuote"
    | "decideQuote"
    | "convertQuote"
  > = {
    getQuotingSetup: () => setup.get(),
    updateQuotingSettings: ({ settings }) => setup.updateSettings(settings),
    setQuotingRates: ({ ratesKey, value }) => setup.setRates(ratesKey, value),
    listQuotes: (filter) => quotes.list(filter),
    summarizeQuotes: (filter) => quotes.summarize(filter),
    getQuote: ({ quoteNo }) => quotes.get(quoteNo),
    rateQuote: ({ quoteNo, winRatingPct }) => quotes.rate(quoteNo, winRatingPct),
    createQuote: (input) => quotes.create(input),
    saveQuote: (input) => quotes.save(input),
    duplicateQuote: ({ quoteNo, customerCode }) => quotes.duplicate(quoteNo, customerCode),
    deleteQuote: ({ quoteNo }) => quotes.remove(quoteNo),
    sendQuote: (input) => quotes.send(input),
    requoteQuote: (input) => quotes.requote(input),
    setQuoteStatus: (input) => quotes.setStatus(input),
    submitQuote: ({ quoteNo, note }) => quotes.submit(quoteNo, note),
    withdrawQuote: ({ quoteNo, note }) => quotes.withdraw(quoteNo, note),
    decideQuote: ({ quoteNo, decision, note }) => quotes.decide(quoteNo, decision, note),
    convertQuote: (input) => converter.convert(input),
  };
  return handlers;
});
