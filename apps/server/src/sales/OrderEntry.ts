import {
  type AddSalesOrderLinesInput,
  type ConfirmedBoardLine,
  type ConfirmedBoughtInLine,
  type CurrentUser,
  type EnterSalesOrderInput,
  type InvalidState,
  LinePriceOption,
  type ListOrderItemsInput,
  type NewOrderLineInput,
  NotFound,
  OrderItem,
  OrderItemCharge,
  OrderLinePreview,
  OrderLineRefused,
  type PreviewOrderLineInput,
  roundLinePrice,
  type SalesOrder,
  type SalesOrderChargeInput,
  ValidationFailed,
} from "@rl-one/domain";
import { oneTimeKind } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  containsPattern,
  containsSized,
  isSizeTyped,
  startsPattern,
} from "../customers/sqlHelpers.ts";
import { BoardDecisions } from "../purchasing/BoardDecisions.ts";
import { BoardPurchasing } from "../purchasing/BoardPurchasing.ts";
import { BoughtInPurchasing } from "../queues/BoughtInPurchasing.ts";
import { QueueRepo } from "../queues/QueueRepo.ts";
import { quoteChargeItems } from "../quoting/quoteChargeItems.ts";
import { HOUSE_SPEC } from "../shared/houseAccount.ts";
import { itemFlutes } from "../shared/itemFlutes.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { References } from "../shared/References.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { ITEM_GAPS } from "../specs/itemGaps.ts";
import { CallOffRepo } from "./CallOffRepo.ts";
import {
  amountIn,
  HOME,
  orderCurrency,
  palletChargeIn,
  type SaleCurrency,
  saleCurrencyFor,
} from "./currency.ts";
import { itemHistoryOf } from "./itemHistory.ts";
import { lastOrderOf } from "./lastOrder.ts";
import { OrderLineAmendments } from "./OrderLineAmendments.ts";
import { OrderPriceCuts } from "./OrderPriceCuts.ts";
import { type LinePricing, manualPrice, OrderPricing, samePrice } from "./OrderPricing.ts";
import { type ChosenPrice, orderNotOpen, SalesOrderRepo } from "./SalesOrderRepo.ts";

const ItemRow = Schema.Struct({ items: Schema.Unknown });
const decodeItemRows = Schema.decodeUnknownEffect(Schema.Array(ItemRow));
const decodeItems = decodeJsonRows(OrderItem);

const SpecRow = Schema.Struct({
  specVersionId: Schema.Int,
  /** Whose prices: the spec's customer, or the one ordering a stock item. */
  customerCode: Schema.String,
  priceUnitCode: Schema.String,
  partId: Schema.NullOr(Schema.Int),
  hasPriceList: Schema.Boolean,
  asOf: Schema.String,
  /** The currency of `customerCode`'s account. */
  accountCurrency: Schema.String,
  /** The item's price per pallet, in Canadian dollars. */
  palletPriceCad: Schema.NullOr(Schema.Number),
  palletQty: Schema.NullOr(Schema.Number),
});
const decodeSpecs = Schema.decodeUnknownEffect(Schema.Array(SpecRow));

const HeaderRow = Schema.Struct({
  customerCode: Schema.String,
  status: Schema.String,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  orderDate: Schema.String,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(HeaderRow));

const JobRow = Schema.Struct({ lineId: Schema.Int, woNo: Schema.Int });
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));

/** A line's place in the order as entered, from 1, and why it stopped the order. */
const refuse = (line: number, reason: "InvalidState" | "ValidationFailed", message: string) =>
  new OrderLineRefused({ line, reason, message });

const asOption = (pricing: LinePricing): LinePriceOption =>
  new LinePriceOption({
    source: pricing.source,
    price: pricing.price,
    fromQuantity: pricing.row?.fromQuantity ?? 0,
    deliverTo:
      pricing.row?.addressId == null
        ? null
        : {
            id: pricing.row.addressId,
            number: pricing.row.addressNumber ?? 0,
            name: pricing.row.addressName ?? "",
          },
    firstOrderPrice: pricing.row?.startedByOrder ?? false,
    increase:
      pricing.increaseId === null || pricing.beforePrice === null
        ? null
        : {
            id: pricing.increaseId,
            name: pricing.row?.increaseName ?? "",
            priceBefore: pricing.beforePrice,
          },
    toCome: pricing.toCome,
  });

