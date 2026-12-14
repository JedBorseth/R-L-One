import { QuoteRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { IncreasesLive, increasesHandlers } from "./increases-handlers.ts";
import { PriceBooksLive, priceBooksHandlers } from "./price-books-handlers.ts";
import { QuotesLive, quotesHandlers } from "./quotes-handlers.ts";
import { StockSheetsLive, stockSheetsHandlers } from "./stock-sheets-handlers.ts";

/**
 * Quoting RPCs (docs/quoting.md), implemented in four parts: quotes and settings, board
 * price books, price increases, and the stock sheets card.
 */
export const QuoteHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    return {
      ...(yield* quotesHandlers),
      ...(yield* priceBooksHandlers),
      ...(yield* increasesHandlers),
      ...(yield* stockSheetsHandlers),
    };
  }),
).pipe(Layer.provide(Layer.mergeAll(QuotesLive, PriceBooksLive, IncreasesLive, StockSheetsLive)));
