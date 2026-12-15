import { CurrentUser, Forbidden, PurchasingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { eachOf, withCosts } from "../stock/redact.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BoardPurchasing } from "./BoardPurchasing.ts";
import { KitPartPurchasing } from "./KitPartPurchasing.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { RollPurchasing } from "./RollPurchasing.ts";
import {
  blankBookLine,
  blankLine,
  blankOrder,
  blankPurchasablePart,
  blankSummary,
  blankSupplierPartPrice,
} from "./redact.ts";
import { SupplierPartPrices } from "./SupplierPartPrices.ts";

/**
 * Purchasing over an engine registry (`QuoteEngines`), which the caller provides: roll
 * purchasing re-runs a quote's engine for the rolls it needs.
 */
export const PurchasingServices = Layer.mergeAll(
  RollPurchasing.layer,
  BoardPurchasing.layer,
  SupplierPartPrices.layer,
  KitPartPurchasing.layer,
).pipe(
  Layer.provideMerge(PurchasingRepo.layer),
  Layer.provide(StockRepo.layer),
  Layer.provide(QuoteRepo.layer.pipe(Layer.provide(QuotingSetupRepo.layer))),
);

export const PurchasingHandlers = PurchasingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PurchasingRepo;
    const rolls = yield* RollPurchasing;
    const board = yield* BoardPurchasing;
    const partPrices = yield* SupplierPartPrices;
    const kitParts = yield* KitPartPurchasing;
    return {
      listPurchaseOrders: (input) =>
        repo.listPurchaseOrders(input).pipe(withCosts(eachOf(blankSummary))),
      listPurchaseOrderLines: (input) =>
        repo.listPurchaseOrderLines(input).pipe(withCosts(eachOf(blankBookLine))),
      setPurchaseOrderLineAcknowledged: (input) =>
        repo.setLineAcknowledged(input).pipe(withCosts(blankBookLine)),
      // An expected value is a cost: only staff who can see costs may enter one.
      setPurchaseOrderLineExpectedValue: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (!user.can("costs.view")) return yield* new Forbidden({ permission: "costs.view" });
          return yield* repo.setLineExpectedValue(input);
        }),
      getPurchaseOrder: ({ poNo }) => repo.getPurchaseOrder(poNo).pipe(withCosts(blankOrder)),
      createPurchaseOrder: (input) => repo.createPurchaseOrder(input).pipe(withCosts(blankOrder)),
      updatePurchaseOrder: (input) => repo.updatePurchaseOrder(input).pipe(withCosts(blankOrder)),
      addPurchaseOrderLine: ({ poNo, line }) =>
        repo.addPurchaseOrderLine(poNo, line).pipe(withCosts(blankLine)),
      updatePurchaseOrderLine: (input) =>
        repo.updatePurchaseOrderLine(input).pipe(withCosts(blankLine)),
      completePurchaseOrderLine: ({ id }) =>
        repo.completePurchaseOrderLine(id).pipe(withCosts(blankLine)),
      cancelPurchaseOrderLine: ({ id }) =>
        repo.cancelPurchaseOrderLine(id).pipe(withCosts(blankLine)),
      cancelPurchaseOrder: ({ poNo }) => repo.cancelPurchaseOrder(poNo).pipe(withCosts(blankOrder)),
      recordPurchaseOrderSent: (input) => repo.recordSent(input).pipe(withCosts(blankOrder)),
      listPurchasableParts: (input) =>
        partPrices.purchasable(input).pipe(withCosts(eachOf(blankPurchasablePart))),
      listSupplierPartPrices: (input) =>
        partPrices.list(input).pipe(withCosts(eachOf(blankSupplierPartPrice))),
      upsertSupplierPartPrice: (input) =>
        partPrices.upsert(input).pipe(withCosts(blankSupplierPartPrice)),
      deleteSupplierPartPrice: ({ id }) => partPrices.remove(id),
      // Goods receipts carry quantities only.
      receiveGoods: (input) => repo.receiveGoods(input),
      listGoodsReceipts: (input) => repo.listGoodsReceipts(input),
      getGoodsReceipt: ({ grnNo }) => repo.getGoodsReceipt(grnNo),
      cancelGoodsReceipt: (input) => repo.cancelGoodsReceipt(input),
      listPurchaseFollowUps: (input) => repo.listPurchaseFollowUps(input),
      clearPurchaseFollowUp: (input) => repo.clearPurchaseFollowUp(input),
      rollNeeds: (input) => rolls.needs(input),
      raiseRollPurchaseOrder: (input) => rolls.raise(input),
      listJobBoardProposals: () => board.proposals(),
      listJobsWithoutBoard: () => board.withoutBoard(),
      raiseJobBoardPurchaseOrders: (input) =>
        board.raise(input).pipe(withCosts(eachOf(blankOrder))),
      listKitPartProposals: () => kitParts.proposals(),
      raiseKitPartPurchaseOrders: (input) =>
        kitParts.raise(input).pipe(withCosts(eachOf(blankOrder))),
    };
  }),
).pipe(Layer.provide(PurchasingServices), Layer.provide(QuoteEngines.layer));
