import { PurchasingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BoardPurchasing } from "./BoardPurchasing.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { RollPurchasing } from "./RollPurchasing.ts";

/**
 * Purchasing over an engine registry (`QuoteEngines`), which the caller provides: roll
 * purchasing re-runs a quote's engine for the rolls it needs.
 */
export const PurchasingServices = Layer.merge(RollPurchasing.layer, BoardPurchasing.layer).pipe(
  Layer.provideMerge(PurchasingRepo.layer),
  Layer.provide(StockRepo.layer),
  Layer.provide(QuoteRepo.layer.pipe(Layer.provide(QuotingSetupRepo.layer))),
);

export const PurchasingHandlers = PurchasingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PurchasingRepo;
    const rolls = yield* RollPurchasing;
    const board = yield* BoardPurchasing;
    return {
      listPurchaseOrders: (input) => repo.listPurchaseOrders(input),
      listPurchaseOrderLines: (input) => repo.listPurchaseOrderLines(input),
      getPurchaseOrder: ({ poNo }) => repo.getPurchaseOrder(poNo),
      createPurchaseOrder: (input) => repo.createPurchaseOrder(input),
      updatePurchaseOrder: (input) => repo.updatePurchaseOrder(input),
      addPurchaseOrderLine: ({ poNo, line }) => repo.addPurchaseOrderLine(poNo, line),
      updatePurchaseOrderLine: (input) => repo.updatePurchaseOrderLine(input),
      completePurchaseOrderLine: ({ id }) => repo.completePurchaseOrderLine(id),
      cancelPurchaseOrderLine: ({ id }) => repo.cancelPurchaseOrderLine(id),
      receiveGoods: (input) => repo.receiveGoods(input),
      listGoodsReceipts: (input) => repo.listGoodsReceipts(input),
      getGoodsReceipt: ({ grnNo }) => repo.getGoodsReceipt(grnNo),
      listPurchaseFollowUps: (input) => repo.listPurchaseFollowUps(input),
      clearPurchaseFollowUp: (input) => repo.clearPurchaseFollowUp(input),
      rollNeeds: (input) => rolls.needs(input),
      raiseRollPurchaseOrder: (input) => rolls.raise(input),
      listJobBoardProposals: () => board.proposals(),
      raiseJobBoardPurchaseOrders: (input) => board.raise(input),
    };
  }),
).pipe(Layer.provide(PurchasingServices), Layer.provide(QuoteEngines.layer));
