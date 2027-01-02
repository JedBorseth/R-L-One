import {
  businessDate,
  dateText,
  type IsoDate,
  OrderLineAmendmentPreview,
  type OrderLineTrip,
  OtherLinePrice,
  roundLinePrice,
  type SalesOrderRpcs,
  tripLabel,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { JobFactory } from "../production/JobFactory.ts";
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
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { CALL_OFF_DESPATCHED } from "./CallOffRepo.ts";
import { closeLineJob } from "./closeLineJob.ts";
import { currencyOf, type SaleCurrency } from "./currency.ts";
import {
  type LateStep,
  moveNote,
  promisedAfter,
  recordCustomerTold,
  recordMove,
  setLateStep,
} from "./dateMoves.ts";
import { minimumColumns, NOT_ROLLED_BACK, priceColumns, recordAmendment } from "./lineSaves.ts";
import { changeLinkedLines, linkedPurchaseLines, previewLines } from "./linkedPurchases.ts";
import { OrderPriceCuts, type PriceCut } from "./OrderPriceCuts.ts";
import {
  type LinePricing,
  OrderPricing,
  type PriceOnFile,
  type PriceQuery,
  samePrice,
} from "./OrderPricing.ts";
import { recordClosedShort } from "./recordClosedShort.ts";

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
  /** The trip the line is planned on (`trip_order_lines`), with its day and status. */
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(Schema.String),
  tripStatus: Schema.NullOr(Schema.String),
});
type LineRow = typeof LineRow.Type;
const readLineRows = rowsAs(LineRow);
const readIds = rowsOf({ id: Schema.Int });
const readNumbers = rowsOf({ value: Schema.NullOr(Schema.Number) });

type Sent = Payloads<typeof SalesOrderRpcs>;
type Amendment = Omit<Sent["amendOrderLine"], "lineId">;

/** How an amendment is applied. */
type Options = { readonly [K in keyof Amendment]?: Amendment[K] | undefined } & {
  /** The plain line edit: the job follows only when it can, instead of refusing the change. */
  readonly lenient?: boolean;
};

/**
 * How many of an item an order takes, before and after a change: what re-prices its lines for the
 * item (docs/departures.md, "A price break is set by the item's whole quantity on the order").
 */
