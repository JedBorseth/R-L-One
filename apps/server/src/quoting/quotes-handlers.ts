import {
  CurrentUser,
  ExchangeRates,
  Forbidden,
  type Quote,
  QuoteConversionPreview,
  QuoteEmailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { RouteOps } from "../estimating/RouteOps.ts";
import { KitRepo } from "../kits/KitRepo.ts";
import { BoardDecisions } from "../purchasing/BoardDecisions.ts";
import { BoardPurchasing } from "../purchasing/BoardPurchasing.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { SalesOrderLive } from "../sales/handlers.ts";
import { actorId } from "../shared/Actor.ts";
import { askAboutOrder, askAboutQuote } from "../shared/AskFirst.ts";
import { offsetPage } from "../shared/Paging.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BankOfCanada } from "./BankOfCanada.ts";
import { ConvertQuote } from "./ConvertQuote.ts";
import { FxRateRepo } from "./FxRateRepo.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { ItemPalletCharges } from "./ItemPalletCharges.ts";
import { kitPartCosts } from "./kitPartCosts.ts";
import { MissingSteps } from "./MissingSteps.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuoteRepo } from "./QuoteRepo.ts";
import { QuoteSets } from "./QuoteSets.ts";
import { QuotingSetupRepo } from "./QuotingSetupRepo.ts";
import {
  redactConvertResult,
  redactQuote,
  redactQuoteEmailed,
  redactQuoteListSummary,
  redactQuoteSet,
  redactQuoteSummary,
  redactQuoteTypeChange,
  redactQuotingSetup,
  visibleSort,
} from "./redact.ts";

/**
 * The quote services over an engine registry (`QuoteEngines`) and the Bank of Canada
 * (`BankOfCanada`), which the caller provides: the live ones below, or a test's. Requires
 * `SqlClient` and the shared services.
 */
const SpecServices = SpecRepo.layer.pipe(Layer.provide(RouteOps.layer));

export const QuotesServices = ConvertQuote.layer.pipe(
  Layer.merge(MissingSteps.layer),
  Layer.provideMerge(QuoteRepo.layer),
  Layer.provideMerge(QuoteSets.layer),
  Layer.provideMerge(QuotingSetupRepo.layer),
  Layer.provideMerge(FxRateRepo.layer),
  Layer.provideMerge(ItemPalletCharges.layer),
  Layer.provide(KitRepo.layer.pipe(Layer.provide(SpecServices))),
  Layer.provide(SpecServices),
  Layer.provide(SalesOrderLive),
  // Jobs the converted order sends for a board decision. Built apart (`fresh`): purchasing
  // brings quoting settings on the live engines, which would otherwise be shared with the ones
  // above in place of the caller's engines.
  Layer.provide(
    Layer.fresh(
      BoardDecisions.layer.pipe(
        Layer.provideMerge(BoardPurchasing.layer),
        Layer.provide(PurchasingRepo.layer),
        Layer.provide(StockRepo.layer),
      ),
    ),
  ),
);

/** Quotes, quoting settings and rate tables, priced by the real engines. */
export const QuotesLive = QuotesServices.pipe(
  Layer.provide(QuoteEngines.layer),
  Layer.provide(BankOfCanada.layerLive),
);

export const quotesHandlers = Effect.gen(function* () {
  const setup = yield* QuotingSetupRepo;
  const fx = yield* FxRateRepo;
  const itemPallets = yield* ItemPalletCharges;
  const sql = yield* SqlClient.SqlClient;
  const quotes = yield* QuoteRepo;
  const converter = yield* ConvertQuote;
  const missingSteps = yield* MissingSteps;
  const sets = yield* QuoteSets;
  /** Blanks the prices, costs and workings the caller may not see. */
  const visible = <E, R>(quote: Effect.Effect<Quote, E, R>) =>
    Effect.gen(function* () {
      const q = yield* quote;
      return redactQuote(yield* CurrentUser, q);
    });
  const handlers: Pick<
    QuoteHandlerFns,
    | "getQuotingSetup"
    | "updateQuotingSettings"
    | "latestFxRate"
    | "getExchangeRates"
    | "refreshFxRate"
    | "countItemPalletCharges"
    | "applyItemPalletCharge"
    | "setQuotingRates"
    | "listQuotes"
    | "pageQuotes"
    | "listQuoteFilterOptions"
    | "searchQuotesBySize"
    | "pageQuotesBySize"
    | "summarizeQuotes"
    | "listMyQuoteFollowUps"
    | "getQuote"
    | "rateQuote"
    | "createQuote"
    | "saveQuote"
    | "previewQuoteTypeChange"
    | "changeQuoteType"
    | "duplicateQuote"
    | "deleteQuote"
    | "sendQuote"
    | "emailQuote"
    | "requoteQuote"
    | "setQuoteStatus"
    | "submitQuote"
    | "withdrawQuote"
    | "decideQuote"
    | "takeBackQuoteApproval"
    | "markQuoteAiReviewed"
    | "saveQuoteSet"
    | "deleteQuoteSet"
    | "previewQuoteConversion"
    | "getKitPartCosts"
    | "getMissingRouteSteps"
    | "addMissingRouteSteps"
    | "convertQuote"
  > = {
    getQuotingSetup: () =>
      Effect.gen(function* () {
        const s = yield* setup.get();
        return redactQuotingSetup(yield* CurrentUser, s);
      }),
    updateQuotingSettings: ({ settings }) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        // Staff who can't see prices were sent the pallet prices and starting margins blank:
        // theirs say nothing.
        const { palletPrices: _, usdPalletPrice: __, startingMargins: ___, ...rest } = settings;
        const s = yield* setup.updateSettings(user.can("prices.view") ? settings : rest);
        if (settings.approval !== undefined) yield* quotes.releaseUnneeded();
        return redactQuotingSetup(user, s);
      }),
    latestFxRate: () => fx.latest(),
    getExchangeRates: () =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        const rates = yield* fx.today();
        return new ExchangeRates({
          buying: user.can("costs.view") ? rates.buying : null,
          selling: user.can("prices.view") ? rates.selling : null,
          usdPalletPrice: user.can("prices.view") ? rates.usdPalletPrice : null,
        });
      }),
    refreshFxRate: () =>
      Effect.gen(function* () {
        yield* fx.refresh(yield* actorId);
        const s = yield* setup.get();
        return redactQuotingSetup(yield* CurrentUser, s);
      }),
    countItemPalletCharges: () => itemPallets.counts(),
    applyItemPalletCharge: ({ scope, price }) =>
      Effect.gen(function* () {
        if (!(yield* CurrentUser).can("prices.edit")) {
          return yield* new Forbidden({ permission: "prices.edit" });
        }
        return yield* itemPallets.apply(scope, price);
      }),
    setQuotingRates: ({ ratesKey, value, seen, ...when }) =>
      Effect.gen(function* () {
        const s = yield* setup.setRates(ratesKey, value, seen, when);
        return redactQuotingSetup(yield* CurrentUser, s);
      }),
    listQuotes: (filter) =>
      Effect.gen(function* () {
        const rows = yield* quotes.list(filter);
        const user = yield* CurrentUser;
        return rows.map((q) => redactQuoteSummary(user, q));
      }),
    pageQuotes: (input) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        const { rows, next } = yield* quotes.page(visibleSort(user, input));
        return { rows: rows.map((q) => redactQuoteSummary(user, q)), next };
      }),
    listQuoteFilterOptions: () => quotes.filterOptions(),
    // No price, cost or contact on a size match: nothing to hide.
    searchQuotesBySize: (query) => quotes.searchBySize(query),
    pageQuotesBySize: (query) => offsetPage(quotes.searchBySize, query),
    summarizeQuotes: (filter) =>
      Effect.gen(function* () {
        const summary = yield* quotes.summarize(filter);
        return redactQuoteListSummary(yield* CurrentUser, summary);
      }),
    listMyQuoteFollowUps: () => quotes.followUps(),
    getQuote: ({ quoteNo }) => visible(quotes.get(quoteNo)),
    rateQuote: ({ quoteNo, winRatingPct }) => visible(quotes.rate(quoteNo, winRatingPct)),
    createQuote: (input) => visible(quotes.create(input)),
    /**
     * A caller without `prices.view` never saw the manual prices or the quote's selling
     * divisor, so any they send are dropped and the saved ones kept; everything else saves as
     * usual.
     */
    saveQuote: (input) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        const { priceOverrides: _, usdSell: __, ...rest } = input;
        return yield* visible(
          askAboutQuote(
            quotes.get(input.quoteNo),
            quotes.save(user.can("prices.view") ? input : rest),
          ),
        );
      }),
    previewQuoteTypeChange: ({ quoteNos, to }) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        const changes = yield* quotes.previewTypeChange(quoteNos, to);
        return changes.map((change) => redactQuoteTypeChange(user, change));
      }),
    changeQuoteType: ({ quoteNo, to }) => visible(quotes.changeType(quoteNo, to)),
    duplicateQuote: ({ quoteNo, customerCode, keepRates, requestNo }) =>
      visible(quotes.duplicate(quoteNo, customerCode, keepRates, requestNo)),
    deleteQuote: ({ quoteNo }) => quotes.remove(quoteNo),
    sendQuote: (input) => visible(quotes.send(input)),
    /** The quote with the record of the email just sent or tried (docs/email.md). */
    emailQuote: (input) =>
      Effect.gen(function* () {
        const { quote, emailId } = yield* quotes.email(input);
        const email = quote.emails.find((e) => e.id === emailId);
        if (email === undefined) return yield* Effect.die(`Email ${emailId} was not kept`);
        return redactQuoteEmailed(yield* CurrentUser, new QuoteEmailed({ quote, email }));
      }),
    requoteQuote: (input) => visible(quotes.requote(input)),
    setQuoteStatus: (input) => visible(quotes.setStatus(input)),
    submitQuote: ({ quoteNo, note }) => visible(quotes.submit(quoteNo, note)),
    withdrawQuote: ({ quoteNo, note }) => visible(quotes.withdraw(quoteNo, note)),
    decideQuote: ({ quoteNo, decision, note, prices, acceptNoCost }) =>
      visible(quotes.decide(quoteNo, decision, note, prices, acceptNoCost)),
    takeBackQuoteApproval: ({ quoteNo, note }) => visible(quotes.takeBackApproval(quoteNo, note)),
    markQuoteAiReviewed: ({ quoteNo }) => visible(quotes.markAiReviewed(quoteNo)),
    saveQuoteSet: (input) =>
      Effect.gen(function* () {
        const set = yield* sets.save(input);
        return redactQuoteSet(yield* CurrentUser, set);
      }),
    deleteQuoteSet: ({ id }) => sets.remove(id),
    /** Raising the sales order as well is an order entry, so it also needs `orders.edit`. */
    previewQuoteConversion: ({ quoteNo, otherPrice }) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        const preview = yield* converter.preview(quoteNo, otherPrice);
        return user.can("prices.view")
          ? preview
          : new QuoteConversionPreview({ ...preview, freight: [] });
      }),
    getKitPartCosts: ({ itemNos, partIds, quoteNos = [] }) =>
      kitPartCosts(itemNos, partIds, quoteNos).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    getMissingRouteSteps: missingSteps.get,
    addMissingRouteSteps: missingSteps.add,
    convertQuote: (input) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        if (input.order !== undefined && !user.can("orders.edit")) {
          return yield* new Forbidden({ permission: "orders.edit" });
        }
        const result = yield* askAboutOrder(sql)(
          input.order?.addToOrderNo ?? null,
          converter.convert(input),
          ({ salesOrderNo }) => (salesOrderNo === null ? [] : [salesOrderNo]),
        );
        return redactConvertResult(user, result);
      }),
  };
  return handlers;
});
