import { StockReportRpcs, StockRpcs, StocktakeRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { offsetPage } from "../shared/Paging.ts";
import { CustomerLocationRepo } from "./CustomerLocationRepo.ts";
import { loadTags } from "./loadTags.ts";
import {
  blankCountResult,
  blankMovement,
  blankPallet,
  blankPart,
  blankPartDetail,
  blankRetainedPallet,
  blankStocktake,
  blankStocktakeDetail,
  blankTransfer,
  eachOf,
  eachRowOf,
  withCosts,
} from "./redact.ts";
import { StockRepo } from "./StockRepo.ts";
import { StockReportRepo } from "./StockReportRepo.ts";
import { StocktakeRepo } from "./StocktakeRepo.ts";

export const StockHandlers = StockRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* StockRepo;
    const customerLocations = yield* CustomerLocationRepo;
    return {
      listParts: (input) => repo.listParts(input).pipe(withCosts(eachOf(blankPart))),
      pageParts: (input) => offsetPage(repo.listParts, input).pipe(withCosts(eachRowOf(blankPart))),
      getPart: ({ id }) => repo.getPart(id).pipe(withCosts(blankPartDetail)),
      createPart: (input) => repo.createPart(input).pipe(withCosts(blankPart)),
      updatePart: (input) => repo.updatePart(input).pipe(withCosts(blankPart)),
      listPallets: (input) => repo.listPallets(input).pipe(withCosts(eachOf(blankPallet))),
      pagePallets: (input) =>
        offsetPage(repo.listPallets, input).pipe(withCosts(eachRowOf(blankPallet))),
      openPalletCounts: () => repo.openPalletCounts(),
      adjustStock: (input) => repo.adjustStock(input).pipe(withCosts(blankPallet)),
      adjustPalletStock: (input) => repo.adjustPalletStock(input).pipe(withCosts(blankPartDetail)),
      recordWarehouseUse: (input) =>
        repo.recordWarehouseUse(input).pipe(withCosts(blankPartDetail)),
      transferStock: (input) => repo.transferStock(input).pipe(withCosts(blankTransfer)),
      splitPallet: (input) => repo.splitPallet(input).pipe(withCosts(blankTransfer)),
      movePallet: ({ palletId, locationCode, from }) =>
        repo
          .movePallets([{ palletId, to: locationCode, ...(from === undefined ? {} : { from }) }])
          .pipe(
            Effect.map(([pallet]) => pallet!),
            withCosts(blankPallet),
          ),
      movePallets: ({ moves }) => repo.movePallets(moves).pipe(withCosts(eachOf(blankPallet))),
      listLoadTags: ({ palletIds }) => loadTags(sql, palletIds),
      allocatePallet: ({ palletId, worksOrderNo }) =>
        repo.allocatePallet(palletId, worksOrderNo).pipe(withCosts(blankPallet)),
      listStockMovements: (input) =>
        repo.listMovements(input).pipe(withCosts(eachOf(blankMovement))),
      pageStockMovements: ({ oldestFirst, ...input }) =>
        offsetPage(repo.listMovements, {
          ...input,
          byDay: oldestFirst ? ("oldest" as const) : ("newest" as const),
        }).pipe(withCosts(eachRowOf(blankMovement))),
      // The RPC itself needs `costs.view`.
      stockValuation: (input) => repo.valuation(input),
      stockAdjustmentTotals: ({ from, to }) => repo.adjustmentTotals(from, to),
      minimumStockList: (input) => repo.minimumStockList(input),
      locationStock: (input) => repo.locationStock(input),
      pageLocationStock: (input) => offsetPage(repo.locationStock, input),
      customerLocationStock: (input) => customerLocations.customerLocationStock(input),
      pageCustomerLocationStock: (input) =>
        offsetPage(customerLocations.customerLocationStock, input),
      locatedStock: (input) => customerLocations.locatedStock(input),
      pageLocatedStock: (input) => offsetPage(customerLocations.locatedStock, input),
      transferCustomerLocationStock: (input) => customerLocations.transfer(input),
    };
  }),
).pipe(Layer.provide(Layer.mergeAll(StockRepo.layer, CustomerLocationRepo.layer)));

export const StocktakeHandlers = StocktakeRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* StocktakeRepo;
    return {
      listStocktakes: (input) => repo.list(input).pipe(withCosts(eachOf(blankStocktake))),
      getStocktake: ({ id }) => repo.get(id).pipe(withCosts(blankStocktakeDetail)),
      // Quantities only: nothing to blank.
      listStocktakePallets: ({ id }) => repo.pallets(id),
      listPartStocktakes: (input) => repo.listForPart(input),
      createStocktake: (input) => repo.create(input).pipe(withCosts(blankStocktakeDetail)),
      recordStocktakeCount: (input) => repo.recordCount(input).pipe(withCosts(blankCountResult)),
      importStocktakeCounts: ({ stocktakeId, rows, ifCounted }) =>
        repo.importCounts(stocktakeId, rows, ifCounted),
      listStocktakeCounts: (input) => repo.listCounts(input),
      changeStocktakeCount: ({ id, quantity }) => repo.changeCount(id, quantity),
      deleteStocktakeCount: ({ id }) => repo.deleteCount(id),
      postStocktake: ({ id, ...options }) =>
        repo.post(id, options).pipe(withCosts(blankStocktakeDetail)),
      cancelStocktake: ({ id }) => repo.cancel(id).pipe(withCosts(blankStocktakeDetail)),
    };
  }),
).pipe(Layer.provide(StocktakeRepo.layer));

export const StockReportHandlers = StockReportRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* StockReportRepo;
    return {
      materialStockList: (input) => repo.materialStockList(input),
      // The valuations themselves need `costs.view`.
      materialStockValuation: (input) => repo.materialStockValuation(input),
      finishedStockValuation: (input) => repo.finishedStockValuation(input),
      customerStockStatus: (input) => repo.customerStockStatus(input),
      finishedStockCover: (input) => repo.finishedStockCover(input),
      customerStockRetention: (input) =>
        repo.customerStockRetention(input).pipe(withCosts(eachOf(blankRetainedPallet))),
    };
  }),
).pipe(Layer.provide(StockReportRepo.layer));