interface ItemOnOrder {
  readonly orderNo: number;
  readonly partId: number;
  readonly from: number;
  readonly to: number;
  /** The lines the change is made to or adds, which are priced by themselves. */
  readonly except?: ReadonlyArray<number>;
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

/** The trip the line is planned on while it still has something to ship (docs/transport.md). */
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
export class OrderLineAmendments extends Context.Service<OrderLineAmendments>()(
  "rl-one/sales/OrderLineAmendments",
  {
    make: Effect.gen(function* () {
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
                 unit_per(l.price_unit_code)::float8 AS "unitPer",
                 l.cost_price::float8 AS "costPrice", l.due_on::text AS "dueOn",
                 so.order_date::text AS "orderDate", ${sql.literal(LINE_SHIP_TO("l"))} AS "deliveryAddressId",
                 so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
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
        `.pipe(readLineRows);

      const readLine = (lineId: number, lock: boolean) =>
        readLines(sql`l.id = ${lineId}`, lock).pipe(oneOr(notFound("SalesOrderLine", lineId)));

      const requireOpen = (line: LineRow) =>
        line.status === "open"
          ? Effect.void
          : Effect.fail(invalidState("SalesOrderLine", line.id, `line is ${line.status}`));

      const priceQuery = (
        line: LineRow,
        quantity: number,
        orderQuantity = quantity + line.elsewhereQty,
      ) =>
        ({
          ...line,
          quantity,
          orderQuantity,
          // Priced again, it is at today's prices: what is left ships from today on
          // (docs/departures.md, "Price increases apply by ship date").
          asOf: [line.orderDate, businessDate()].sort()[1]!,
          currency: currencyOf(line),
        }) satisfies PriceQuery;

      /** Cost per each at a quantity; the line's own when the spec has no costed break. */
      const costAt = Effect.fnUntraced(function* (line: LineRow, quantity: number) {
        if (quantity === line.quantity || line.specVersionId === null) return line.costPrice;
        return (yield* prices.cost(line.specVersionId, quantity)) ?? line.costPrice;
      });

      /**
       * The price at a new quantity, as order entry prices it (`OrderPricing.price`), or why
       * nothing prices it.
       */
      const repriceAt = Effect.fn("OrderLineAmendments.repriceAt")(function* (
        line: LineRow,
        quantity: number,
      ) {
        if (line.unitPer === 0) {
          return {
            pricing: null,
            note: "A lot price is a fixed sum, so the quantity does not change it.",
          };
        }
        const pricing = yield* prices.price(priceQuery(line, quantity));
        return {
          pricing,
          note: pricing
            ? repriceNote(pricing, quantity + line.elsewhereQty)
            : "The item has no price on file.",
        };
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
        const found: Array<{ readonly line: LineRow; readonly pricing: PriceOnFile }> = [];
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

      /**
       * The order's other open lines whose price on file differs at how many of the item the order
       * takes after a change (`OtherLinePrice`), with that price.
       */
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

      /** Locks every line of the order, in the order everything that takes several locks them. */
      const lockOrderLines = (orderNo: number) =>
        sql`
          SELECT id FROM sales_order_lines WHERE order_no = ${orderNo} ORDER BY id FOR UPDATE
        `.pipe(Effect.orDie, Effect.asVoid);

      /** Puts a line on a price, its minimum order value accepted, and says so in its history. */
      const takePrice = Effect.fn("OrderLineAmendments.takePrice")(function* (
        line: Parameters<typeof recordAmendment>[1] & {
          readonly specVersionId: number | null;
          readonly priceUnitCode: string;
        },
        pricing: LinePricing,
        sale: {
          readonly orderQuantity: number;
          readonly currency: SaleCurrency;
          readonly woNo?: number | null;
          readonly note: string;
        },
      ) {
        const below = yield* prices.acceptedMinimum({ ...line, ...sale, price: pricing.price });
        yield* sql`
          UPDATE sales_order_lines SET ${sql.update({
            ...priceColumns(pricing),
            ...minimumColumns(below),
            ...NOT_ROLLED_BACK,
          })}
          WHERE id = ${line.id}
        `.pipe(Effect.orDie);
        if (pricing.price === line.price) return;
        const { price } = pricing;
        yield* recordAmendment(sql, line, { ...sale, price, priceOption: "reprice" });
      });

      /**
       * Re-prices them, inside the caller's transaction and after the change. One left below its
       * minimum order value is taken as accepted: staff were shown the price. Lock the order's
       * lines first (`lockOrderLines`).
       */
      const repriceOthers = Effect.fn("OrderLineAmendments.repriceOthers")(function* (
        change: ItemOnOrder,
      ) {
        for (const { line, pricing } of yield* findOthers(change)) {
          yield* takePrice(line, pricing, {
            orderQuantity: change.to,
            currency: currencyOf(line),
            note: `The order now takes ${change.to.toLocaleString("en-CA")} of the item`,
          });
        }
      });

      const preview = Effect.fn("OrderLineAmendments.preview")(function* (
        input: Sent["previewOrderLineAmendment"],
      ) {
        const line = yield* readLine(input.lineId, false);
        yield* requireOpen(line);
        const quantity = input.quantity ?? line.quantity;
        const reprice = yield* repriceAt(line, quantity);
        const orderQuantity = quantity + line.elsewhereQty;
        const newCostPrice = yield* costAt(line, quantity);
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
        const [made] =
          job === undefined || job.status === "cancelled"
            ? []
            : yield* sql`
                SELECT sum(pl.quantity)::float8 AS value FROM pallets pl
                WHERE ${sql.literal(MADE_STOCK_WHERE("pl"))} AND pl.works_order_no = ${job.woNo}
              `.pipe(readNumbers);
        // What `voidSheetFor` does when the job follows.
        const voidsSheet =
          job !== undefined &&
          ((job.quantityCanChange && quantity !== line.quantity && quantity !== job.quantity) ||
            (job.status === "open" && line.dueOn !== dueOn && job.dueOn !== dueOn)) &&
          (yield* sql`
            SELECT 1 FROM works_orders
            WHERE wo_no = ${job.woNo} AND job_sheet_printed_at IS NOT NULL
          `.pipe(Effect.orDie)).length > 0;
        const lateSteps =
          job?.dueCanMove && line.dueOn !== dueOn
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
              : yield* prices.minimum(line.specVersionId, orderQuantity, currencyOf(line)),
          orderQuantity,
          otherLines: yield* otherLines({
            orderNo: line.orderNo,
            partId: line.partId,
            from: line.quantity + line.elsewhereQty,
            to: input.cancel ? line.elsewhereQty : orderQuantity,
            except: [line.id],
          }),
          priceUnitPer: line.unitPer,
          costPrice: line.costPrice,
          newCostPrice,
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
          jobMadeQty: made?.value ?? 0,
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

      /** Refuses a quantity below what a line's call-off schedule calls off. */
      const requireScheduled = Effect.fn("OrderLineAmendments.requireScheduled")(function* (
        lineId: number,
        quantity: number,
      ) {
        const [scheduled] = yield* sql`
          SELECT sum(quantity)::float8 AS value FROM sales_order_call_offs
          WHERE sales_order_line_id = ${lineId}
        `.pipe(readNumbers);
        if (scheduled?.value != null && quantity < scheduled.value) {
          return yield* invalid(
            `The quantity cannot go below the ${scheduled.value} in its call-off schedule`,
          );
        }
      });

      /** Amends the line inside the caller's transaction. */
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
          return yield* invalid(`The quantity cannot go below the ${line.despatchedQty} shipped`);
        }
        if (quantity < line.quantity) yield* requireScheduled(line.id, quantity);

        const query = priceQuery(line, quantity);
        let price = line.price;
        /** Where the new price came from; null when that stays as it is. */
        let pricing: LinePricing | null = null;
        let cut: { readonly made: PriceCut; readonly reason: string } | null = null;
        // A new price settles one still waiting for approval.
        if (priceOption !== "keep") yield* cuts.withdraw(line.id);
        if (priceOption === "set") {
          if (options.price === undefined) return yield* invalid("enter the new price");
          price = roundLinePrice(options.price);
          // The price it already has keeps where it came from: it need not be on file any more.
          if (line.priceSource === "manual" || !samePrice(price, line.price)) {
            pricing = yield* prices.given(query, price);
            // Below what the item is quoted or approved at, and below what the line is at: raising
            // a line back towards its price on file asks nothing.
            if (price < line.price) {
              const onFile = (yield* prices.price(query))?.price ?? line.price;
              const made = yield* cuts.judge({ ...query, pricing, onFile });
              if (made) cut = { made, reason: yield* cuts.reasonFor(options.note) };
            }
          }
        } else if (priceOption === "reprice") {
          const reprice = yield* repriceAt(line, quantity);
          if (reprice.pricing === null) {
            return yield* invalid(`cannot re-price: ${reprice.note}`);
          }
          pricing = reprice.pricing;
          price = pricing.price;
        }
        // Under the minimum margin the line keeps its price until an approver agrees.
        const waits = cut !== null && cut.made.needsApproval !== null;
        const accept = options.acceptBelowMinimum ?? false;
        if (waits) {
          yield* prices.checkMinimum({ ...query, price, accept });
          price = line.price;
          pricing = null;
        }
        if (cut !== null) yield* cuts.record(line.id, cut.made, cut.reason);

        const quantityChanged = quantity !== line.quantity;
        const dueChanged = dueOn !== line.dueOn;
        const repriced = price !== line.price;
        // The new line meets the minimum order value of its break, or someone accepts that it
        // does not, as when it was entered (go-live questionnaire Q6).
        const minimum =
          quantityChanged || repriced
            ? minimumColumns(yield* prices.checkMinimum({ ...query, price, accept }))
            : {};
        const costPrice = yield* costAt(line, quantity);

        const closes = quantity <= line.despatchedQty;
        // The works order follows when asked and when it can. One being closed has nothing to
        // follow: what it made is what it made.
        const job = yield* jobs.progressOfLine(line.id);
        const closesJob = job !== undefined && closes && options.closeJob === true;
        let jobQuantity: { from: number; to: number } | null = null;
        let jobDue: { from: IsoDate; to: IsoDate } | null = null;
        if (job && !closesJob && quantityChanged && (options.adjustJobQuantity ?? true)) {
          if (job.quantityCanChange) {
            if (job.quantity !== quantity) jobQuantity = { from: job.quantity, to: quantity };
          } else if (!options.lenient && job.dueCanMove) {
            return yield* invalidState(
              "WorksOrder",
              job.woNo,
              `${job.notes[0] ?? "the job has started"} Leave the job quantity unchanged to amend the line alone.`,
            );
          }
        }
        if (job && !closesJob && dueChanged && (options.moveJobDue ?? true) && job.dueCanMove) {
          if (job.dueOn !== dueOn) jobDue = { from: job.dueOn, to: dueOn };
        }
        // A kit's components go with its job: refused like a started job when one cannot.
        if (job && jobQuantity) {
          const kit = yield* kits.plan({ kitWoNo: job.woNo, quantity: jobQuantity.to });
          if (kit?.blocked) {
            if (!options.lenient) {
              return yield* invalidState(
                "WorksOrder",
                job.woNo,
                `${kit.blocked} Leave the job quantity unchanged to amend the line alone.`,
              );
            }
            jobQuantity = null;
          }
        }

        // Re-pricing a typed price to the same figure still takes it off the typed prices.
        const backOnFile = priceOption === "reprice" && line.priceSource === "manual";
        if (!quantityChanged && !dueChanged && !repriced && !backOnFile) return;

        yield* sql`
          UPDATE sales_order_lines
          SET ${sql.update({
            quantity,
            due_on: dueOn,
            cost_price: costPrice,
            price,
            ...(pricing && priceColumns(pricing)),
            ...(repriced && NOT_ROLLED_BACK),
            ...minimum,
          })},
              status = CASE WHEN ${closes} THEN 'complete' ELSE status END
              ${dueChanged ? sql`, promised_on = ${promisedAfter(sql, dueOn, options.dueReason)}` : sql``}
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
              : dueChanged && job.dueOn !== dueOn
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
          `.pipe(readIds);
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
        const amendmentId = yield* recordAmendment(sql, line, {
          quantity,
          dueOn,
          price,
          priceOption: waits ? "keep" : priceOption,
          costPrice,
          woNo: job?.woNo ?? null,
          jobQuantity,
          jobDue,
          note,
        });
        for (const [index, change] of kitChanges.entries()) {
          yield* sql`
            INSERT INTO sales_order_line_amendment_components ${sql.insert({
              amendment_id: amendmentId,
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

      /**
       * Closes a part shipped line with the rest never to ship, and its job with it
       * (`closeLineJob`), in its own transaction; returns the line's order number.
       */
      const closeShort = Effect.fn("OrderLineAmendments.closeShort")(function* ({
        lineId,
        boardPo,
        madeStock,
      }: Sent["closeOrderLineShort"]) {
        const line = yield* readLine(lineId, true);
        yield* requireOpen(line);
        const refuse = (message: string) => invalidState("SalesOrderLine", lineId, message);
        if (line.despatchedQty <= 0) {
          return yield* refuse("nothing of the line has shipped: cancel it instead");
        }
        // As on a BOL: closing it would drop the instalments nothing has shipped of.
        const waiting = yield* sql`
          SELECT co.id FROM sales_order_call_offs co
          WHERE co.sales_order_line_id = ${lineId}
            AND ${sql.literal(CALL_OFF_DESPATCHED)} = 0
        `.pipe(readIds);
        if (waiting.length > 0) {
          return yield* refuse(
            "it has call-offs still to deliver: change them before closing it short",
          );
        }
        yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE id = ${lineId}`;
        yield* recordClosedShort(sql, lineId);
        yield* closeLineJob(
          { sql, ledger, jobs, kits },
          { lineId, reason: "Order line closed short", boardPo, madeStock },
        );
        yield* closeFinishedOrder(line.orderNo);
        return line.orderNo;
      }, atomic(sql));

      /** Amends the line in its own transaction; returns the line's order number. */
      const amend = Effect.fn("OrderLineAmendments.amend")(function* ({
        lineId,
        ...options
      }: Sent["amendOrderLine"]) {
        // More of a kit may raise a job for a component.
        if (options.quantity !== undefined) yield* holdNumbers(sql, "job");
        yield* apply(lineId, options);
        return (yield* readLine(lineId, false)).orderNo;
      }, atomic(sql));

      /**
       * A new item's price for the line awaits approval (`OrderLinePriceChange`), so only someone
       * with `prices.edit` may change its price meanwhile. A price cut that waits is not one: another
       * price takes its place.
       */
      const priceAwaitsApproval = (lineId: number) =>
        sql`
          SELECT id FROM order_line_price_changes
          WHERE sales_order_line_id = ${lineId} AND status = 'pending' AND kind = 'item'
        `.pipe(
          readIds,
          Effect.map((rows) => rows.length > 0),
        );

      return {
        preview,
        amend,
        closeShort,
        otherLines,
        takePrice,
        repriceOthers,
        requireScheduled,
        lockOrderLines,
        /** The customer has been told of the date a move left (`order_date_changes`). */
        customerTold: (changeId: number) => recordCustomerTold(sql, changeId),
        /** What happens next about a line due later than promised, and whose job it is. */
        setLateStep: (step: LateStep) => setLateStep(sql, step),
        apply,
        priceAwaitsApproval,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(OrderLineAmendments, OrderLineAmendments.make);
}
