import * as Effect from "effect/Effect";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { eachShownBy, redactStockSheet } from "./redact.ts";
import { StockSheetRepo } from "./StockSheetRepo.ts";

/** Stock sheets for the quote editor's card (docs/quoting.md, "Stock sheets"). */
export const StockSheetsLive = StockSheetRepo.layer;

export const stockSheetsHandlers = Effect.map(
  StockSheetRepo,
  (repo) =>
    ({
      listStockSheets: (query) => eachShownBy(redactStockSheet)(repo.list(query)),
    }) satisfies Partial<QuoteHandlerFns>,
);
