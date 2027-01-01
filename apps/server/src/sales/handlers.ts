import {
  BelowMinimumOrderValue,
  CurrentUser,
  Forbidden,
  type NewOrderLineInput,
  OrderEntryRpcs,
  OrderLineItemChanged,
  OrderLineRefused,
  roundLinePrice,
  SalesOrderRpcs,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { JobFactory } from "../production/JobFactory.ts";
import { KitJobs } from "../production/KitJobs.ts";
import { BoardDecisions } from "../purchasing/BoardDecisions.ts";
import { BoardPurchasing } from "../purchasing/BoardPurchasing.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { BoughtInPurchasing } from "../queues/BoughtInPurchasing.ts";
import { QueueRepo } from "../queues/QueueRepo.ts";
import { askAboutOrder } from "../shared/AskFirst.ts";
import { forViewer } from "../shared/followFilters.ts";
import { offsetPage } from "../shared/Paging.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { AcknowledgementRepo } from "./AcknowledgementRepo.ts";
import { CallOffRepo } from "./CallOffRepo.ts";
import { OrderEntry } from "./OrderEntry.ts";
import { OrderLineAmendments } from "./OrderLineAmendments.ts";
import { OrderPriceCuts } from "./OrderPriceCuts.ts";
import { OrderPricing } from "./OrderPricing.ts";
import {
  redactAcknowledgement,
  redactAmendmentPreview,
  redactCharge,
  redactItemChangePreview,
  redactLineCreated,
  redactLinePreview,
  redactOrder,
  redactOrderItem,
  redactOrderLine,
  redactOrderSummary,
} from "./redact.ts";
import { SalesOrderRepo } from "./SalesOrderRepo.ts";

/** Sales order services; require a `SqlClient` and the shared services. */
export const SalesOrderLive = SalesOrderRepo.layer.pipe(
  Layer.provideMerge(OrderLineAmendments.layer),
  Layer.provideMerge(OrderPriceCuts.layer),
  Layer.provideMerge(OrderPricing.layer),
  Layer.provide(KitJobs.layer),
  Layer.provide(JobFactory.layer),
);

/**
 * A below-minimum refusal without its values for staff without `prices.view`: they learn
 * the line is too small without the minimum or the line's worth.
 */
const hideMinimum = <E>(user: StaffUser, error: E): E =>
  error instanceof OrderLineRefused &&
  error.reason === "BelowMinimumOrderValue" &&
  !user.can("prices.view")
    ? (new OrderLineRefused({
        line: error.line,
        reason: error.reason,
        message: "the line is below its minimum order value",
      }) as E)
    : error instanceof BelowMinimumOrderValue && !user.can("prices.view")
      ? (new BelowMinimumOrderValue({
          breakQuantity: error.breakQuantity,
          minOrderValue: 0,
          lineValue: 0,
          message: `the line is below the minimum order value of the ${error.breakQuantity} break`,
        }) as E)
      : error;

/** Runs `effect` and blanks what the caller may not see with `redact`. */
const visible =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const user = yield* CurrentUser;
      const result = yield* effect.pipe(Effect.mapError((e) => hideMinimum(user, e)));
      return redact(user, result);
    });

const each =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  (user: StaffUser, rows: ReadonlyArray<A>): ReadonlyArray<A> =>
    rows.map((row) => redact(user, row));

/** `each` over the rows of one page of a paged list. */
const eachRow =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  <P extends { readonly rows: ReadonlyArray<A> }>(user: StaffUser, page: P): P => ({
    ...page,
    rows: page.rows.map((row) => redact(user, row)),
  });

