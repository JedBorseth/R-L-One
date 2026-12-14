import * as Effect from "effect/Effect";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { StockSheetRepo } from "./StockSheetRepo.ts";

/** Stock sheets for the quote editor's card (docs/quoting.md, "Stock sheets"). */
export const StockSheetsLive = StockSheetRepo.layer;

export const stockSheetsHandlers = Effect.gen(function* () {
  const repo = yield* StockSheetRepo;
  const handlers: Pick<QuoteHandlerFns, "listStockSheets"> = {
    listStockSheets: (query) => repo.list(query),
  };
  return handlers;
});
