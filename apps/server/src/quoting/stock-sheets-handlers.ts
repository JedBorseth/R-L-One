import * as Effect from "effect/Effect";
import { eachShownBy } from "../shared/Contacts.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { redactStockSheet } from "./redact.ts";
import { StockSheetRepo } from "./StockSheetRepo.ts";

export const StockSheetsLive = StockSheetRepo.layer;

export const stockSheetsHandlers = Effect.map(
  StockSheetRepo,
  (repo) =>
    ({
      listStockSheets: (query) => eachShownBy(redactStockSheet)(repo.list(query)),
    }) satisfies Partial<QuoteHandlerFns>,
);