export const SalesOrderHandlers = SalesOrderRpcs.toLayer(
  Effect.gen(function* () {
    const orders = yield* SalesOrderRepo;
    const amendments = yield* OrderLineAmendments;
    const acknowledgements = yield* AcknowledgementRepo;
    const sql = yield* SqlClient.SqlClient;
    const ask = askAboutOrder(sql);
    /** The order a line is on; null when there is no such line, which the save then says. */
    const orderOf = (lineId: number) =>
      sql<{ orderNo: number }>`
        SELECT order_no AS "orderNo" FROM sales_order_lines WHERE id = ${lineId}
      `.pipe(
        Effect.orDie,
        Effect.map(([line]) => line?.orderNo ?? null),
      );
    /**
     * Whoever enters orders prices their lines, on amending as at entry (docs/departures.md,
     * "One rule for pricing an order line"); a line whose new item's price awaits approval takes
     * someone who could approve it.
     */
    const mayPrice = Effect.fn("SalesOrderHandlers.mayPrice")(function* (lineId: number) {
      const user = yield* CurrentUser;
      if (user.can("prices.edit")) return;
      if (yield* amendments.priceAwaitsApproval(lineId)) {
        return yield* new Forbidden({ permission: "prices.edit" });
      }
    });
    return {
      listSalesOrders: (input) => orders.list(input).pipe(visible(each(redactOrderSummary))),
      pageSalesOrders: (input) =>
        forViewer(input, orders.page).pipe(visible(eachRow(redactOrderSummary))),
      listOrderLines: (input) =>
        forViewer(input, orders.listLines).pipe(visible(each(redactOrderLine))),
      pageOrderLines: (input) =>
        forViewer(input, (mine) => offsetPage(orders.listLines, mine)).pipe(
          visible(eachRow(redactOrderLine)),
        ),
      getSalesOrder: ({ orderNo }) => orders.get(orderNo).pipe(visible(redactOrder)),
      // A typed price is to 3 decimals; converting a quote calls the repo at the exact price quoted.
      createOrderFromSpec: ({ price, ...input }) =>
        ask(
          input.orderNo ?? null,
          orders.createFromSpec(
            price === undefined ? input : { ...input, price: roundLinePrice(price) },
          ),
          (made) => [made.order.orderNo],
        ).pipe(visible(redactLineCreated)),
      addOrderLine: (input) =>
        ask(input.orderNo, orders.addLine(input), () => [input.orderNo]).pipe(
          visible(redactLineCreated),
        ),
      updateSalesOrder: (input) => orders.updateOrder(input).pipe(visible(redactOrder)),
      /** A price per pallet comes from Setup, not order entry: changing it needs `prices.edit`. */
      updateOrderLine: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (input.palletPrice !== undefined && !user.can("prices.edit")) {
            return yield* new Forbidden({ permission: "prices.edit" });
          }
          if (input.price !== undefined) yield* mayPrice(input.lineId);
          return yield* ask(yield* orderOf(input.lineId), orders.updateLine(input), (line) => [
            line.orderNo,
          ]);
        }).pipe(visible(redactOrderLine)),
      previewOrderLineAmendment: (input) =>
        amendments.preview(input).pipe(visible(redactAmendmentPreview)),
      amendOrderLine: (input) =>
        Effect.gen(function* () {
          if ((input.priceOption ?? "keep") !== "keep") yield* mayPrice(input.lineId);
          const orderNo = yield* ask(
            yield* orderOf(input.lineId),
            amendments.amend(input),
            (amended) => [amended],
          );
          return yield* Effect.orDie(orders.get(orderNo));
        }).pipe(visible(redactOrder)),
      recordCustomerTold: ({ changeId }) => amendments.customerTold(changeId),
      setLateOrderStep: (input) => amendments.setLateStep(input),
      cancelOrderLine: ({ lineId, boardPo, boughtInPo, madeStock, repriceOtherLines }) =>
        orders
          .cancelLine(lineId, boardPo, boughtInPo, madeStock, repriceOtherLines)
          .pipe(visible(redactOrderLine)),
      closeOrderLineShort: (input) =>
        amendments.closeShort(input).pipe(
          Effect.flatMap((orderNo) => Effect.orDie(orders.get(orderNo))),
          visible(redactOrder),
        ),
      cancelSalesOrder: (input) => orders.cancelOrder(input).pipe(visible(redactOrder)),
      changeOrderCustomer: (input) => orders.changeCustomer(input).pipe(visible(redactOrder)),
      listOrdersWithPo: (input) => orders.withPo(input),
      recordOrderPayment: (input) => orders.recordPayment(input).pipe(visible(redactOrder)),
      removeOrderPayment: ({ paymentId, reason }) =>
        orders.removePayment(paymentId, reason).pipe(visible(redactOrder)),
      setOrderPriceHold: ({ orderNo, reason }) =>
        orders.setPriceHold(orderNo, reason).pipe(visible(redactOrder)),
      /** Using the new item's price takes `prices.edit`; without it the price is asked for. */
      changeOrderLineItem: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* orders.changeItem(input, user.can("prices.edit"));
        }).pipe(
          visible(
            (user, changed) =>
              new OrderLineItemChanged({ ...changed, line: redactOrderLine(user, changed.line) }),
          ),
        ),
      previewOrderLineItemChange: (input) =>
        orders.previewItemChange(input).pipe(visible(redactItemChangePreview)),
      listOutdatedOrderLines: (input) => orders.listOutdated(input),
      decideOrderLinePriceChange: (input) =>
        orders.decidePriceChange(input).pipe(visible(redactOrderLine)),
      rollBackOrderLinePrices: (input) =>
        orders.rollBackPrices(input).pipe(visible(each(redactOrderLine))),
      setOrderCharges: (input) =>
        ask(input.orderNo, orders.setCharges(input), () => [input.orderNo]).pipe(
          visible(each(redactCharge)),
        ),
      getOrderAcknowledgement: ({ orderNo }) =>
        acknowledgements.get(orderNo).pipe(visible(redactAcknowledgement)),
      markOrderAcknowledgementSent: ({ orderNo }) =>
        acknowledgements.markSent(orderNo).pipe(visible(redactAcknowledgement)),
      listOrderAcknowledgements: (input) =>
        acknowledgements.list(input).pipe(visible(each(redactAcknowledgement))),
      markOrderAcknowledgementsSent: ({ orderNos }) =>
        acknowledgements.markAllSent(orderNos).pipe(visible(each(redactAcknowledgement))),
    };
  }),
).pipe(Layer.provide(Layer.merge(SalesOrderLive, AcknowledgementRepo.layer)));