/**
 * Entering an order as a whole (docs/sales.md, "Order entry"): what the customer can order,
 * what a line would cost before it is saved, and the save itself, where the order, every line
 * with its job, the call-off schedules and the charges go in together or not at all.
 */
export class OrderEntry extends Context.Service<
  OrderEntry,
  {
    readonly items: (input: ListOrderItemsInput) => Effect.Effect<ReadonlyArray<OrderItem>>;
    readonly preview: (
      input: PreviewOrderLineInput,
    ) => Effect.Effect<OrderLinePreview, NotFound, CurrentUser>;
    readonly enter: (
      input: EnterSalesOrderInput,
    ) => Effect.Effect<
      SalesOrder,
      NotFound | InvalidState | ValidationFailed | OrderLineRefused,
      CurrentUser
    >;
    readonly addLines: (
      input: AddSalesOrderLinesInput,
    ) => Effect.Effect<
      SalesOrder,
      NotFound | InvalidState | ValidationFailed | OrderLineRefused,
      CurrentUser
    >;
  }
>()("rl-one/sales/OrderEntry") {
  static readonly layer = Layer.effect(
    OrderEntry,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orders = yield* SalesOrderRepo;
      const callOffs = yield* CallOffRepo;
      const prices = yield* OrderPricing;
      const cuts = yield* OrderPriceCuts;
      const amendments = yield* OrderLineAmendments;
      const board = yield* BoardPurchasing;
      const decisions = yield* BoardDecisions;
      const queues = yield* QueueRepo;
      const boughtIn = yield* BoughtInPurchasing;
      const references = yield* References;

      /**
       * What an entered line is priced in: its saved order's currency and rate, else what a
       * new order for the account would take today. An account in a currency RL One does not
       * sell in is refused when ordered.
       */
      const entryCurrency = (orderNo: number | undefined, accountCurrency: string) =>
        orderNo === undefined
          ? saleCurrencyFor(sql, accountCurrency).pipe(
              Effect.catchTag("ValidationFailed", () => Effect.succeed(HOME)),
            )
          : orderCurrency(sql, orderNo);

      const items = Effect.fn("OrderEntry.items")(function* (input: ListOrderItemsInput) {
        const search = input.search?.trim();
        const like = containsPattern(search ?? "");
        // The customer's own items, and the house account's stock items, which anyone orders.
        const where = [
          sql`(s.customer_code = ${input.customerCode} OR ${sql.literal(HOUSE_SPEC)})`,
          sql`NOT s.archived`,
          ...(input.specNo === undefined ? [] : [sql`s.item_no = ${input.specNo}`]),
          ...(search
            ? [
                sql`(item_number(s.item_no, v.version_no) ILIKE ${containsPattern(search)}
                     OR s.spec_no::text LIKE ${startsPattern(search)}
                     OR v.customer_ref ILIKE ${like} OR v.alt_ref ILIKE ${like}
                     OR ${containsSized(sql, "v.description", search)}
                     OR ${isSizeTyped(sql, "v", search)}
                     OR EXISTS (SELECT 1 FROM customer_prices cp
                                WHERE cp.part_id = p.id AND cp.customer_part_no ILIKE ${like}))`,
              ]
            : []),
        ];
        // The newest version that can be ordered, so a version being reworked does not stop
        // the approved one before it.
        const rows = yield* sql`
          WITH item AS (
            SELECT v.id AS version_id, s.id AS spec_id, s.item_no AS "specNo",
                   v.version_no AS "versionNo", s.latest_version AS "latestVersion",
                   s.min_order_qty AS min_qty, s.reorder_frequency, s.lead_time_days,
                   p.id AS "partId",
                   item_number(s.item_no, v.version_no) AS "partNo",
                   v.status, v.description, v.customer_ref AS "customerRef",
                   v.length_16ths AS "length16ths", v.width_16ths AS "width16ths",
                   v.depth_16ths AS "depth16ths", v.price_unit_code AS "priceUnitCode",
                   v.bought_in AS "boughtIn", ${sql.literal(ITEM_GAPS)} AS gaps,
                   s.customer_code <> ${input.customerCode} AS house,
                   -- A stock item's usual address is the house account's, not this customer's.
                   CASE WHEN s.customer_code = ${input.customerCode}
                        THEN v.delivery_address_id END AS "deliveryAddressId",
                   -- Any version: a corrected or rebuilt item is still the one they ordered.
                   (SELECT max(so.order_date) FROM spec_versions ov
                    JOIN parts op ON op.spec_version_id = ov.id
                    JOIN sales_order_lines l ON l.part_id = op.id
                    JOIN sales_orders so ON so.order_no = l.order_no
                    WHERE ov.spec_id = s.id AND l.status <> 'cancelled'
                      AND so.customer_code = ${input.customerCode}) AS ordered_on
            FROM specs s
            CROSS JOIN LATERAL (
              SELECT * FROM spec_versions o
              WHERE o.spec_id = s.id AND o.status IN ('approved', 'live')
              ORDER BY o.version_no DESC LIMIT 1
            ) v
            LEFT JOIN parts p ON p.spec_version_id = v.id
            WHERE ${sql.and(where)}
            ORDER BY ordered_on DESC NULLS LAST, house, s.id DESC
            LIMIT ${Math.min(input.limit ?? 50, 500)} OFFSET ${input.offset ?? 0}
          )
          SELECT ${sql.literal(
            jsonRows(
              `SELECT i."specNo", i."versionNo", i."latestVersion", i."partId", i."partNo",
                      i.status, i.description, i."customerRef", i."length16ths", i."width16ths",
                      i."depth16ths", i."priceUnitCode", i."boughtIn", i.gaps,
                      i."deliveryAddressId",
                      i.house AS "stockItem", i.ordered_on AS "lastOrderedOn",
                      json_build_object('minQty', i.min_qty,
                                        'reorderFrequency', i.reorder_frequency,
                                        'leadTimeDays', i.lead_time_days) AS ordering,
                      EXISTS (SELECT 1 FROM spec_components c
                              WHERE c.spec_version_id = i.version_id) AS kit,
                      coalesce((SELECT sum(pl.quantity) FROM pallets pl
                                WHERE pl.part_id = i."partId" AND pl.works_order_no IS NULL
                                  AND pl.quantity > 0), 0)::float8 AS "freeStockQty",
                      (SELECT ${itemFlutes("fv")} FROM spec_versions fv
                       WHERE fv.id = i.version_id) AS flutes,
                      ${jsonRows(
                        `SELECT b.quantity, t.price::float8 AS price,
                                b.min_order_value::float8 AS "minOrderValue"
                         FROM spec_qty_breaks b
                         LEFT JOIN LATERAL price_on('spec_break', b.spec_version_id, b.seq,
                                                    b.price_each, current_date) t ON true
                         WHERE b.spec_version_id = i.version_id`,
                        "x.quantity",
                      )} AS breaks,
                      ${jsonRows(
                        // A won quote's one-time charges, until an order has been raised.
                        // Never a stock item's: its quote was the house account's.
                        `SELECT ch.id, ch.description, NULL AS "chargeType", ch.price::float8 AS value, ch.amounts
                         FROM spec_charges ch
                         WHERE ch.spec_version_id = i.version_id AND ch.unit_code = 'LOT'
                           AND NOT i.house
                           AND (ch.price > 0 OR EXISTS (
                             SELECT 1 FROM jsonb_array_elements(ch.amounts) a
                             WHERE (a ->> 'amount')::numeric > 0))
                           AND EXISTS (SELECT 1 FROM quotes q WHERE q.spec_id = i.spec_id)
                           AND NOT EXISTS (
                             SELECT 1 FROM sales_order_lines l
                             JOIN parts op ON op.id = l.part_id
                             JOIN spec_versions ov ON ov.id = op.spec_version_id
                             WHERE ov.spec_id = i.spec_id AND l.status <> 'cancelled')`,
                        "x.id",
                      )} AS "quoteCharges"
               FROM item i`,
              `x."lastOrderedOn" DESC NULLS LAST, x."stockItem", x."specNo" DESC`,
            ),
          )} AS items
        `.pipe(Effect.flatMap(decodeItemRows), Effect.orDie);
        const found = yield* decodeItems(rows[0]?.items ?? []);
        if (found.every((item) => item.quoteCharges.length === 0)) return found;
        // The item keeps its charges in Canadian dollars; order entry saves them as offered.
        const [account] = yield* sql<{ currencyCode: string }>`
          SELECT currency_code AS "currencyCode" FROM customers WHERE code = ${input.customerCode}
        `.pipe(Effect.orDie);
        const currency = yield* entryCurrency(input.orderNo, account?.currencyCode ?? HOME.code);
        // The spec keeps a charge's words, not what kind it was on the quote.
        const chargeItemFor = yield* quoteChargeItems(sql);
        return found.map(
          (item) =>
            new OrderItem({
              ...item,
              quoteCharges: item.quoteCharges.map(
                (charge) =>
                  new OrderItemCharge({
                    ...charge,
                    chargeType: chargeItemFor(oneTimeKind(charge.description)),
                    value: amountIn(charge.value, currency),
                    amounts: charge.amounts.map((a) => ({
                      ...a,
                      amount: amountIn(a.amount, currency),
                    })),
                  }),
              ),
            }),
        );
      });

      /**
       * The spec version a line names, with whose prices apply, its part and the date it is
       * priced on. Prices are the spec's customer's, or for a stock item (a house account
       * item) those of `orderedBy`, the customer ordering it.
       */
      const specOf = Effect.fn("OrderEntry.specOf")(function* (
        specNo: string,
        versionNo: number | undefined,
        orderDate: string | undefined,
        orderedBy: string | undefined,
      ) {
        const [spec] = yield* sql`
          WITH spec AS (
            SELECT v.id AS "specVersionId",
                   CASE WHEN ${sql.literal(HOUSE_SPEC)}
                        THEN coalesce(${orderedBy ?? null}::text, s.customer_code)
                        ELSE s.customer_code END AS "customerCode",
                   v.price_unit_code AS "priceUnitCode", p.id AS "partId",
                   v.pallet_price::float8 AS "palletPriceCad",
                   nullif(v.pallet_qty, 0) AS "palletQty",
                   coalesce(${orderDate ?? null}::date, current_date)::text AS "asOf"
            FROM specs s
            JOIN spec_versions v ON v.spec_id = s.id
              AND v.version_no = coalesce(${versionNo ?? null}::int, s.latest_version)
            LEFT JOIN parts p ON p.spec_version_id = v.id
            WHERE s.item_no = ${specNo}
          )
          SELECT spec.*,
                 EXISTS (SELECT 1 FROM customer_prices cp
                         WHERE cp.part_id = spec."partId"
                           AND cp.customer_code = spec."customerCode") AS "hasPriceList",
                 coalesce((SELECT c.currency_code FROM customers c
                           WHERE c.code = spec."customerCode"), 'CAD') AS "accountCurrency"
          FROM spec
        `.pipe(Effect.flatMap(decodeSpecs), Effect.orDie);
        if (!spec) {
          return yield* new NotFound({
            entity: "Spec",
            key: versionNo === undefined ? String(specNo) : `${specNo} v${versionNo}`,
          });
        }
        return spec;
      });

      const optionsFor = (
        spec: typeof SpecRow.Type,
        quantity: number,
        orderQuantity: number,
        deliveryAddressId: number | null,
        currency: SaleCurrency,
      ) => prices.options({ ...spec, quantity, orderQuantity, deliveryAddressId, currency });

      /** How many of an item a saved order's lines take already, by its spec version. */
      const onOrder = (orderNo: number) =>
        sql<{ specVersionId: number; partId: number; quantity: number }>`
          SELECT p.spec_version_id AS "specVersionId", p.id AS "partId",
                 sum(l.quantity)::float8 AS quantity
          FROM sales_order_lines l JOIN parts p ON p.id = l.part_id
          WHERE l.order_no = ${orderNo} AND l.status <> 'cancelled'
            AND p.spec_version_id IS NOT NULL
          GROUP BY p.id
        `.pipe(
          Effect.map((rows) => new Map(rows.map((r) => [r.specVersionId, r]))),
          Effect.orDie,
        );

      const preview = Effect.fn("OrderEntry.preview")(function* (input: PreviewOrderLineInput) {
        const spec = yield* specOf(
          input.specNo,
          input.versionNo,
          input.orderDate,
          input.customerCode,
        );
        const currency = yield* entryCurrency(input.orderNo, spec.accountCurrency);
        const { orderNo } = input;
        const saved =
          orderNo === undefined ? undefined : (yield* onOrder(orderNo)).get(spec.specVersionId);
        const orderQuantity = input.quantity + (input.otherQuantity ?? 0) + (saved?.quantity ?? 0);
        const { proposed, options } = yield* optionsFor(
          spec,
          input.quantity,
          orderQuantity,
          input.deliveryAddressId ?? null,
          currency,
        );
        const price = input.price ?? proposed?.price ?? null;
        const lineValue =
          price === null ? null : yield* prices.value(input.quantity, price, spec.priceUnitCode);
        const orderQuantityValue =
          price === null
            ? null
            : yield* prices.value(input.quantity, price, spec.priceUnitCode, orderQuantity);
        const minimum = yield* prices.minimum(spec.specVersionId, orderQuantity, currency);
        const costEach = yield* prices.cost(spec.specVersionId, input.quantity);
        const pallet = yield* palletChargeIn(sql, spec.palletPriceCad, currency);
        const cut =
          price === null || options.some((o) => samePrice(o.price, price))
            ? null
            : yield* cuts.judge({
                specVersionId: spec.specVersionId,
                quantity: input.quantity,
                priceUnitCode: spec.priceUnitCode,
                currency,
                pricing: manualPrice(price),
                onFile: proposed?.price ?? null,
              });
        return new OrderLinePreview({
          specNo: input.specNo,
          versionNo: input.versionNo,
          quantity: input.quantity,
          orderQuantity,
          otherLines:
            orderNo === undefined || saved === undefined
              ? []
              : yield* amendments.otherLines({
                  orderNo,
                  partId: saved.partId,
                  from: saved.quantity,
                  to: orderQuantity,
                }),
          priceUnitCode: spec.priceUnitCode,
          currencyCode: currency.code,
          exchangeRate: currency.rate,
          firstOrder: !spec.hasPriceList,
          proposed: proposed && asOption(proposed),
          options: [
            ...options.filter((o) => o === proposed),
            ...options.filter((o) => o !== proposed),
          ].map(asOption),
          price,
          lineValue,
          orderQuantityValue,
          minimum,
          belowMinimum:
            minimum !== null &&
            orderQuantityValue !== null &&
            orderQuantityValue < minimum.minOrderValue,
          priceCut: cut && { from: cut.from, needsApproval: cut.needsApproval },
          belowCost:
            lineValue === null || costEach === null
              ? null
              : lineValue < amountIn(costEach * input.quantity, currency),
          palletPrice: pallet.price,
          palletPriceFrom: pallet.from,
          palletPriceCad: spec.palletPriceCad,
          palletQty: spec.palletQty,
          lastOrder: yield* lastOrderOf(sql, input.specNo, spec.asOf, spec.customerCode),
          itemHistory: yield* itemHistoryOf(sql, input.specNo, spec.customerCode),
        });
      });

      /**
       * The price a line is saved at. The price staff saw is kept whatever has changed since;
       * when it is one on file the line takes that source and the increase it carries.
       */
      const choosePrice = Effect.fn("OrderEntry.choosePrice")(function* (
        line: NewOrderLineInput,
        order: {
          readonly customerCode: string;
          readonly orderDate: string;
          readonly deliveryAddressId: number | null;
          readonly currencyCode: string;
          readonly exchangeRate: number | null;
        },
        orderQuantity: number,
      ) {
        const { orderDate } = order;
        const deliveryAddressId =
          line.deliveryAddressId === undefined ? order.deliveryAddressId : line.deliveryAddressId;
        const spec = yield* specOf(line.specNo, line.versionNo, orderDate, order.customerCode);
        const { proposed, options } = yield* optionsFor(
          spec,
          line.quantity,
          orderQuantity,
          deliveryAddressId,
          { code: order.currencyCode, rate: order.exchangeRate },
        );
        if (line.rollBackReason !== undefined) {
          const { price } = line;
          const carrying = options.filter((o) => o.beforePrice !== null);
          const from =
            price === undefined
              ? carrying.find((o) => o === proposed)
              : carrying.find((o) => samePrice(o.beforePrice!, price));
          if (!from) {
            return yield* new ValidationFailed({
              message: "there is no price increase to roll this price back from",
            });
          }
          return {
            pricing: from,
            finalPrice: from.beforePrice!,
            orderQuantity,
          } satisfies ChosenPrice;
        }
        if (line.price === undefined) {
          if (!proposed) {
            return yield* new ValidationFailed({
              message: "price required: the item has no price on file",
            });
          }
          return { pricing: proposed, orderQuantity } satisfies ChosenPrice;
        }
        const price = roundLinePrice(line.price);
        const onFile =
          proposed && samePrice(proposed.price, price)
            ? proposed
            : options.find((o) => samePrice(o.price, price));
        return {
          pricing: onFile ?? manualPrice(price),
          onFile: proposed,
          orderQuantity,
        } satisfies ChosenPrice;
      });

      /**
       * How many of its item the order will take, for each of `lines`: with the other lines
       * entered with it and those already on the order. One whose item is not found counts by
       * itself: placing it says so.
       */
      const orderQuantities = Effect.fn("OrderEntry.orderQuantities")(function* (
        orderNo: number,
        lines: ReadonlyArray<NewOrderLineInput>,
      ) {
        const saved = yield* onOrder(orderNo);
        const items = yield* Effect.forEach(lines, (line) =>
          specOf(line.specNo, line.versionNo, undefined, undefined).pipe(
            Effect.map((spec) => spec.specVersionId),
            Effect.catchTag("NotFound", () => Effect.succeed(null)),
          ),
        );
        return lines.map((line, index) => {
          const item = items[index]!;
          return item === null
            ? line.quantity
            : lines.reduce(
                (sum, other, i) => (items[i] === item ? sum + other.quantity : sum),
                saved.get(item)?.quantity ?? 0,
              );
        });
      });

      /** Place every line, its schedule and the charges on an open order, in order. */
      const place = Effect.fn("OrderEntry.place")(function* (
        order: {
          readonly orderNo: number;
          readonly customerCode: string;
          readonly customerPo: string;
          readonly orderDate: string;
          readonly deliveryAddressId: number | null;
          readonly currencyCode: string;
          readonly exchangeRate: number | null;
        },
        lines: ReadonlyArray<NewOrderLineInput>,
        charges: ReadonlyArray<SalesOrderChargeInput>,
      ) {
        const placed: Array<number> = [];
        const quantities = yield* orderQuantities(order.orderNo, lines);
        for (const [index, line] of lines.entries()) {
          const {
            callOffs: schedule,
            rollBackReason,
            price: _,
            palletPrice,
            boardRequiredOn: _boardOn,
            orderBoard: _orderBoard,
            sendForBoardDecision: _sendForDecision,
            buy: _buy,
            deliveryAddressId,
            ...rest
          } = line;
          const lineId = yield* Effect.gen(function* () {
            const chosen = yield* choosePrice(line, order, quantities[index]!);
            const { lineId } = yield* orders.placeLine(
              { ...rest, orderNo: order.orderNo, customerPo: line.customerPo ?? order.customerPo },
              palletPrice === undefined ? chosen : { ...chosen, palletPrice },
              undefined,
              deliveryAddressId,
            );
            if (rollBackReason !== undefined) {
              yield* orders.rollBackPrices({ lineIds: [lineId], reason: rollBackReason });
            }
            if (schedule !== undefined && schedule.length > 0) {
              yield* callOffs.set({ lineId, callOffs: schedule });
            }
            return lineId;
          }).pipe(
            Effect.mapError(
              (error) =>
                new OrderLineRefused({
                  line: index + 1,
                  reason: error._tag,
                  message:
                    error._tag === "NotFound"
                      ? `${error.entity} ${error.key} was not found`
                      : error._tag === "UnknownReference"
                        ? `"${error.value}" is not a known ${error.field}`
                        : error.message,
                }),
            ),
          );
          placed.push(lineId);
        }
        for (const charge of charges) {
          yield* references
            .check("chargeType", "charge_type", charge.chargeType)
            .pipe(
              Effect.mapError(
                (e) => new ValidationFailed({ message: `"${e.value}" is not a known charge item` }),
              ),
            );
          yield* sql`
            INSERT INTO sales_order_charges ${sql.insert({
              order_no: order.orderNo,
              description: charge.description,
              value: charge.value,
              charge_type: charge.chargeType ?? null,
              recurring: charge.recurring ?? false,
            })}
          `.pipe(Effect.orDie);
        }
        return placed;
      });

      /**
       * What the lines ask to be bought with the order, inside its transaction: each job's
       * board required date, the jobs' board PO (OrderlineBOX's Create Order board section, one
       * PO per supplier as Board to order raises them) and bought-in lines' supplier POs
       * (PCKt001ebp), and the jobs sent for a board decision. The caller checks
       * `purchasing.edit` for what is bought.
       */
      const purchase = Effect.fn("OrderEntry.purchase")(function* (
        lines: ReadonlyArray<NewOrderLineInput>,
        lineIds: ReadonlyArray<number>,
        boardRequiredOn: string | undefined,
      ) {
        const jobs = yield* sql`
          SELECT sales_order_line_id AS "lineId", wo_no AS "woNo" FROM works_orders
          WHERE sales_order_line_id IN ${sql.in(lineIds)} AND status <> 'cancelled'
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
        const jobOf = new Map(jobs.map((j) => [j.lineId, j.woNo]));

        for (const [index, line] of lines.entries()) {
          const on = line.boardRequiredOn ?? boardRequiredOn;
          const woNo = jobOf.get(lineIds[index]!);
          if (on === undefined || woNo === undefined) continue;
          yield* sql`
            UPDATE works_orders SET board_required_on = ${on}::date WHERE wo_no = ${woNo}
          `.pipe(Effect.orDie);
        }

        // Jobs sent to whoever decides where their board comes from, instead of ordered now.
        for (const [index, line] of lines.entries()) {
          if (!line.sendForBoardDecision) continue;
          if (line.orderBoard) {
            return yield* refuse(
              index + 1,
              "ValidationFailed",
              "Order the board now or send it for a board decision, not both",
            );
          }
          const lineJob = jobOf.get(lineIds[index]!);
          if (lineJob === undefined) continue;
          // A kit takes no board itself: the jobs that make its components do.
          const made = yield* sql`
            SELECT ${lineIds[index]!}::int AS "lineId", wo_no AS "woNo" FROM works_orders
            WHERE (wo_no = ${lineJob} OR kit_wo_no = ${lineJob}) AND status <> 'cancelled'
            ORDER BY wo_no
          `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
          for (const { woNo } of made) {
            // On stock board: nothing to decide.
            if ((yield* board.forDecision(woNo)) === null) continue;
            yield* decisions.send({ woNo }).pipe(
              Effect.catchTags({
                NotFound: (e) =>
                  Effect.fail(
                    refuse(index + 1, "InvalidState", `${e.entity} ${e.key} was not found`),
                  ),
                InvalidState: (e) => Effect.fail(refuse(index + 1, "InvalidState", e.message)),
              }),
            );
          }
        }

        const boardJobs = lines.flatMap((line, index) => {
          const woNo = jobOf.get(lineIds[index]!);
          return line.orderBoard && woNo !== undefined ? [{ index, woNo }] : [];
        });
        if (boardJobs.length > 0) {
          const proposals = yield* board.forJobs(boardJobs.map((j) => j.woNo));
          const confirmed: Array<ConfirmedBoardLine> = [];
          // Each of the job's components short of board (a spec's second component has its own
          // sheet); none when bought in, on stock board, a kit, or its board already covered.
          const toOrder = boardJobs.flatMap(({ index, woNo }) =>
            proposals
              .filter((p) => p.worksOrderNo === woNo)
              .map((proposal) => ({
                index,
                woNo,
                proposal,
              })),
          );
          for (const { index, woNo, proposal } of toOrder) {
            // Free sheets of its own size cover it: held for the job, nothing to buy.
            if (proposal.sheets === 0 && proposal.freeSheets > 0) {
              yield* board
                .holdFree({ woNo, component: proposal.component })
                .pipe(
                  Effect.catchTag("NotFound", (e) =>
                    Effect.fail(
                      refuse(index + 1, "InvalidState", `${e.entity} ${e.key} was not found`),
                    ),
                  ),
                );
              continue;
            }
            if (proposal.problem !== null) {
              return yield* refuse(index + 1, "InvalidState", proposal.problem);
            }
            if (proposal.supplierCode === null) {
              return yield* refuse(
                index + 1,
                "InvalidState",
                `No supplier sells ${proposal.grade}: order the board on Board to order`,
              );
            }
            confirmed.push({
              worksOrderNo: woNo,
              component: proposal.component,
              supplierCode: proposal.supplierCode,
              quantity: proposal.sheets,
            });
          }
          if (confirmed.length > 0) {
            yield* board
              .raise({ lines: confirmed })
              .pipe(
                Effect.catchTag("UnknownReference", (e) =>
                  Effect.fail(
                    new ValidationFailed({ message: `"${e.value}" is not a known ${e.field}` }),
                  ),
                ),
              );
          }
        }

        const buying = lines.flatMap((line, index) =>
          line.buy === undefined ? [] : [{ index, buy: line.buy, lineId: lineIds[index]! }],
        );
        if (buying.length > 0) {
          const needs = new Map(
            (yield* queues.boughtInToOrder(buying.map((b) => b.lineId))).map((n) => [
              n.salesOrderLineId,
              n,
            ]),
          );
          const confirmed: Array<ConfirmedBoughtInLine> = [];
          for (const { index, buy, lineId } of buying) {
            const need = needs.get(lineId);
            if (!need) {
              return yield* refuse(
                index + 1,
                "ValidationFailed",
                "Only a bought-in item is bought from a supplier with the order",
              );
            }
            const supplierCode = buy.supplierCode ?? need.suppliers[0]?.supplierCode;
            if (supplierCode === undefined) {
              return yield* refuse(
                index + 1,
                "ValidationFailed",
                `No supplier has a price on file for ${need.partNo}: choose the supplier and price`,
              );
            }
            confirmed.push({
              salesOrderLineId: lineId,
              supplierCode,
              quantity: need.toOrderQty,
              ...(buy.price === undefined ? {} : { price: buy.price }),
            });
          }
          yield* boughtIn
            .raise(confirmed)
            .pipe(
              Effect.catchTag("UnknownReference", (e) =>
                Effect.fail(
                  new ValidationFailed({ message: `"${e.value}" is not a known ${e.field}` }),
                ),
              ),
            );
        }
      });

      const header = (orderNo: number) =>
        sql`
          SELECT customer_code AS "customerCode", status, customer_po AS "customerPo",
                 delivery_address_id AS "deliveryAddressId", order_date::text AS "orderDate",
                 currency_code AS "currencyCode", exchange_rate::float8 AS "exchangeRate"
          FROM sales_orders WHERE order_no = ${orderNo} FOR UPDATE
        `.pipe(
          Effect.flatMap(decodeHeaders),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /** The PO numbers too, when a line's board or goods are bought with the order. */
      const buying = (lines: ReadonlyArray<NewOrderLineInput>) =>
        lines.some((line) => line.orderBoard || line.buy !== undefined)
          ? (["purchase"] as const)
          : [];

      const enter = Effect.fn("OrderEntry.enter")(function* (input: EnterSalesOrderInput) {
        const orderNo = yield* Effect.gen(function* () {
          const { lines, charges, boardRequiredOn, ...head } = input;
          yield* holdNumbers(sql, "sales_order", "job", ...buying(lines));
          const orderNo = yield* orders.openOrder(head);
          const order = (yield* header(orderNo))!;
          const lineIds = yield* place({ ...order, orderNo }, lines, charges ?? []);
          yield* purchase(lines, lineIds, boardRequiredOn);
          return orderNo;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* orders.get(orderNo).pipe(Effect.orDie);
      });

      const addLines = Effect.fn("OrderEntry.addLines")(function* (input: AddSalesOrderLinesInput) {
        yield* Effect.gen(function* () {
          yield* holdNumbers(sql, "job", ...buying(input.lines));
          if (input.repriceOtherLines) yield* amendments.lockOrderLines(input.orderNo);
          const order = yield* header(input.orderNo);
          const key = String(input.orderNo);
          if (!order) return yield* new NotFound({ entity: "SalesOrder", key });
          if (order.status !== "open") {
            return yield* orderNotOpen(
              { orderNo: input.orderNo, status: order.status },
              "nothing can be added to it",
            );
          }
          const before = yield* onOrder(input.orderNo);
          const lineIds = yield* place(
            { ...order, orderNo: input.orderNo },
            input.lines,
            input.charges ?? [],
          );
          if (input.repriceOtherLines) {
            const after = yield* onOrder(input.orderNo);
            for (const [item, { partId, quantity }] of before) {
              yield* amendments.repriceOthers({
                orderNo: input.orderNo,
                partId,
                from: quantity,
                to: after.get(item)?.quantity ?? quantity,
                except: lineIds,
              });
            }
          }
          yield* purchase(input.lines, lineIds, undefined);
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* orders.get(input.orderNo).pipe(Effect.orDie);
      });

      return OrderEntry.of({ items, preview, enter, addLines });
    }),
  );
}
