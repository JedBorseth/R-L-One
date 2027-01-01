import {
  type AmendOrderLineInput,
  type AmendPriceOption,
  type BelowMinimumOrderValue,
  type BoardOnOrder,
  businessDate,
  type CancelLineBoardPo,
  type CancelLineMadeStock,
  type CloseOrderLineShortInput,
  type CurrentUser,
  dateText,
  type Forbidden,
  InvalidState,
  type IsoDate,
  NotFound,
  type OrderDateReason,
  OrderLineAmendmentPreview,
  type OrderLineTrip,
  OtherLinePrice,
  type PreviewOrderLineAmendmentInput,
  type PurchaseLineChange,
  roundLinePrice,
  tripLabel,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { JobFactory, type JobProgress } from "../production/JobFactory.ts";
import {
  dueMove,
  noteJobChange,
  plannedAfterDue,
  quantityMove,
  REPRINT,
} from "../production/jobChanges.ts";
import { type KitChangeRecord, KitJobs } from "../production/KitJobs.ts";
import { MADE_STOCK_WHERE } from "../production/madeStock.ts";
import { followSalesLineQuantity } from "../purchasing/backToBackQuantity.ts";
import { actorId } from "../shared/Actor.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { CALL_OFF_DESPATCHED } from "./CallOffRepo.ts";
import { closeLineJob } from "./closeLineJob.ts";
import type { SaleCurrency } from "./currency.ts";
import {
  type LateStep,
  moveNote,
  promisedAfter,
  recordCustomerTold,
  recordMove,
  setLateStep,
} from "./dateMoves.ts";
import { changeLinkedLines, linkedPurchaseLines, previewLines } from "./linkedPurchases.ts";
import { OrderPriceCuts, type PriceCut } from "./OrderPriceCuts.ts";
import { OrderPricing, type PriceOnFile, type PriceQuery, samePrice } from "./OrderPricing.ts";

const LineRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  customerCode: Schema.String,
  status: Schema.String,
  partId: Schema.Int,
  specVersionId: Schema.NullOr(Schema.Int),
  lineNo: Schema.Int,
  quantity: Schema.Number,
  /** What the order's other lines take of the same item: they share its break. */
  elsewhereQty: Schema.Number,
  despatchedQty: Schema.Number,
  price: Schema.Number,
  priceSource: Schema.NullOr(Schema.String),
  priceUnitCode: Schema.String,
  /** The price unit's per value: 1 each, 1000 per thousand, 0 a lot. */
  unitPer: Schema.Number,
  costPrice: Schema.Number,
  dueOn: Schema.String,
  /** Breaks and bands are read as they stood on the order date, as when the line was priced. */
  orderDate: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  /** The order's currency and rate: a reprice is in it, at the rate the order was entered at. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Put back to its price before an increase (`rollBackOrderLinePrices`). */
  rolledBack: Schema.Boolean,
  /** The trip the line is planned on (`trip_order_lines`), with its day and status. */
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(Schema.String),
  tripStatus: Schema.NullOr(Schema.String),
});
type LineRow = typeof LineRow.Type;
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.Number) })),
);

/** How an amendment is applied. */
interface Options {
  readonly quantity?: number | undefined;
  readonly dueOn?: IsoDate | undefined;
  readonly adjustJobQuantity?: boolean | undefined;
  readonly moveJobDue?: boolean | undefined;
  /** With a new due date, take the line off the planned trip it is on; left out, it stays. */
  readonly removeFromTrip?: boolean | undefined;
  readonly priceOption?: AmendPriceOption | undefined;
  readonly price?: number | undefined;
  /** Re-price the order's other lines for the item; left out, only with `reprice`. */
  readonly repriceOtherLines?: boolean | undefined;
  readonly acceptBelowMinimum?: boolean | undefined;
  readonly note?: string | undefined;
  /** With a new due date: why it moved, and whether the customer was told (`dateMoves.ts`). */
  readonly dueReason?: OrderDateReason | undefined;
  readonly customerTold?: boolean | undefined;
  /**
   * The plain line edit (`updateOrderLine`): the job follows only when it can, instead of
   * refusing the change.
   */
  readonly lenient?: boolean | undefined;
  /**
   * PO lines bought for the line to change with it; left out, a back-to-back line follows the
   * quantity where it can (`followSalesLineQuantity`).
   */
  readonly purchaseLines?: ReadonlyArray<PurchaseLineChange> | undefined;
  /** Down to what has shipped: close the job too, as cancelling a line does (`closeLineJob`). */
  readonly closeJob?: boolean | undefined;
  readonly boardPo?: CancelLineBoardPo | undefined;
  readonly madeStock?: CancelLineMadeStock | undefined;
}

/** What re-pricing the line gives, or why nothing prices it. */
interface Reprice {
  readonly pricing: PriceOnFile | null;
  readonly note: string;
}

/**
 * How many of an item an order takes, before and after a change: what re-prices its lines for the
 * item (docs/departures.md, "A price break is set by the item's whole quantity on the order").
 */