/**
 * Order entry, with what it buys for the order (a job's board, a bought-in line's PO) and the
 * jobs it sends for a board decision; requires
 * what `SalesOrderLive` and `CallOffRepo` do.
 */
export const OrderEntryLive = OrderEntry.layer.pipe(
  Layer.provide(
    Layer.mergeAll(BoardDecisions.layer, BoughtInPurchasing.layer).pipe(
      Layer.provideMerge(BoardPurchasing.layer),
      Layer.provideMerge(QueueRepo.layer),
      Layer.provideMerge(PurchasingRepo.layer),
      Layer.provide(StockRepo.layer),
    ),
  ),
);

/**
 * Rolling a price increase back, or setting a price per pallet, while entering a line needs
 * `prices.edit`, as later does; buying board or a bought-in line with the order needs `purchasing.edit`.
 */
const mayEnter = Effect.fn("OrderEntry.mayEnter")(function* (
  lines: ReadonlyArray<NewOrderLineInput>,
) {
  const user = yield* CurrentUser;
  if (
    lines.some((l) => l.rollBackReason !== undefined || l.palletPrice !== undefined) &&
    !user.can("prices.edit")
  ) {
    return yield* new Forbidden({ permission: "prices.edit" });
  }
  if (lines.some((l) => l.orderBoard || l.buy !== undefined) && !user.can("purchasing.edit")) {
    return yield* new Forbidden({ permission: "purchasing.edit" });
  }
});

/** Entering a whole order; requires what `SalesOrderLive` does. */
export const OrderEntryHandlers = OrderEntryRpcs.toLayer(
  Effect.gen(function* () {
    const entry = yield* OrderEntry;
    const ask = askAboutOrder(yield* SqlClient.SqlClient);
    return {
      listOrderItems: (input) => entry.items(input).pipe(visible(each(redactOrderItem))),
      previewOrderLine: (input) => entry.preview(input).pipe(visible(redactLinePreview)),
      enterSalesOrder: (input) =>
        mayEnter(input.lines).pipe(
          Effect.andThen(ask(null, entry.enter(input), (order) => [order.orderNo])),
          visible(redactOrder),
        ),
      addSalesOrderLines: (input) =>
        mayEnter(input.lines).pipe(
          Effect.andThen(ask(input.orderNo, entry.addLines(input), () => [input.orderNo])),
          visible(redactOrder),
        ),
    };
  }),
).pipe(
  Layer.provide(OrderEntryLive),
  Layer.provide(Layer.merge(SalesOrderLive, CallOffRepo.layer)),
);
