import {
  BackToBackOrder,
  CurrentUser,
  Forbidden,
  type IsoDate,
  PurchasingRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { CallOffRepo } from "../sales/CallOffRepo.ts";
import { OrderEntryLive, SalesOrderLive } from "../sales/handlers.ts";
import { askAboutPurchase } from "../shared/AskFirst.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf, withCosts } from "../stock/redact.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BackToBackOrders } from "./BackToBackOrders.ts";
import { BoardPurchasing } from "./BoardPurchasing.ts";
import { KitPartPurchasing } from "./KitPartPurchasing.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { ReceiptTags } from "./ReceiptTags.ts";
import { RollPurchasing } from "./RollPurchasing.ts";
import {
  blankBookLine,
  blankFollowUp,
  blankLine,
  blankPurchasablePart,
  blankSummary,
  blankSupplierPartPrice,
  orderFor,
  visibleOrder,
  visibleOrders,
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
  ReceiptTags.layer,
).pipe(
  Layer.provideMerge(PurchasingRepo.layer),
  Layer.provide(StockRepo.layer),
  Layer.provide(QuoteRepo.layer.pipe(Layer.provide(QuotingSetupRepo.layer))),
);

/** The order book's filters for old board orders nothing needs (`listStaleBoardOrderLines`). */
const staleBoardOrders = (input: {
  readonly orderedBefore: IsoDate;
  readonly customerFrom?: string;
  readonly customerTo?: string;
}) => ({
  staleBefore: input.orderedBefore,
  ...(input.customerFrom ? { customerFrom: input.customerFrom } : {}),
  ...(input.customerTo ? { customerTo: input.customerTo } : {}),
  sortBy: "ordered" as const,
});

/** Back-to-back orders enter a sales order too, through order entry. */
const BackToBackLive = BackToBackOrders.layer.pipe(
  Layer.provide(OrderEntryLive),
  Layer.provide(Layer.merge(SalesOrderLive, CallOffRepo.layer)),
);

