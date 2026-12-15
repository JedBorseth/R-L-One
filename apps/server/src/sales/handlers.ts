import {
  BelowMinimumOrderValue,
  CurrentUser,
  Forbidden,
  SalesOrderRpcs,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { JobFactory } from "../production/JobFactory.ts";
import { KitJobs } from "../production/KitJobs.ts";
import { AcknowledgementRepo } from "./AcknowledgementRepo.ts";
import { OrderLineAmendments } from "./OrderLineAmendments.ts";
import {
  redactAcknowledgement,
  redactAmendmentPreview,
  redactCharge,
  redactLineCreated,
  redactOrder,
  redactOrderLine,
  redactOrderSummary,
} from "./redact.ts";
import { SalesOrderRepo } from "./SalesOrderRepo.ts";

/** Sales order services; require a `SqlClient` and the shared services. */
export const SalesOrderLive = SalesOrderRepo.layer.pipe(
  Layer.provideMerge(OrderLineAmendments.layer),
  Layer.provide(KitJobs.layer),
  Layer.provide(JobFactory.layer),
);

/**
 * A below-minimum refusal without its values for staff without `prices.view`: they learn
 * the line is too small without the minimum or the line's worth.
 */
const hideMinimum = <E>(user: StaffUser, error: E): E =>
  error instanceof BelowMinimumOrderValue && !user.can("prices.view")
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

export const SalesOrderHandlers = SalesOrderRpcs.toLayer(
  Effect.gen(function* () {
    const orders = yield* SalesOrderRepo;
    const amendments = yield* OrderLineAmendments;
    const acknowledgements = yield* AcknowledgementRepo;
    return {
      listSalesOrders: (input) => orders.list(input).pipe(visible(each(redactOrderSummary))),
      listOrderLines: (input) => orders.listLines(input).pipe(visible(each(redactOrderLine))),
      getSalesOrder: ({ orderNo }) => orders.get(orderNo).pipe(visible(redactOrder)),
      createOrderFromSpec: (input) => orders.createFromSpec(input).pipe(visible(redactLineCreated)),
      addOrderLine: (input) => orders.addLine(input).pipe(visible(redactLineCreated)),
      updateSalesOrder: (input) => orders.updateOrder(input).pipe(visible(redactOrder)),
      updateOrderLine: (input) => orders.updateLine(input).pipe(visible(redactOrderLine)),
      previewOrderLineAmendment: (input) =>
        amendments.preview(input).pipe(visible(redactAmendmentPreview)),
      /** Re-pricing or typing a price changes a selling price, so it also needs `prices.edit`. */
      amendOrderLine: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if ((input.priceOption ?? "keep") !== "keep" && !user.can("prices.edit")) {
            return yield* new Forbidden({ permission: "prices.edit" });
          }
          const orderNo = yield* amendments.amend(input);
          return yield* Effect.orDie(orders.get(orderNo));
        }).pipe(visible(redactOrder)),
      cancelOrderLine: ({ lineId }) => orders.cancelLine(lineId).pipe(visible(redactOrderLine)),
      rollBackOrderLinePrices: (input) =>
        orders.rollBackPrices(input).pipe(visible(each(redactOrderLine))),
      setOrderCharges: (input) => orders.setCharges(input).pipe(visible(each(redactCharge))),
      getOrderAcknowledgement: ({ orderNo }) =>
        acknowledgements.get(orderNo).pipe(visible(redactAcknowledgement)),
      markOrderAcknowledgementSent: ({ orderNo }) =>
        acknowledgements.markSent(orderNo).pipe(visible(redactAcknowledgement)),
    };
  }),
).pipe(Layer.provide(Layer.merge(SalesOrderLive, AcknowledgementRepo.layer)));
