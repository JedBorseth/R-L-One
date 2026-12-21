import { CurrentUser, StockBoardLine, StockBoardRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { eachOf, withCosts } from "../stock/redact.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { StockBoardPurchasing } from "./StockBoardPurchasing.ts";

/** Sheet costs and supplier prices are costs: blanked for staff without `costs.view`. */
const blankLine = (line: StockBoardLine) =>
  new StockBoardLine({ ...line, sheetCost: null, suppliers: [], lastPricePerMsf: null });

export const StockBoardHandlers = StockBoardRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* StockBoardPurchasing;
    return {
      listStockBoard: (input) => service.list(input).pipe(withCosts(eachOf(blankLine))),
      raiseStockBoardPurchaseOrders: (input) => service.raise(input),
      reviewStockBoardOrder: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* service.review(input, user.can("costs.view"));
        }),
      setStockBoardSettings: (input) => service.setSettings(input).pipe(withCosts(blankLine)),
    };
  }),
).pipe(
  Layer.provide(StockBoardPurchasing.layer),
  Layer.provide(PurchasingRepo.layer),
  Layer.provide(QuotingSetupRepo.layer),
  Layer.provide(QuoteEngines.layer),
);