export interface ItemOnOrder {
  readonly orderNo: number;
  readonly partId: number;
  readonly from: number;
  readonly to: number;
  /** The lines the change is made to or adds, which are priced by themselves. */
  readonly except?: ReadonlyArray<number>;
}

/** An open line `ItemOnOrder` re-prices, with the price it would take. */
interface OtherLine {
  readonly line: LineRow;
  readonly pricing: PriceOnFile;
}

/** Where a price on file came from, in words, for how many of the item the order takes. */
export const repriceNote = ({ row, source }: PriceOnFile, orderQuantity: number) => {
  const from = row.fromQuantity.toLocaleString("en-CA");
  if (source === "break") {
    return row.fromQuantity > orderQuantity
      ? `Below the first break of ${from}: check the price.`
      : `The item's quoted break for ${from}.`;
  }
  if (row.startedByOrder) return "What its first order paid: the item has no quantity break.";
  const list = row.addressName ? `${row.addressName}'s price list` : "The customer's price list";
  return row.fromQuantity > orderQuantity
    ? `${list} starts at ${from}: check the price.`
    : `${list}.`;
};

const sameDay = (a: string, b: string) => a === b;

/**
 * The trip the line is planned on while it still has something to ship, as the trip itself
 * counts its lines (docs/transport.md, "Planned order lines").
 */
const plannedTripOf = (line: LineRow): OrderLineTrip | null => {
  const { tripNo, tripDate, tripStatus } = line;
  if (tripNo === null || tripDate === null || line.quantity <= line.despatchedQty) return null;
  if (tripStatus !== "planned" && tripStatus !== "dispatched") return null;
  return { tripNo, tripDate: tripDate as IsoDate, status: tripStatus };
};

/**
 * Amending an order line's quantity, due date or price (go-live questionnaire S2): staff
 * choose whether the job's quantity and due date follow and whether the price is kept,
 * re-priced at the new quantity or typed in; the cost price always follows the quantity.
 * Each amendment is recorded with the values before and after. A kit line's component jobs and
 * the stock held for it go with its job (`KitJobs.follow`). The customer's price list is never
 * changed (questionnaire Q3).
 */
export class OrderLineAmendments extends Context.Service<
  OrderLineAmendments,
  {
    readonly preview: (
      input: PreviewOrderLineAmendmentInput,
    ) => Effect.Effect<OrderLineAmendmentPreview, NotFound | InvalidState>;
    /**
     * A new item's price for the line awaits approval (`OrderLinePriceChange`), so only someone
     * with `prices.edit` may change its price meanwhile. A price cut that waits is not one: another
     * price takes its place.
     */
    readonly priceAwaitsApproval: (lineId: number) => Effect.Effect<boolean>;
    /** Amends the line in its own transaction; returns the line's order number. */
    readonly amend: (
      input: AmendOrderLineInput,
    ) => Effect.Effect<
      number,
      | Forbidden
      | NotFound
      | InvalidState
      | ValidationFailed
      | BelowMinimumOrderValue
      | BoardOnOrder,
      CurrentUser
    >;
    /**
     * Closes a part shipped line with the rest never to ship, and its job with it
     * (`closeLineJob`), in its own transaction; returns the line's order number.
     */
    readonly closeShort: (
      input: CloseOrderLineShortInput,
    ) => Effect.Effect<
      number,
      Forbidden | NotFound | InvalidState | ValidationFailed | BoardOnOrder,
      CurrentUser
    >;
    /** The customer has been told of the date a move left (`order_date_changes`). */
    readonly customerTold: (changeId: number) => Effect.Effect<void, NotFound, CurrentUser>;
    /**
     * The order's other open lines whose price on file differs at how many of the item the order
     * takes after a change (`OtherLinePrice`), with that price.
     */
    readonly otherLines: (change: ItemOnOrder) => Effect.Effect<ReadonlyArray<OtherLinePrice>>;
    /**
     * Re-prices them, inside the caller's transaction and after the change, each recorded as an
     * amendment. One left below its minimum order value is taken as accepted: staff were shown
     * the price. Lock the order's lines first (`lockOrderLines`).
     */
    readonly repriceOthers: (change: ItemOnOrder) => Effect.Effect<void, never, CurrentUser>;
    /** Locks every line of the order, in the order everything that takes several locks them. */
    readonly lockOrderLines: (orderNo: number) => Effect.Effect<void>;
    /** What happens next about a line due later than promised, and whose job it is. */
    readonly setLateStep: (step: LateStep) => Effect.Effect<void, NotFound, CurrentUser>;
    /** Amends the line inside the caller's transaction. */
    readonly apply: (
      lineId: number,
      options: Options,
    ) => Effect.Effect<
      void,
      | Forbidden
      | NotFound
      | InvalidState
      | ValidationFailed
      | BelowMinimumOrderValue
      | BoardOnOrder,
      CurrentUser
    >;
  }