export const PurchasingHandlers = PurchasingRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ask = askAboutPurchase(sql);
    const repo = yield* PurchasingRepo;
    const rolls = yield* RollPurchasing;
    const board = yield* BoardPurchasing;
    const partPrices = yield* SupplierPartPrices;
    const kitParts = yield* KitPartPurchasing;
    const backToBack = yield* BackToBackOrders;
    const receiptTags = yield* ReceiptTags;
    return {
      listPurchaseOrders: (input) =>
        repo.listPurchaseOrders(input).pipe(withCosts(eachOf(blankSummary))),
      listPurchaseOrdersSentToOldAddress: (input) => repo.sentToOldAddress(input),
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
      getPurchaseOrder: ({ poNo }) => repo.getPurchaseOrder(poNo).pipe(visibleOrder),
      createPurchaseOrder: (input) =>
        ask(null, repo.createPurchaseOrder(input), (po) => [po.poNo]).pipe(visibleOrder),
      updatePurchaseOrder: (input) => repo.updatePurchaseOrder(input).pipe(visibleOrder),
      // A charge is a cost: only staff who can see costs may enter one.
      setPurchaseOrderCharges: ({ poNo, charges, opened }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (!user.can("costs.view")) return yield* new Forbidden({ permission: "costs.view" });
          return orderFor(
            user,
            yield* ask(poNo, repo.setPurchaseOrderCharges(poNo, charges, opened), () => [poNo]),
          );
        }),
      addPurchaseOrderLine: ({ poNo, line }) =>
        ask(poNo, repo.addPurchaseOrderLine(poNo, line), () => [poNo]).pipe(withCosts(blankLine)),
      updatePurchaseOrderLine: (input) =>
        Effect.gen(function* () {
          const [line] = yield* sql<{ poNo: number }>`
            SELECT po_no AS "poNo" FROM purchase_order_lines WHERE id = ${input.id}
          `.pipe(Effect.orDie);
          return yield* ask(line?.poNo ?? null, repo.updatePurchaseOrderLine(input), () =>
            line === undefined ? [] : [line.poNo],
          );
        }).pipe(withCosts(blankLine)),
      completePurchaseOrderLine: ({ id, askForRest }) =>
        repo.completePurchaseOrderLine(id, askForRest).pipe(withCosts(blankLine)),
      cancelPurchaseOrderLine: ({ id }) =>
        repo.cancelPurchaseOrderLine(id).pipe(withCosts(blankLine)),
      cancelPurchaseOrder: ({ poNo, received }) =>
        Effect.gen(function* () {
          // Taking the goods out of stock again is for whoever may cancel their receipts.
          if (received === "cancel_receipts" && !(yield* CurrentUser).can("goods.receive")) {
            const order = yield* repo.getPurchaseOrder(poNo);
            if (order.receipts.some((r) => r.cancelledAt === null && !r.directToCustomer)) {
              return yield* new Forbidden({ permission: "goods.receive" });
            }
          }
          return yield* repo.cancelPurchaseOrder(poNo, received);
        }).pipe(visibleOrder),
      setPurchaseOrderSupplierNo: (input) => repo.setSupplierOrderNo(input).pipe(visibleOrder),
      recordPurchaseOrderSent: (input) => repo.recordSent(input).pipe(visibleOrder),
      listPurchaseOrdersToPrint: (input) => repo.listToPrint(input).pipe(visibleOrders),
      listBoardOrdersToPrint: (input) => repo.listBoardOrdersToPrint(input),
      markPurchaseOrdersPrinted: ({ poNos }) =>
        repo.markPrinted(poNos).pipe(Effect.map((marked) => ({ marked }))),
      unlockPurchaseOrder: ({ poNo }) => repo.unlock(poNo).pipe(visibleOrder),
      listStaleBoardOrderLines: (input) =>
        repo
          .listPurchaseOrderLines({ ...staleBoardOrders(input), limit: 500 })
          .pipe(withCosts(eachOf(blankBookLine))),
      pageStaleBoardOrderLines: (input) =>
        offsetPage(
          (filter: typeof input) =>
            repo.listPurchaseOrderLines({ ...filter, ...staleBoardOrders(filter) }),
          input,
        ).pipe(withCosts(eachRowOf(blankBookLine))),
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
      receiveGoods: (input) =>
        Effect.gen(function* () {
          // Without `goods.receive`, only what the supplier delivered to the customer: no stock.
          if (input.directToCustomer !== true && !(yield* CurrentUser).can("goods.receive")) {
            return yield* new Forbidden({ permission: "goods.receive" });
          }
          return yield* repo.receiveGoods(input);
        }),
      receiveSupplierDelivery: (input) => repo.receiveSupplierDelivery(input),
      // The sales order it makes needs order entry's permission as well.
      enterBackToBackOrder: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (!user.can("orders.edit")) return yield* new Forbidden({ permission: "orders.edit" });
          const made = yield* ask(null, backToBack.enter(input), (order) => [
            order.purchaseOrder.poNo,
          ]);
          return new BackToBackOrder({
            ...made,
            purchaseOrder: orderFor(user, made.purchaseOrder),
          });
        }),
      listGoodsReceipts: (input) => repo.listGoodsReceipts(input),
      pageGoodsReceipts: (input) => offsetPage(repo.listGoodsReceipts, input),
      getGoodsReceipt: ({ grnNo }) => repo.getGoodsReceipt(grnNo),
      goodsReceiptTags: ({ grnNo }) => receiptTags.tags(grnNo),
      cancelGoodsReceipt: (input) =>
        Effect.gen(function* () {
          // Without `goods.receive`, only what it may record: goods the customer has.
          if (!(yield* CurrentUser).can("goods.receive")) {
            const receipt = yield* repo.getGoodsReceipt(input.grnNo);
            if (!receipt.directToCustomer) {
              return yield* new Forbidden({ permission: "goods.receive" });
            }
          }
          return yield* repo.cancelGoodsReceipt(input);
        }),
      listPurchaseFollowUps: (input) =>
        repo.listPurchaseFollowUps(input).pipe(withCosts(eachOf(blankFollowUp))),
      pagePurchaseFollowUps: (input) =>
        offsetPage(repo.listPurchaseFollowUps, input).pipe(withCosts(eachRowOf(blankFollowUp))),
      clearPurchaseFollowUp: (input) =>
        repo.clearPurchaseFollowUp(input).pipe(withCosts(blankFollowUp)),
      acceptReceivedBoard: (input) => repo.acceptReceivedBoard(input),
      rollNeeds: (input) => rolls.needs(input),
      raiseRollPurchaseOrder: (input) => rolls.raise(input),
      listJobBoardProposals: (input) => board.proposals(input),
      listJobsWithoutBoard: (input) => board.withoutBoard(input),
      holdFreeBoardForJob: (input) => board.holdFree(input),
      raiseJobBoardPurchaseOrders: (input) =>
        ask(null, board.raise(input), (raised) => raised.map((po) => po.poNo)).pipe(visibleOrders),
      listKitPartProposals: () => kitParts.proposals(),
      raiseKitPartPurchaseOrders: (input) =>
        ask(null, kitParts.raise(input), (raised) => raised.map((po) => po.poNo)).pipe(
          visibleOrders,
        ),
    };
  }),
).pipe(
  Layer.provide(BackToBackLive),
  Layer.provide(PurchasingServices),
  Layer.provide(QuoteEngines.layer),
);
