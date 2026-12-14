import { StockReportRpcs, StockRpcs, StocktakeRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { StockRepo } from "./StockRepo.ts";
import { StockReportRepo } from "./StockReportRepo.ts";
import { StocktakeRepo } from "./StocktakeRepo.ts";

export const StockHandlers = StockRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* StockRepo;
    return {
      listParts: (input) => repo.listParts(input),
      getPart: ({ id }) => repo.getPart(id),
      createPart: (input) => repo.createPart(input),
      updatePart: (input) => repo.updatePart(input),
      listPallets: (input) => repo.listPallets(input),
      adjustStock: (input) => repo.adjustStock(input),
      transferStock: (input) => repo.transferStock(input),
      allocatePallet: ({ palletId, worksOrderNo }) => repo.allocatePallet(palletId, worksOrderNo),
      listStockMovements: (input) => repo.listMovements(input),
      stockValuation: (input) => repo.valuation(input),
      minimumStockList: (input) => repo.minimumStockList(input),
    };
  }),
).pipe(Layer.provide(StockRepo.layer));

export const StocktakeHandlers = StocktakeRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* StocktakeRepo;
    return {
      listStocktakes: (input) => repo.list(input),
      getStocktake: ({ id }) => repo.get(id),
      createStocktake: (input) => repo.create(input),
      recordStocktakeCount: (input) => repo.recordCount(input),
      importStocktakeCounts: ({ stocktakeId, rows }) => repo.importCounts(stocktakeId, rows),
      listStocktakeCounts: (input) => repo.listCounts(input),
      deleteStocktakeCount: ({ id }) => repo.deleteCount(id),
      postStocktake: ({ id, zeroUncounted }) => repo.post(id, zeroUncounted ?? false),
      cancelStocktake: ({ id }) => repo.cancel(id),
    };
  }),
).pipe(Layer.provide(StocktakeRepo.layer));

export const StockReportHandlers = StockReportRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* StockReportRepo;
    return {
      materialStockList: (input) => repo.materialStockList(input),
      materialStockValuation: (input) => repo.materialStockValuation(input),
      finishedStockValuation: (input) => repo.finishedStockValuation(input),
      customerStockStatus: (input) => repo.customerStockStatus(input),
      customerStockRetention: (input) => repo.customerStockRetention(input),
    };
  }),
).pipe(Layer.provide(StockReportRepo.layer));