>()("rl-one/sales/OrderLineAmendments") {
  static readonly layer = Layer.effect(
    OrderLineAmendments,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const jobs = yield* JobFactory;
      const prices = yield* OrderPricing;
      const cuts = yield* OrderPriceCuts;
      const kits = yield* KitJobs;
      const ledger = yield* StockLedger;

      const readLines = (where: Statement.Fragment, lock: boolean) =>
        sql`
          SELECT l.id, l.order_no AS "orderNo", so.customer_code AS "customerCode", l.status,
                 l.part_id AS "partId", p.spec_version_id AS "specVersionId",
                 l.line_no AS "lineNo",
                 (SELECT coalesce(sum(o.quantity), 0)::float8 FROM sales_order_lines o
                  WHERE o.order_no = l.order_no AND o.part_id = l.part_id AND o.id <> l.id
                    AND o.status <> 'cancelled') AS "elsewhereQty",
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty",
                 l.price::float8 AS price, l.price_source AS "priceSource",
                 l.price_unit_code AS "priceUnitCode",
                 coalesce((SELECT (u.attributes->>'perValue')::float8 FROM reference_codes u
                           WHERE u.kind = 'unit' AND u.code = l.price_unit_code), 1) AS "unitPer",
                 l.cost_price::float8 AS "costPrice", l.due_on::text AS "dueOn",
                 so.order_date::text AS "orderDate", ${sql.literal(LINE_SHIP_TO("l"))} AS "deliveryAddressId",
                 so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
                 l.rolled_back_at IS NOT NULL AS "rolledBack",
                 tr.trip_no AS "tripNo", tr.trip_date::text AS "tripDate",
                 tr.status AS "tripStatus"
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN trip_order_lines tol ON tol.sales_order_line_id = l.id
          LEFT JOIN trips tr ON tr.trip_no = tol.trip_no
          WHERE ${where}
          ORDER BY l.id
          ${lock ? sql`FOR UPDATE OF l` : sql``}
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);

      const readLine = (lineId: number, lock: boolean) =>
        readLines(sql`l.id = ${lineId}`, lock).pipe(
          Effect.flatMap((rows) =>
            rows[0]
              ? Effect.succeed(rows[0])
              : Effect.fail(new NotFound({ entity: "SalesOrderLine", key: String(lineId) })),
          ),
        );

      const requireOpen = (line: LineRow) =>
        line.status === "open"
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "SalesOrderLine",
                key: String(line.id),
                message: `line is ${line.status}`,
              }),
            );

      const currencyOf = (line: LineRow): SaleCurrency => ({
        code: line.currencyCode,
        rate: line.exchangeRate,
      });

      const priceQuery = (
        line: LineRow,
        quantity: number,
        orderQuantity = quantity + line.elsewhereQty,
      ): PriceQuery => ({
        specVersionId: line.specVersionId,
        customerCode: line.customerCode,
        partId: line.partId,
        quantity,
        orderQuantity,
        // Priced again, it is at today's prices: what is left ships from today on (docs/departures.md,
        // "Price increases apply by ship date").
        asOf: [line.orderDate, businessDate()].sort()[1]!,
        deliveryAddressId: line.deliveryAddressId,
        priceUnitCode: line.priceUnitCode,
        currency: currencyOf(line),
      });

      const firstValue = (rows: ReadonlyArray<{ value: number | null }>) =>
        Option.fromNullishOr(rows[0]?.value);

      /**
       * Cost per each at a quantity (`OrderPricing.cost`). None when the spec has no costed
       * break: the line keeps its cost price rather than dropping to nothing.
       */
      const costAt = (specVersionId: number | null, quantity: number) =>
        specVersionId === null
          ? Effect.succeed(Option.none<number>())
          : prices.cost(specVersionId, quantity).pipe(Effect.map(Option.fromNullishOr));

      /**
       * The price at a new quantity, as order entry prices it (`OrderPricing.price`), with the
       * order's other lines for the item: at today's prices and for the line's ship-to, per its
       * price unit.
       */
      const repriceAt = Effect.fn("OrderLineAmendments.repriceAt")(function* (
        line: LineRow,
        quantity: number,
      ) {
        if (line.unitPer === 0) {
          return {
            pricing: null,
            note: "A lot price is a fixed sum, so the quantity does not change it.",
          } satisfies Reprice;
        }
        const pricing = yield* prices.price(priceQuery(line, quantity));
        return {
          pricing,
          note: pricing
            ? repriceNote(pricing, quantity + line.elsewhereQty)
            : "The item has no price on file.",
        } satisfies Reprice;
      });

      const findOthers = Effect.fn("OrderLineAmendments.findOthers")(function* ({
        orderNo,
        partId,
        from,
        to,
        except = [],
      }: ItemOnOrder) {
        if (from === to) return [];
        const lines = yield* readLines(
          sql`l.order_no = ${orderNo} AND l.part_id = ${partId}
              ${except.length === 0 ? sql`` : sql`AND NOT ${sql.in("l.id", except)}`}
              AND l.status = 'open' AND l.price_source IN ('break', 'band')
              AND l.rolled_back_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM order_line_price_changes c
                              WHERE c.sales_order_line_id = l.id AND c.status = 'pending')`,
          false,
        );
        const found: Array<OtherLine> = [];
        for (const line of lines) {
          // A lot price is a fixed sum, as when the line itself is amended.
          if (line.unitPer === 0) continue;
          const pricing = yield* prices.price(priceQuery(line, line.quantity, to));
          if (pricing === null || samePrice(pricing.price, line.price)) continue;
          // Only what the change moves: a line a price increase or an earlier "keep" left at
          // another price stays there until somebody re-prices it.
          const before = yield* prices.price(priceQuery(line, line.quantity, from));
          if (before !== null && samePrice(before.price, pricing.price)) continue;
          found.push({ line, pricing });
        }
        return found;
      });

      const otherLines = (change: ItemOnOrder) =>
        findOthers(change).pipe(
          Effect.map((found) =>
            found.map(
              ({ line, pricing }) =>
                new OtherLinePrice({
                  lineId: line.id,
                  lineNo: line.lineNo,
                  quantity: line.quantity,
                  priceUnitCode: line.priceUnitCode,
                  price: line.price,
                  newPrice: pricing.price,
                }),
            ),
          ),
        );

      const lockOrderLines = (orderNo: number) =>
        sql`
          SELECT id FROM sales_order_lines WHERE order_no = ${orderNo} ORDER BY id FOR UPDATE
        `.pipe(Effect.orDie, Effect.asVoid);

      const repriceOthers = Effect.fn("OrderLineAmendments.repriceOthers")(function* (
        change: ItemOnOrder,
      ) {
        for (const { line, pricing } of yield* findOthers(change)) {
          const below =
            line.specVersionId === null
              ? null
              : yield* prices
                  .checkMinimum({
                    specVersionId: line.specVersionId,
                    quantity: line.quantity,
                    orderQuantity: change.to,
                    price: pricing.price,
                    priceUnitCode: line.priceUnitCode,
                    currency: currencyOf(line),
                    accept: true,
                  })
                  .pipe(Effect.catchTag("BelowMinimumOrderValue", Effect.die));
          yield* sql`
            UPDATE sales_order_lines SET ${sql.update({
              price: pricing.price,
              price_source: pricing.source,
              price_increase_id: pricing.increaseId,
              pre_increase_price: pricing.beforePrice,
              below_min_order_value: below?.minOrderValue ?? null,
              below_min_accepted_by: below?.acceptedBy ?? null,
            })}
            WHERE id = ${line.id}
          `.pipe(Effect.orDie);
          yield* sql`
            INSERT INTO sales_order_line_amendments ${sql.insert({
              sales_order_line_id: line.id,
              amended_by: yield* actorId,
              old_quantity: line.quantity,
              new_quantity: line.quantity,
              old_due_on: line.dueOn,
              new_due_on: line.dueOn,
              old_price: line.price,
              new_price: pricing.price,
              price_option: "reprice",
              old_cost_price: line.costPrice,
              new_cost_price: line.costPrice,
              note: `The order now takes ${change.to.toLocaleString("en-CA")} of the item`,
            })}
          `.pipe(Effect.orDie);
        }
      });

      const preview = Effect.fn("OrderLineAmendments.preview")(function* (
        input: PreviewOrderLineAmendmentInput,
      ) {
        const line = yield* readLine(input.lineId, false);
        yield* requireOpen(line);
        const quantity = input.quantity ?? line.quantity;
        const reprice = yield* repriceAt(line, quantity);
        const cost =
          quantity === line.quantity
            ? Option.some(line.costPrice)
            : yield* costAt(line.specVersionId, quantity);
        const job = yield* jobs.progressOfLine(line.id);
        const dueOn = input.dueOn ?? (line.dueOn as IsoDate);
        const kit =
          job === undefined
            ? undefined
            : yield* kits.plan({
                kitWoNo: job.woNo,
                quantity:
                  job.quantityCanChange && quantity !== line.quantity ? quantity : undefined,
                dueOn: job.dueCanMove && dueOn !== line.dueOn ? dueOn : undefined,
              });
        const purchases = yield* linkedPurchaseLines(sql, {
          lineId: line.id,
          woNo: job?.woNo ?? null,
          lock: false,
        });
        const made =
          job === undefined || job.status === "cancelled"
            ? 0
            : Option.getOrElse(
                firstValue(
                  yield* sql`
                    SELECT sum(pl.quantity)::float8 AS value FROM pallets pl
                    WHERE ${sql.literal(MADE_STOCK_WHERE("pl"))} AND pl.works_order_no = ${job.woNo}
                  `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie),
                ),
                () => 0,
              );
        // What `voidSheetFor` does when the job follows.
        const voidsSheet =
          job !== undefined &&
          ((job.quantityCanChange && quantity !== line.quantity && quantity !== job.quantity) ||
            (job.status === "open" && !sameDay(line.dueOn, dueOn) && !sameDay(job.dueOn, dueOn))) &&
          (yield* sql`
            SELECT 1 FROM works_orders
            WHERE wo_no = ${job.woNo} AND job_sheet_printed_at IS NOT NULL
          `.pipe(Effect.orDie)).length > 0;
        const lateSteps =
          job?.dueCanMove && !sameDay(line.dueOn, dueOn)
            ? yield* plannedAfterDue(sql, job.woNo, dueOn)
            : null;
        return new OrderLineAmendmentPreview({
          lineId: line.id,
          quantity,
          dueOn,
          price: line.price,
          priceUnitCode: line.priceUnitCode,
          repricedPrice: reprice.pricing?.price ?? null,
          repriceSource:
            reprice.pricing === null
              ? null
              : reprice.pricing.source === "break"
                ? "spec_break"
                : "customer_price",
          repriceNote: reprice.note,
          minimum:
            line.specVersionId === null
              ? null
              : yield* prices.minimum(
                  line.specVersionId,
                  quantity + line.elsewhereQty,
                  currencyOf(line),
                ),
          orderQuantity: quantity + line.elsewhereQty,
          otherLines: yield* otherLines({
            orderNo: line.orderNo,
            partId: line.partId,
            from: line.quantity + line.elsewhereQty,
            to: input.cancel ? line.elsewhereQty : quantity + line.elsewhereQty,
            except: [line.id],
          }),
          priceUnitPer: line.unitPer,
          costPrice: line.costPrice,
          newCostPrice: Option.getOrElse(cost, () => line.costPrice),
          worksOrderNo: job?.woNo ?? null,
          jobStatus: job?.status ?? null,
          jobQuantity: job?.quantity ?? null,
          jobDueOn: job?.dueOn ?? null,
          jobQuantityCanFollow: (job?.quantityCanChange ?? false) && !kit?.blocked,
          jobDueCanFollow: job?.dueCanMove ?? false,
          jobNotes: [
            ...(job?.notes ?? []),
            ...(voidsSheet
              ? ["Its job sheet is printed. Changing the job makes that copy void: reprint it."]
              : []),
            ...(kit?.blocked ? [kit.blocked] : []),
            ...(kit?.notes ?? []),
          ],
          jobPlannedLate:
            lateSteps === null
              ? null
              : `${lateSteps}. Production is told when you save; the steps keep their days until the job is planned again.`,
          jobStarted:
            job !== undefined &&
            job.status !== "cancelled" &&
            job.bookings + job.receipts + job.issues > 0,
          jobMadeQty: made,
          kitChanges: kit?.changes ?? [],
          purchaseLines: previewLines(purchases, {
            from: line.quantity,
            to: quantity,
            job:
              job === undefined
                ? null
                : {
                    quantity: job.quantity,
                    canFollow: job.quantityCanChange && !kit?.blocked,
                  },
          }),
          plannedTrip: plannedTripOf(line),
        });
      });

      /** Touches the order, and completes it once none of its lines is open. */
      const closeFinishedOrder = (orderNo: number) =>
        sql`
          UPDATE sales_orders so
          SET updated_at = now(),
              status = CASE WHEN so.status = 'open'
                              AND NOT EXISTS (SELECT 1 FROM sales_order_lines l
                                              WHERE l.order_no = so.order_no AND l.status = 'open')
                            THEN 'complete' ELSE so.status END
          WHERE so.order_no = ${orderNo}
        `.pipe(Effect.orDie, Effect.asVoid);

      const apply = Effect.fn("OrderLineAmendments.apply")(function* (
        lineId: number,
        options: Options,
      ) {
        const priceOption = options.priceOption ?? "keep";
        const repriceOther = options.repriceOtherLines ?? priceOption === "reprice";
        if (repriceOther) {
          yield* lockOrderLines((yield* readLine(lineId, false)).orderNo);
        }
        const line = yield* readLine(lineId, true);
        yield* requireOpen(line);
        const quantity = options.quantity ?? line.quantity;
        const dueOn = options.dueOn ?? (line.dueOn as IsoDate);
        if (quantity < line.despatchedQty) {
          return yield* new ValidationFailed({
            message: `quantity cannot go below the ${line.despatchedQty} shipped`,
          });
        }
        if (quantity < line.quantity) {
          // A call-off schedule calls off the line's quantity; it cannot drop below it.
          const [scheduled] = yield* sql`
            SELECT sum(quantity)::float8 AS value FROM sales_order_call_offs
            WHERE sales_order_line_id = ${line.id}
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          if (scheduled?.value != null && quantity < scheduled.value) {
            return yield* new ValidationFailed({
              message: `quantity cannot go below the ${scheduled.value} in its call-off schedule`,
            });
          }
        }

        let price = line.price;
        // Where the new price came from (pricing columns of `20261220100000_effective_prices`).
        let priceColumns: Record<string, unknown> = {};
        let cut: { readonly made: PriceCut; readonly reason: string } | null = null;
        // A new price settles one still waiting for approval.
        if (priceOption !== "keep") yield* cuts.withdraw(line.id);
        if (priceOption === "set") {
          if (options.price === undefined) {
            return yield* new ValidationFailed({ message: "enter the new price" });
          }
          price = roundLinePrice(options.price);
          // A typed price is the line's alone (go-live questionnaire Q3), marked as typed unless
          // it is the one on file.
          // The price it already has keeps where it came from: it need not be on file any more.
          if (line.priceSource === "manual" || !samePrice(price, line.price)) {
            const typed = yield* prices.given(priceQuery(line, quantity), price);
            priceColumns = {
              price_source: typed.source,
              price_increase_id: typed.increaseId,
              pre_increase_price: typed.beforePrice,
            };
            // Below what the item is quoted or approved at, and below what the line is at: raising
            // a line back towards its price on file asks nothing.
            if (price < line.price) {
              const onFile = (yield* prices.price(priceQuery(line, quantity)))?.price ?? line.price;
              const made = yield* cuts.judge({
                specVersionId: line.specVersionId,
                quantity,
                priceUnitCode: line.priceUnitCode,
                currency: currencyOf(line),
                pricing: typed,
                onFile,
              });
              if (made !== null) {
                cut = { made, reason: yield* cuts.reasonFor(options.note) };
              }
            }
          }
        } else if (priceOption === "reprice") {
          const reprice = yield* repriceAt(line, quantity);
          if (reprice.pricing === null) {
            return yield* new ValidationFailed({ message: `cannot re-price: ${reprice.note}` });
          }
          price = reprice.pricing.price;
          priceColumns = {
            price_source: reprice.pricing.source,
            price_increase_id: reprice.pricing.increaseId,
            pre_increase_price: reprice.pricing.beforePrice,
          };
        }
        // A line at a new price is no longer rolled back.
        if (line.rolledBack && price !== line.price) {
          priceColumns = {
            ...priceColumns,
            rolled_back_increase_id: null,
            rolled_back_from: null,
            rolled_back_at: null,
            rolled_back_by: null,
            rollback_reason: "",
          };
        }

        // Under the minimum margin the line keeps its price until an approver agrees.
        const waits = cut !== null && cut.made.needsApproval !== null;
        if (waits) {
          if (line.specVersionId !== null) {
            yield* prices.checkMinimum({
              specVersionId: line.specVersionId,
              quantity,
              orderQuantity: quantity + line.elsewhereQty,
              price,
              priceUnitCode: line.priceUnitCode,
              currency: currencyOf(line),
              accept: options.acceptBelowMinimum ?? false,
            });
          }
          price = line.price;
          priceColumns = {};
        }
        if (cut !== null) yield* cuts.record(line.id, cut.made, cut.reason);

        const quantityChanged = quantity !== line.quantity;
        const dueChanged = !sameDay(dueOn, line.dueOn);
        // The new line meets the minimum order value of its break, or someone accepts that it
        // does not, as when it was entered (go-live questionnaire Q6).
        if (line.specVersionId !== null && (quantityChanged || price !== line.price)) {
          const below = yield* prices.checkMinimum({
            specVersionId: line.specVersionId,
            quantity,
            orderQuantity: quantity + line.elsewhereQty,
            price,
            priceUnitCode: line.priceUnitCode,
            currency: currencyOf(line),
            accept: options.acceptBelowMinimum ?? false,
          });
          priceColumns = {
            ...priceColumns,
            below_min_order_value: below?.minOrderValue ?? null,
            below_min_accepted_by: below?.acceptedBy ?? null,
          };
        }
        const costPrice = quantityChanged
          ? Option.getOrElse(yield* costAt(line.specVersionId, quantity), () => line.costPrice)
          : line.costPrice;

        const closes = quantity <= line.despatchedQty;
        // The works order follows when asked and when it can. One being closed has nothing to
        // follow: what it made is what it made.
        const job: JobProgress | undefined = yield* jobs.progressOfLine(line.id);
        const closesJob = job !== undefined && closes && options.closeJob === true;
        let jobQuantity: { from: number; to: number } | null = null;
        let jobDue: { from: IsoDate; to: IsoDate } | null = null;
        if (job && !closesJob && quantityChanged && (options.adjustJobQuantity ?? true)) {
          if (job.quantityCanChange) {
            if (job.quantity !== quantity) jobQuantity = { from: job.quantity, to: quantity };
          } else if (!options.lenient && job.dueCanMove) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(job.woNo),
              message: `${job.notes[0] ?? "the job has started"} Leave the job quantity unchanged to amend the line alone.`,
            });
          }
        }
        if (job && !closesJob && dueChanged && (options.moveJobDue ?? true) && job.dueCanMove) {
          if (!sameDay(job.dueOn, dueOn)) jobDue = { from: job.dueOn, to: dueOn };
        }
        // A kit's components go with its job: refused like a started job when one cannot.
        if (job && jobQuantity) {
          const kit = yield* kits.plan({ kitWoNo: job.woNo, quantity: jobQuantity.to });
          if (kit?.blocked) {
            if (!options.lenient) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(job.woNo),
                message: `${kit.blocked} Leave the job quantity unchanged to amend the line alone.`,
              });
            }
            jobQuantity = null;
          }
        }

        // Re-pricing a typed price to the same figure still takes it off the typed prices.
        const backOnFile = priceOption === "reprice" && line.priceSource === "manual";
        if (!quantityChanged && !dueChanged && price === line.price && !backOnFile) return;

        yield* sql`
          UPDATE sales_order_lines
          SET quantity = ${quantity}, due_on = ${dueOn}, price = ${price},
              cost_price = ${costPrice},
              status = CASE WHEN ${closes} THEN 'complete' ELSE status END
              ${dueChanged ? sql`, promised_on = ${promisedAfter(sql, dueOn, options.dueReason)}` : sql``}
              ${Object.keys(priceColumns).length > 0 ? sql`, ${sql.update(priceColumns)}` : sql``}
          WHERE id = ${line.id}
        `.pipe(Effect.orDie);
        if (dueChanged) {
          yield* recordMove(sql, {
            lineId: line.id,
            callOffId: null,
            from: line.dueOn,
            to: dueOn,
            reason: options.dueReason,
            note: options.note,
            customerTold: options.customerTold,
          });
        }
        // PO lines bought for the line change with it as the caller confirmed; left unsaid, a
        // back-to-back line follows the quantity it was bought for where it can.
        if (options.purchaseLines !== undefined) {
          const linked = yield* linkedPurchaseLines(sql, {
            lineId: line.id,
            woNo: job?.woNo ?? null,
            lock: true,
          });
          yield* changeLinkedLines(sql, linked, options.purchaseLines);
        } else if (quantityChanged) {
          yield* followSalesLineQuantity(sql, {
            salesOrderLineId: line.id,
            from: line.quantity,
            to: quantity,
          });
        }
        let kitChanges: ReadonlyArray<KitChangeRecord> = [];
        let sheetVoided = false;
        if (job && (jobQuantity || jobDue)) {
          const follows = { quantity: jobQuantity?.to, dueOn: jobDue?.to };
          kitChanges = yield* kits.follow({ kitWoNo: job.woNo, ...follows });
          sheetVoided = yield* jobs.follow({ woNo: job.woNo, ...follows });
        }
        if (closesJob) {
          yield* closeLineJob(
            { sql, ledger, jobs, kits },
            {
              lineId: line.id,
              reason: "Order line cut to what has shipped",
              boardPo: options.boardPo,
              madeStock: options.madeStock,
            },
          );
        } else if (job?.dueCanMove && (quantityChanged || dueChanged)) {
          // Production hears of it either way: the job followed, or the order moved without it.
          const said = [
            jobQuantity
              ? quantityMove(jobQuantity.from, jobQuantity.to)
              : quantityChanged
                ? `The order is now for ${quantity.toLocaleString("en-CA")}, was ${line.quantity.toLocaleString("en-CA")}; the job still makes ${job.quantity.toLocaleString("en-CA")}`
                : null,
            jobDue
              ? dueMove(jobDue.from, jobDue.to)
              : dueChanged && !sameDay(job.dueOn, dueOn)
                ? `The order is now due ${dateText(dueOn)}; the job is still due ${dateText(job.dueOn)}`
                : null,
            dueChanged ? yield* plannedAfterDue(sql, job.woNo, dueOn) : null,
          ].filter((text) => text !== null);
          if (said.length > 0) {
            yield* noteJobChange(sql, job.woNo, `${said.join(". ")}.${sheetVoided ? REPRINT : ""}`);
          }
        }
        // A line planned onto a trip keeps its place when its due date moves: the planned day
        // is the planner's. Asked to, it comes off a trip still being planned, as OrderlineBOX's
        // "ORDER PLANNED - AMEND AND DELETE FROM TRIP?" does; a trip that has left keeps its
        // lines. The trip is touched first, which holds it as planned while the line leaves.
        let offTrip: number | null = null;
        if (dueChanged && options.removeFromTrip && line.tripNo !== null) {
          const [trip] = yield* sql`
            UPDATE trips SET updated_at = now()
            WHERE trip_no = ${line.tripNo} AND status = 'planned'
            RETURNING trip_no AS id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (trip) {
            yield* sql`
              DELETE FROM trip_order_lines
              WHERE sales_order_line_id = ${line.id} AND trip_no = ${trip.id}
            `.pipe(Effect.orDie);
            // Its day on the delivery board was the trip's: it goes back to Unscheduled, not to
            // that day's "No trip yet".
            yield* sql`
              DELETE FROM delivery_board_places
              WHERE sales_order_line_id = ${line.id} AND lane = 'day'
                AND plan_date = ${line.tripDate}::date AND courier_trip_id IS NULL
            `.pipe(Effect.orDie);
            offTrip = trip.id;
          }
        }
        const note = [
          moveNote({ reason: dueChanged ? options.dueReason : undefined, note: options.note }),
          offTrip === null ? "" : `Taken off ${tripLabel(offTrip)}`,
        ]
          .filter((text) => text !== "")
          .join(" · ");
        const [amendment] = yield* sql`
          INSERT INTO sales_order_line_amendments ${sql.insert({
            sales_order_line_id: line.id,
            amended_by: yield* actorId,
            old_quantity: line.quantity,
            new_quantity: quantity,
            old_due_on: line.dueOn,
            new_due_on: dueOn,
            old_price: line.price,
            new_price: price,
            price_option: waits ? "keep" : priceOption,
            old_cost_price: line.costPrice,
            new_cost_price: costPrice,
            wo_no: job?.woNo ?? null,
            job_quantity_from: jobQuantity?.from ?? null,
            job_quantity_to: jobQuantity?.to ?? null,
            job_due_from: jobDue?.from ?? null,
            job_due_to: jobDue?.to ?? null,
            note,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        for (const [index, change] of kitChanges.entries()) {
          yield* sql`
            INSERT INTO sales_order_line_amendment_components ${sql.insert({
              amendment_id: amendment!.id,
              seq: index + 1,
              kind: change.kind,
              part_id: change.partId,
              wo_no: change.woNo,
              quantity_from: change.quantityFrom,
              quantity_to: change.quantityTo,
              due_from: change.dueFrom,
              due_to: change.dueTo,
            })}
          `.pipe(Effect.orDie);
        }
        if (repriceOther) {
          yield* repriceOthers({
            orderNo: line.orderNo,
            partId: line.partId,
            from: line.quantity + line.elsewhereQty,
            to: quantity + line.elsewhereQty,
            except: [line.id],
          });
        }
        // Down to the despatched quantity closes the line, and the order with its last line.
        yield* closeFinishedOrder(line.orderNo);
      });

      const closeShort = Effect.fn("OrderLineAmendments.closeShort")(function* (
        input: CloseOrderLineShortInput,
      ) {
        return yield* Effect.gen(function* () {
          const line = yield* readLine(input.lineId, true);
          yield* requireOpen(line);
          const refuse = (message: string) =>
            new InvalidState({ entity: "SalesOrderLine", key: String(line.id), message });
          if (line.despatchedQty <= 0) {
            return yield* refuse("nothing of the line has shipped: cancel it instead");
          }
          // As on a BOL: closing it would drop the instalments nothing has shipped of.
          const waiting = yield* sql`
            SELECT co.id FROM sales_order_call_offs co
            WHERE co.sales_order_line_id = ${line.id}
              AND ${sql.literal(CALL_OFF_DESPATCHED)} = 0
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (waiting.length > 0) {
            return yield* refuse(
              "it has call-offs still to deliver: change them before closing it short",
            );
          }
          const job = yield* jobs.progressOfLine(line.id);
          yield* sql`
            UPDATE sales_order_lines SET status = 'complete' WHERE id = ${line.id}
          `.pipe(Effect.orDie);
          yield* closeLineJob(
            { sql, ledger, jobs, kits },
            {
              lineId: line.id,
              reason: "Order line closed short",
              boardPo: input.boardPo,
              madeStock: input.madeStock,
            },
          );
          const short = Math.round((line.quantity - line.despatchedQty) * 100) / 100;
          yield* sql`
            INSERT INTO sales_order_line_amendments ${sql.insert({
              sales_order_line_id: line.id,
              amended_by: yield* actorId,
              old_quantity: line.quantity,
              new_quantity: line.quantity,
              old_due_on: line.dueOn,
              new_due_on: line.dueOn,
              old_price: line.price,
              new_price: line.price,
              price_option: "keep",
              old_cost_price: line.costPrice,
              new_cost_price: line.costPrice,
              wo_no: job?.woNo ?? null,
              note: `Closed ${short.toLocaleString("en-CA")} short of ${line.quantity.toLocaleString("en-CA")}`,
            })}
          `.pipe(Effect.orDie);
          yield* closeFinishedOrder(line.orderNo);
          return line.orderNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const amend = Effect.fn("OrderLineAmendments.amend")(function* (input: AmendOrderLineInput) {
        return yield* Effect.gen(function* () {
          const { lineId, ...options } = input;
          // More of a kit may raise a job for a component.
          if (options.quantity !== undefined) yield* holdNumbers(sql, "job");
          yield* apply(lineId, options);
          const line = yield* readLine(lineId, false);
          return line.orderNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const priceAwaitsApproval = (lineId: number) =>
        sql`
          SELECT id FROM order_line_price_changes
          WHERE sales_order_line_id = ${lineId} AND status = 'pending' AND kind = 'item'
        `.pipe(
          Effect.flatMap(decodeIds),
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      return OrderLineAmendments.of({
        preview,
        amend,
        closeShort,
        otherLines,
        repriceOthers,
        lockOrderLines,
        customerTold: (changeId) => recordCustomerTold(sql, changeId),
        setLateStep: (step) => setLateStep(sql, step),
        apply,
        priceAwaitsApproval,
      });
    }),
  );
}
