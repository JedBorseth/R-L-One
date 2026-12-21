import { BackToBackOrder, CurrentUser, Forbidden, PurchasingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { CallOffRepo } from "../sales/CallOffRepo.ts";
import { OrderEntryLive, SalesOrderLive } from "../sales/handlers.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf, withCosts } from "../stock/redact.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BackToBackOrders } from "./BackToBackOrders.ts";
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

/** Back-to-back orders enter a sales order too, through order entry. */
const BackToBackLive = BackToBackOrders.layer.pipe(
  Layer.provide(OrderEntryLive),
  Layer.provide(Layer.merge(SalesOrderLive, CallOffRepo.layer)),
);

export const PurchasingHandlers = PurchasingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PurchasingRepo;
    const rolls = yield* RollPurchasing;
    const board = yield* BoardPurchasing;
    const partPrices = yield* SupplierPartPrices;
    const kitParts = yield* KitPartPurchasing;
    const backToBack = yield* BackToBackOrders;
    return {
      listPurchaseOrders: (input) =>
        repo.listPurchaseOrders(input).pipe(withCosts(eachOf(blankSummary))),
      pagePurchaseOrders: (input) =>
        repo.pagePurchaseOrders(input).pipe(withCosts(eachRowOf(blankSummary))),
      listPurchaseOrderLines: (input) =>
        repo.listPurchaseOrderLines(input).pipe(withCosts(eachOf(blankBookLine))),
      pagePurchaseOrderLines: (input) =>
        offsetPage(repo.listPurchaseOrderLines, input).pipe(withCosts(eachRowOf(blankBookLine))),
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
      listPurchaseOrdersToPrint: (input) =>
        repo.listToPrint(input).pipe(withCosts(eachOf(blankOrder))),
      listBoardOrdersToPrint: (input) => repo.listBoardOrdersToPrint(input),
      markPurchaseOrdersPrinted: ({ poNos }) =>
        repo.markPrinted(poNos).pipe(Effect.map((marked) => ({ marked }))),
      unlockPurchaseOrder: ({ poNo }) => repo.unlock(poNo).pipe(withCosts(blankOrder)),
      listStaleBoardOrderLines: (input) =>
        repo
          .listPurchaseOrderLines({
            staleBefore: input.orderedBefore,
            ...(input.customerFrom ? { customerFrom: input.customerFrom } : {}),
            ...(input.customerTo ? { customerTo: input.customerTo } : {}),
            sortBy: "ordered",
            limit: 500,
          })
          .pipe(withCosts(eachOf(blankBookLine))),
      cancelPurchaseOrderLines: ({ ids }) =>
        repo.cancelLines(ids).pipe(Effect.map((cancelled) => ({ cancelled }))),
      listPurchasableParts: (input) =>
        partPrices.purchasable(input).pipe(withCosts(eachOf(blankPurchasablePart))),
      listSupplierPartPrices: (input) =>
        partPrices.list(input).pipe(withCosts(eachOf(blankSupplierPartPrice))),
      upsertSupplierPartPrice: (input) =>
        partPrices.upsert(input).pipe(withCosts(blankSupplierPartPrice)),
      deleteSupplierPartPrice: ({ id }) => partPrices.remove(id),
      // Goods receipts carry quantities only.
      receiveGoods: (input) => repo.receiveGoods(input),
      receiveSupplierDelivery: (input) => repo.receiveSupplierDelivery(input),
      // The sales order it makes needs order entry's permission as well.
      enterBackToBackOrder: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (!user.can("orders.edit")) return yield* new Forbidden({ permission: "orders.edit" });
          const made = yield* backToBack.enter(input);
          return user.can("costs.view")
            ? made
            : new BackToBackOrder({ ...made, purchaseOrder: blankOrder(made.purchaseOrder) });
        }),
      listGoodsReceipts: (input) => repo.listGoodsReceipts(input),
      getGoodsReceipt: ({ grnNo }) => repo.getGoodsReceipt(grnNo),
      cancelGoodsReceipt: (input) => repo.cancelGoodsReceipt(input),
      listPurchaseFollowUps: (input) => repo.listPurchaseFollowUps(input),
      clearPurchaseFollowUp: (input) => repo.clearPurchaseFollowUp(input),
      rollNeeds: (input) => rolls.needs(input),
      raiseRollPurchaseOrder: (input) => rolls.raise(input),
      listJobBoardProposals: (input) => board.proposals(input),
      listJobsWithoutBoard: (input) => board.withoutBoard(input),
      raiseJobBoardPurchaseOrders: (input) =>
        board.raise(input).pipe(withCosts(eachOf(blankOrder))),
      listKitPartProposals: () => kitParts.proposals(),
      raiseKitPartPurchaseOrders: (input) =>
        kitParts.raise(input).pipe(withCosts(eachOf(blankOrder))),
    };
  }),
).pipe(
  Layer.provide(BackToBackLive),
  Layer.provide(PurchasingServices),
  Layer.provide(QuoteEngines.layer),
);
