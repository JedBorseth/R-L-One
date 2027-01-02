import {
  type BoughtInLineToOrder,
  CurrentUser,
  canSeeQueue,
  QUEUE_PERMISSIONS,
  QueueRpcs,
  TO_ORDER_TAB_PERMISSIONS,
  type ToOrderTab,
  toOrderTabs,
  type WorkQueues,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PortalRequestRepo } from "../portal-requests/PortalRequestRepo.ts";
import { BoardPurchasing } from "../purchasing/BoardPurchasing.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { visibleOrders } from "../purchasing/redact.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { EmptyPalletRepo } from "../stock/EmptyPalletRepo.ts";
import { EmptyPalletLive } from "../stock/emptyPalletHandlers.ts";
import { RollStockRepo } from "../stock/RollStockRepo.ts";
import { eachOf, withCosts } from "../stock/redact.ts";
import { RollStockLive } from "../stock/rollStockHandlers.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BoughtInPurchasing } from "./BoughtInPurchasing.ts";
import { QueueRepo } from "./QueueRepo.ts";
import { StockOnOrderRepo } from "./StockOnOrderRepo.ts";
import { ToOrderRepo } from "./ToOrderRepo.ts";

/** Supplier prices are costs: blank without `costs.view`. */
const blankBoughtIn = (line: BoughtInLineToOrder): BoughtInLineToOrder => ({
  ...line,
  suppliers: line.suppliers.map((s) => ({ ...s, price: null })),
  quotedCostEach: null,
});

export const QueueHandlers = QueueRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* QueueRepo;
    const quotes = yield* QuoteRepo;
    const boughtIn = yield* BoughtInPurchasing;
    const requests = yield* PortalRequestRepo;
    const onOrder = yield* StockOnOrderRepo;
    const rolls = yield* RollStockRepo;
    const toOrder = yield* ToOrderRepo;
    const pallets = yield* EmptyPalletRepo;
    const board = yield* BoardPurchasing;
    return {
      workQueues: ({ asOf }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const mine = <E, R>(queue: keyof WorkQueues, count: Effect.Effect<number, E, R>) =>
            canSeeQueue(queue, (p) => user.can(p)) ? count : Effect.succeed(null);
          const others = Effect.all({
            // The quote list's own "needs my approval" rules, so the count matches its tab.
            quotesToApprove: mine(
              "quotesToApprove",
              quotes.list({ awaitingMyApproval: true }).pipe(Effect.map((found) => found.length)),
            ),
            customerRequests: mine("customerRequests", requests.countNew()),
            rollStockToOrder: mine("rollStockToOrder", rolls.countToOrder()),
            jobsNeedingBoard: mine("jobsNeedingBoard", board.countToOrder()),
          });
          // Two at a time, no more: each takes its own connection, and the calls a screen makes
          // together share a pool of 10.
          const [counts, rest] = yield* Effect.all([repo.counts(asOf, user.email), others], {
            concurrency: 2,
          });
          const all: WorkQueues = { ...rest, ...counts };
          const visible = { ...all };
          for (const key of Object.keys(QUEUE_PERMISSIONS) as Array<keyof WorkQueues>) {
            if (!canSeeQueue(key, (p) => user.can(p))) visible[key] = null;
          }
          return visible;
        }),
      toOrderCounts: () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const mine = (tab: ToOrderTab) => user.can(TO_ORDER_TAB_PERMISSIONS[tab]);
          const ifMine = <E, R>(tab: ToOrderTab, count: Effect.Effect<number, E, R>) =>
            mine(tab) ? count : Effect.succeed(null);
          // Two at a time, as `workQueues`: each takes its own connection.
          const [counts, boardCount, rollCount, palletCount] = yield* Effect.all(
            [
              toOrder.counts(),
              ifMine("board", board.countToOrder()),
              ifMine("rolls", rolls.countToOrder()),
              ifMine("emptyPallets", pallets.countToOrder()),
            ],
            { concurrency: 2 },
          );
          const visible: Record<ToOrderTab, number | null> = {
            ...counts,
            board: boardCount,
            rolls: rollCount,
            emptyPallets: palletCount,
          };
          for (const tab of toOrderTabs) if (!mine(tab)) visible[tab] = null;
          return visible;
        }),
      listPurchaseOrdersNotSent: () => toOrder.notSent(),
      jobBoardStatus: (input) => repo.boardStatus(input),
      listJobsWithoutRoute: () => repo.jobsWithoutRoute(),
      stockOnOrder: ({ asOf }) => onOrder.list(asOf),
      listBoughtInLinesToOrder: () => repo.boughtInToOrder().pipe(withCosts(eachOf(blankBoughtIn))),
      raiseBoughtInPurchaseOrders: ({ lines }) => boughtIn.raise(lines).pipe(visibleOrders),
    };
  }),
).pipe(
  Layer.provide(
    BoughtInPurchasing.layer.pipe(
      Layer.provideMerge(QueueRepo.layer),
      Layer.provide(PurchasingRepo.layer),
    ),
  ),
  Layer.provide(QuoteRepo.layer.pipe(Layer.provide(QuotingSetupRepo.layer))),
  Layer.provide(QuoteEngines.layer),
  Layer.provide(PortalRequestRepo.layer),
  Layer.provide(StockOnOrderRepo.layer),
  Layer.provide(ToOrderRepo.layer),
  Layer.provide(
    BoardPurchasing.layer.pipe(Layer.provide(PurchasingRepo.layer), Layer.provide(StockRepo.layer)),
  ),
  Layer.provide(EmptyPalletLive),
  Layer.provide(RollStockLive),
);
