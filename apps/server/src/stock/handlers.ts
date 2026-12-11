import { StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { StockRepo } from "./StockRepo.ts";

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
      minimumStockList: ({ kind }) => repo.minimumStockList(kind),
    };
  }),
).pipe(Layer.provide(StockRepo.layer));
