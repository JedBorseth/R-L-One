import { StockBoardLine, StockBoardRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { eachOf, withCosts } from "../stock/redact.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { StockBoardPurchasing } from "./StockBoardPurchasing.ts";

/** Sheet costs and supplier prices are costs: blanked for staff without `costs.view`. */
const blankLine = (line: StockBoardLine) =>
  new StockBoardLine({ ...line, sheetCost: null, suppliers: [] });

export const StockBoardHandlers = StockBoardRpcs.toLayer(
  Effect.gen(function* () {
    const service = yield* StockBoardPurchasing;
    return {
      listStockBoard: (input) => service.list(input).pipe(withCosts(eachOf(blankLine))),
      raiseStockBoardPurchaseOrders: (input) => service.raise(input),
    };
  }),
).pipe(Layer.provide(StockBoardPurchasing.layer), Layer.provide(PurchasingRepo.layer));
