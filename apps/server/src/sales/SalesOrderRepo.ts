import {
  type AddOrderLineInput,
  AlreadyExists,
  type CreateOrderFromSpecInput,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  type ListOrderLinesInput,
  type ListSalesOrdersInput,
  NotFound,
  SalesOrder,
  SalesOrderCharge,
  SalesOrderLine,
  SalesOrderLineCreated,
  SalesOrderSummary,
  type SalesOrderType,
  type SetOrderChargesInput,
  type UnknownReference,
  type UpdateOrderLineInput,
  type UpdateSalesOrderInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { JobFactory } from "../production/JobFactory.ts";
import { actorId } from "../shared/Actor.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { References } from "../shared/References.ts";
import { Sequences } from "../shared/Sequences.ts";

/**
 * Value of a sales order line `l`: the same `priced_value` rule the invoice uses, so a lot
 * price is a fixed sum on both (docs/orderline-departures.md, "Lot prices").
 */
const LINE_VALUE = `round(priced_value(l.quantity, l.price, l.price_unit_code), 2)`;

const LINE_COLUMNS = `
  l.id, l.order_no AS "orderNo", l.line_no AS "lineNo", so.customer_code AS "customerCode",
  l.part_id AS "partId", p.part_no AS "partNo", s.spec_no AS "specNo",
  v.version_no AS "versionNo", l.description, l.order_type AS "orderType",
  l.quantity::float8 AS quantity, l.price::float8 AS price,
  l.price_unit_code AS "priceUnitCode", l.cost_price::float8 AS "costPrice",
  ${LINE_VALUE}::float8 AS "lineValue", l.due_on::text AS "dueOn", l.plan_on::text AS "planOn",
  so.order_date::text AS "orderDate", l.customer_po AS "customerPo",
  l.delivery_ref AS "deliveryRef", l.despatched_qty::float8 AS "despatchedQty",
  (CASE WHEN l.status = 'open' THEN greatest(l.quantity - l.despatched_qty, 0) ELSE 0 END)::float8
    AS "outstandingQty",
  l.status, (SELECT w.wo_no FROM works_orders w WHERE w.sales_order_line_id = l.id)
    AS "worksOrderNo",
  l.created_at AS "createdAt"`;

const LINE_FROM = `
  sales_order_lines l
  JOIN sales_orders so ON so.order_no = l.order_no
  JOIN parts p ON p.id = l.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN specs s ON s.id = v.spec_id`;

const decodeLines = Schema.decodeUnknownEffect(Schema.Array(SalesOrderLine));
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(SalesOrderSummary));
const decodeCharges = Schema.decodeUnknownEffect(Schema.Array(SalesOrderCharge));
const decodeOrder = Schema.decodeUnknownEffect(SalesOrder);
const decodeJsonLines = decodeJsonRows(SalesOrderLine);
const decodeJsonCharges = decodeJsonRows(SalesOrderCharge);
const decodeCreated = Schema.decodeUnknownEffect(SalesOrderLineCreated);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.Number) })),
);

const SpecVersionRow = Schema.Struct({
  specVersionId: Schema.Int,
  specNo: Schema.Int,
  versionNo: Schema.Int,
  status: Schema.String,
  customerCode: Schema.String,
  description: Schema.String,
  boughtIn: Schema.Boolean,
  priceUnitCode: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  customerRef: Schema.String,
});
const decodeSpecVersions = Schema.decodeUnknownEffect(Schema.Array(SpecVersionRow));

const CustomerRow = Schema.Struct({
  code: Schema.String,
  accountType: Schema.String,
  creditStatus: Schema.String,
  currencyCode: Schema.String,
});
const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(CustomerRow));

const OrderHeaderRow = Schema.Struct({
  orderNo: Schema.Int,
  customerCode: Schema.String,
  status: Schema.String,
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(OrderHeaderRow));

const PartRow = Schema.Struct({
  id: Schema.Int,
  kind: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  specVersionId: Schema.NullOr(Schema.Int),
  description: Schema.String,
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));

const LineLockRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  partId: Schema.Int,
  specVersionId: Schema.NullOr(Schema.Int),
  woNo: Schema.NullOr(Schema.Int),
  woStatus: Schema.NullOr(Schema.String),
  bookings: Schema.Number,
  issues: Schema.Number,
});
const decodeLineLocks = Schema.decodeUnknownEffect(Schema.Array(LineLockRow));

/** An order holds lines 1..99: works orders are numbered order x 100 + line. */
const MAX_LINES = 99;

const listLimit = (limit: number | undefined) => Math.min(limit ?? 100, 500);

/** Spec version statuses that can be ordered. */
const ORDERABLE = new Set(["approved", "live"]);

interface NewLine {
  readonly orderNo: number;
  readonly customerCode: string;
  readonly partId: number;
  readonly specVersionId: number;
  readonly orderType: SalesOrderType;
  readonly description: string;
  readonly quantity: number;
  readonly price: number;
  readonly priceUnitCode: string;
  readonly costPrice: number;
  readonly dueOn: IsoDate;
  readonly planOn: IsoDate | null;
  readonly customerPo: string;
  readonly deliveryRef: string;
}

/**
 * Sales orders and their lines and charges. Converting a quote (`createFromSpec`) and adding
 * a repeat line (`addLine`) price the line, create the part and customer price on the first
 * order, and raise the works order, all in one transaction.
 */
export class SalesOrderRepo extends Context.Service<
  SalesOrderRepo,
  {
    readonly list: (input: ListSalesOrdersInput) => Effect.Effect<ReadonlyArray<SalesOrderSummary>>;
    readonly listLines: (
      input: ListOrderLinesInput,
    ) => Effect.Effect<ReadonlyArray<SalesOrderLine>>;
    readonly get: (orderNo: number) => Effect.Effect<SalesOrder, NotFound>;
    readonly createFromSpec: (
      input: CreateOrderFromSpecInput,
    ) => Effect.Effect<
      SalesOrderLineCreated,
      NotFound | InvalidState | ValidationFailed | UnknownReference | AlreadyExists,
      CurrentUser
    >;
    readonly addLine: (
      input: AddOrderLineInput,
    ) => Effect.Effect<
      SalesOrderLineCreated,
      NotFound | InvalidState | ValidationFailed | UnknownReference | AlreadyExists,
      CurrentUser
    >;
    readonly updateOrder: (
      input: UpdateSalesOrderInput,
    ) => Effect.Effect<SalesOrder, NotFound | InvalidState | ValidationFailed>;
    readonly updateLine: (
      input: UpdateOrderLineInput,
    ) => Effect.Effect<SalesOrderLine, NotFound | InvalidState | ValidationFailed>;
    readonly cancelLine: (lineId: number) => Effect.Effect<SalesOrderLine, NotFound | InvalidState>;
    readonly setCharges: (
      input: SetOrderChargesInput,
    ) => Effect.Effect<ReadonlyArray<SalesOrderCharge>, NotFound | InvalidState>;
  }
>()("rl-one/sales/SalesOrderRepo") {
  static readonly layer = Layer.effect(
    SalesOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const jobs = yield* JobFactory;

      // ---- reads ---------------------------------------------------------------------

      const line = (id: number) =>
        sql`SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)} WHERE l.id = ${id}`.pipe(
          Effect.flatMap(decodeLines),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const CHARGE_SELECT = `
        SELECT ch.id, ch.description, ch.value::float8 AS value, ch.recurring, ch.invoiced
        FROM sales_order_charges ch`;

      /** The order with its lines and charges, in one statement. */
      const get = Effect.fn("SalesOrderRepo.get")(function* (orderNo: number) {
        const [row] = yield* sql`
          SELECT h.order_no AS "orderNo", h.customer_code AS "customerCode",
                 c.name AS "customerName", c.cash_account AS "customerCashAccount",
                 h.order_date::text AS "orderDate",
                 h.customer_po AS "customerPo", h.delivery_address_id AS "deliveryAddressId",
                 h.special_instructions AS "specialInstructions", h.status,
                 h.created_at AS "createdAt", h.updated_at AS "updatedAt",
                 h.ack_sent_at AS "ackSentAt",
                 coalesce(nullif(u.name, ''), u.email) AS "ackSentBy",
                 ${sql.literal(
                   jsonRows(
                     `SELECT ${LINE_COLUMNS} FROM ${LINE_FROM} WHERE l.order_no = h.order_no`,
                     `x."lineNo"`,
                   ),
                 )} AS lines,
                 ${sql.literal(
                   jsonRows(`${CHARGE_SELECT} WHERE ch.order_no = h.order_no`, "x.id"),
                 )} AS charges
          FROM sales_orders h JOIN customers c ON c.code = h.customer_code
          LEFT JOIN auth_user u ON u.id = h.ack_sent_by
          WHERE h.order_no = ${orderNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        const lines = yield* decodeJsonLines(row.lines);
        const charges = yield* decodeJsonCharges(row.charges);
        return yield* decodeOrder({ ...row, lines, charges }).pipe(Effect.orDie);
      });

      /**
       * A page of orders with their line totals. The page is cut first, so the lines are
       * read (one index scan) only for the orders returned.
       */
      const list = Effect.fn("SalesOrderRepo.list")(function* (input: ListSalesOrdersInput) {
        const where = [];
        if (input.customerCode !== undefined) {
          where.push(sql`so.customer_code = ${input.customerCode}`);
        }
        if (input.status !== undefined) where.push(sql`so.status = ${input.status}`);
        if (input.fromDate !== undefined) where.push(sql`so.order_date >= ${input.fromDate}::date`);
        if (input.toDate !== undefined) where.push(sql`so.order_date <= ${input.toDate}::date`);
        const rows = yield* sql`
          SELECT so.order_no AS "orderNo", so.customer_code AS "customerCode",
                 c.name AS "customerName", so.order_date::text AS "orderDate",
                 so.customer_po AS "customerPo", so.status,
                 t.line_count AS "lineCount", t.order_value AS "orderValue",
                 t.outstanding_value AS "outstandingValue", t.next_due_on AS "nextDueOn",
                 so.created_at AS "createdAt"
          FROM (
            SELECT so.* FROM sales_orders so
            WHERE ${sql.and(where)}
            ORDER BY so.order_date DESC, so.order_no DESC
            LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}
          ) so
          JOIN customers c ON c.code = so.customer_code
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS line_count,
                   coalesce(sum(${sql.literal(LINE_VALUE)})
                              FILTER (WHERE l.status <> 'cancelled'), 0)::float8 AS order_value,
                   coalesce(sum(CASE WHEN l.quantity > 0
                                     THEN ${sql.literal(LINE_VALUE)}
                                          * greatest(l.quantity - l.despatched_qty, 0) / l.quantity
                                     ELSE 0 END)
                              FILTER (WHERE l.status = 'open'), 0)::float8 AS outstanding_value,
                   (min(l.due_on) FILTER (WHERE l.status = 'open'))::text AS next_due_on
            FROM sales_order_lines l WHERE l.order_no = so.order_no
          ) t
          ORDER BY so.order_date DESC, so.order_no DESC
        `.pipe(Effect.orDie);
        return yield* decodeSummaries(rows).pipe(Effect.orDie);
      });

      const listLines = Effect.fn("SalesOrderRepo.listLines")(function* (
        input: ListOrderLinesInput,
      ) {
        const where = [];
        if (input.customerCode !== undefined) {
          where.push(sql`so.customer_code = ${input.customerCode}`);
        }
        if (input.partId !== undefined) where.push(sql`l.part_id = ${input.partId}`);
        if (input.specNo !== undefined) where.push(sql`s.spec_no = ${input.specNo}`);
        if (input.status !== undefined) where.push(sql`l.status = ${input.status}`);
        if (input.outstandingOnly) {
          where.push(sql`l.status = 'open' AND l.quantity > l.despatched_qty`);
        }
        if (input.dueFrom !== undefined) where.push(sql`l.due_on >= ${input.dueFrom}::date`);
        if (input.dueTo !== undefined) where.push(sql`l.due_on <= ${input.dueTo}::date`);
        if (input.orderedFrom !== undefined) {
          where.push(sql`so.order_date >= ${input.orderedFrom}::date`);
        }
        if (input.orderedTo !== undefined) {
          where.push(sql`so.order_date <= ${input.orderedTo}::date`);
        }
        return yield* sql`
          SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)}
          WHERE ${sql.and(where)}
          ORDER BY l.due_on, l.order_no, l.line_no
          LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
      });

      const chargesOf = (orderNo: number) =>
        sql`${sql.literal(CHARGE_SELECT)} WHERE ch.order_no = ${orderNo} ORDER BY ch.id`.pipe(
          Effect.flatMap(decodeCharges),
          Effect.orDie,
        );

      // ---- write helpers -------------------------------------------------------------

      const customerCanOrder = Effect.fn("SalesOrderRepo.customerCanOrder")(function* (
        code: string,
      ) {
        const rows = yield* sql`
          SELECT code, account_type AS "accountType", credit_status AS "creditStatus",
                 currency_code AS "currencyCode"
          FROM customers WHERE code = ${code}
        `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
        const [customer] = rows;
        if (!customer) return yield* new NotFound({ entity: "Customer", key: code });
        if (customer.accountType === "prospect") {
          return yield* new InvalidState({
            entity: "Customer",
            key: code,
            message: "a prospect cannot order; convert it to a customer first",
          });
        }
        if (customer.creditStatus === "on_stop") {
          return yield* new InvalidState({
            entity: "Customer",
            key: code,
            message: "the account is on stop",
          });
        }
        return customer;
      });

      /** Lock an order header for a write. */
      const lockOrder = Effect.fn("SalesOrderRepo.lockOrder")(function* (orderNo: number) {
        const rows = yield* sql`
          SELECT order_no AS "orderNo", customer_code AS "customerCode", status
          FROM sales_orders WHERE order_no = ${orderNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        return row;
      });

      const requireOpenOrder = (order: { orderNo: number; status: string }) =>
        order.status === "open"
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "SalesOrder",
                key: String(order.orderNo),
                message: `order is ${order.status}`,
              }),
            );

      const checkDeliveryAddress = Effect.fn("SalesOrderRepo.checkDeliveryAddress")(function* (
        id: number,
        customerCode: string,
      ) {
        const rows = yield* sql<{ customerCode: string }>`
          SELECT customer_code AS "customerCode" FROM delivery_addresses WHERE id = ${id}
        `.pipe(Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "DeliveryAddress", key: String(id) });
        if (row.customerCode !== customerCode) {
          return yield* new ValidationFailed({
            message: `delivery address ${id} belongs to another customer`,
          });
        }
      });

      /** Cost per each from the matching or nearest lower quantity break; 0 if unknown. */
      const costFromBreaks = (specVersionId: number, quantity: number) =>
        sql`
          SELECT (total_cost_per_1000 / 1000)::float8 AS value FROM spec_qty_breaks
          WHERE spec_version_id = ${specVersionId} AND quantity <= ${quantity}
          ORDER BY quantity DESC LIMIT 1
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? 0),
          Effect.orDie,
        );

      const priceFromBreak = (specVersionId: number, quantity: number) =>
        sql`
          SELECT price_each::float8 AS value FROM spec_qty_breaks
          WHERE spec_version_id = ${specVersionId} AND quantity = ${quantity}
            AND price_each IS NOT NULL
          ORDER BY seq LIMIT 1
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? null),
          Effect.orDie,
        );

      /** The customer's band price for a part: the highest band starting at or below qty. */
      const priceFromBands = (customerCode: string, partId: number, quantity: number) =>
        sql`
          SELECT b.price_each::float8 AS value
          FROM customer_prices cp
          JOIN customer_price_bands b ON b.customer_price_id = cp.id
          WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${partId} AND cp.live
            AND b.from_qty <= ${quantity}
          ORDER BY b.from_qty DESC, cp.id LIMIT 1
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? null),
          Effect.orDie,
        );

      const refuseDuplicatePart = Effect.fn("SalesOrderRepo.refuseDuplicatePart")(function* (
        orderNo: number,
        partId: number,
      ) {
        const rows = yield* sql`
          SELECT l.id FROM sales_order_lines l
          WHERE l.order_no = ${orderNo} AND l.part_id = ${partId} AND l.status <> 'cancelled'
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (rows.length > 0) {
          return yield* new AlreadyExists({
            entity: "SalesOrderLine",
            key: `${orderNo}: part ${partId} is already on the order`,
          });
        }
      });

      /** Insert a line on a locked open order and raise its works order. */
      const insertLine = Effect.fn("SalesOrderRepo.insertLine")(function* (input: NewLine) {
        const next = yield* sql`
          SELECT coalesce(max(line_no), 0) + 1 AS value FROM sales_order_lines
          WHERE order_no = ${input.orderNo}
        `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
        const lineNo = next[0]?.value ?? 1;
        if (lineNo > MAX_LINES) {
          return yield* new ValidationFailed({
            message: `an order holds at most ${MAX_LINES} lines`,
          });
        }
        const inserted = yield* sql`
          INSERT INTO sales_order_lines ${sql.insert({
            order_no: input.orderNo,
            line_no: lineNo,
            part_id: input.partId,
            description: input.description,
            order_type: input.orderType,
            quantity: input.quantity,
            price: input.price,
            price_unit_code: input.priceUnitCode,
            cost_price: input.costPrice,
            due_on: input.dueOn,
            plan_on: input.planOn,
            customer_po: input.customerPo,
            delivery_ref: input.deliveryRef,
            created_by: yield* actorId,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const lineId = inserted[0]!.id;
        if (input.orderType === "sales_and_works" || input.orderType === "works_only") {
          // One numbering rule for every job: order x 100 + line
          // (docs/orderline-departures.md, "Job numbers").
          yield* jobs.create({
            woNo: input.orderNo * 100 + lineNo,
            salesOrderLineId: lineId,
            partId: input.partId,
            quantity: input.quantity,
            dueOn: input.dueOn,
          });
        }
        yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${input.orderNo}`.pipe(
          Effect.orDie,
        );
        return lineId;
      });

      const created = Effect.fn("SalesOrderRepo.created")(function* (
        orderNo: number,
        lineId: number,
      ) {
        const order = yield* Effect.orDie(get(orderNo));
        const newLine = order.lines.find((l) => l.id === lineId)!;
        return yield* decodeCreated({ order, line: newLine }).pipe(Effect.orDie);
      });

      // ---- writes --------------------------------------------------------------------

      const createFromSpec = Effect.fn("SalesOrderRepo.createFromSpec")(function* (
        input: CreateOrderFromSpecInput,
      ) {
        const result = yield* Effect.gen(function* () {
          const versions = yield* sql`
            SELECT v.id AS "specVersionId", s.spec_no AS "specNo", v.version_no AS "versionNo",
                   v.status, s.customer_code AS "customerCode", v.description,
                   v.bought_in AS "boughtIn", v.price_unit_code AS "priceUnitCode",
                   v.delivery_address_id AS "deliveryAddressId", v.customer_ref AS "customerRef"
            FROM specs s
            JOIN spec_versions v ON v.spec_id = s.id
              AND v.version_no = coalesce(${input.versionNo ?? null}::int, s.latest_version)
            WHERE s.spec_no = ${input.specNo}
            FOR UPDATE OF v
          `.pipe(Effect.flatMap(decodeSpecVersions), Effect.orDie);
          const [spec] = versions;
          const specKey =
            input.versionNo === undefined
              ? String(input.specNo)
              : `${input.specNo}.${String(input.versionNo).padStart(3, "0")}`;
          if (!spec) return yield* new NotFound({ entity: "Spec", key: specKey });
          if (!ORDERABLE.has(spec.status)) {
            return yield* new InvalidState({
              entity: "SpecVersion",
              key: `${spec.specNo}.${String(spec.versionNo).padStart(3, "0")}`,
              message: `spec is ${spec.status}; only an approved or live spec can be ordered`,
            });
          }
          const customer = yield* customerCanOrder(spec.customerCode);
          yield* references.check("priceUnitCode", "unit", input.priceUnitCode);

          // The order: an existing open one of this customer, or a new one.
          let orderNo: number;
          if (input.orderNo !== undefined) {
            const order = yield* lockOrder(input.orderNo);
            yield* requireOpenOrder(order);
            if (order.customerCode !== customer.code) {
              return yield* new ValidationFailed({
                message: `order ${order.orderNo} belongs to another customer`,
              });
            }
            orderNo = order.orderNo;
          } else {
            const deliveryAddressId = input.deliveryAddressId ?? spec.deliveryAddressId;
            if (input.deliveryAddressId !== undefined) {
              yield* checkDeliveryAddress(input.deliveryAddressId, customer.code);
            }
            orderNo = yield* sequences.next("sales_order");
            yield* sql`
              INSERT INTO sales_orders ${sql.insert({
                order_no: orderNo,
                customer_code: customer.code,
                customer_po: input.customerPo ?? "",
                delivery_address_id: deliveryAddressId,
                special_instructions: input.specialInstructions ?? "",
                created_by: yield* actorId,
                ...(input.orderDate === undefined ? {} : { order_date: input.orderDate }),
              })}
            `.pipe(Effect.orDie);
          }

          // The finished part for this spec version, created with its first order.
          const parts = yield* sql`
            SELECT id FROM parts WHERE spec_version_id = ${spec.specVersionId}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const partId =
            parts[0]?.id ??
            (yield* sql`
              INSERT INTO parts ${sql.insert({
                part_no: `${spec.specNo}.${String(spec.versionNo).padStart(3, "0")}`,
                kind: "finished",
                description: spec.description,
                spec_version_id: spec.specVersionId,
                customer_code: customer.code,
              })}
              RETURNING id
            `.pipe(
              Effect.flatMap(decodeIds),
              Effect.map((rows) => rows[0]!.id),
              Effect.orDie,
            ));
          if (input.orderNo !== undefined) yield* refuseDuplicatePart(orderNo, partId);

          const price =
            input.price ??
            (yield* priceFromBreak(spec.specVersionId, input.quantity)) ??
            (yield* priceFromBands(customer.code, partId, input.quantity));
          if (price === null) {
            return yield* new ValidationFailed({
              message: `price required: no quoted break or customer price for ${input.quantity}`,
            });
          }
          const costPrice = yield* costFromBreaks(spec.specVersionId, input.quantity);

          // The customer's price list for the part starts at the first order's price.
          const prices = yield* sql`
            SELECT id FROM customer_prices
            WHERE customer_code = ${customer.code} AND part_id = ${partId}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (prices.length === 0) {
            const priceId = yield* sql`
              INSERT INTO customer_prices ${sql.insert({
                customer_code: customer.code,
                part_id: partId,
                customer_part_no: spec.customerRef,
                description: spec.description,
                currency_code: customer.currencyCode,
              })}
              RETURNING id
            `.pipe(
              Effect.flatMap(decodeIds),
              Effect.map((rows) => rows[0]!.id),
              Effect.orDie,
            );
            yield* sql`
              INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
              VALUES (${priceId}, 0, ${price})
            `.pipe(Effect.orDie);
            yield* sql`
              INSERT INTO customer_price_history (customer_price_id, from_qty, old_price,
                                                  new_price, reason, created_by)
              VALUES (${priceId}, 0, NULL, ${price}, 'first order', ${yield* actorId})
            `.pipe(Effect.orDie);
          }

          if (spec.status === "approved") {
            yield* sql`
              UPDATE spec_versions SET status = 'live', updated_at = now()
              WHERE id = ${spec.specVersionId}
            `.pipe(Effect.orDie);
          }

          const orderType: SalesOrderType = spec.boughtIn
            ? "bought_in"
            : (input.orderType ?? "sales_and_works");
          const lineId = yield* insertLine({
            orderNo,
            customerCode: customer.code,
            partId,
            specVersionId: spec.specVersionId,
            orderType,
            description: input.description ?? spec.description,
            quantity: input.quantity,
            price,
            priceUnitCode: input.priceUnitCode ?? spec.priceUnitCode,
            costPrice,
            dueOn: input.dueOn,
            planOn: input.planOn ?? (orderType === "sales_only" ? null : input.dueOn),
            customerPo: input.customerPo ?? "",
            deliveryRef: input.deliveryRef ?? "",
          });
          return { orderNo, lineId };
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* created(result.orderNo, result.lineId);
      });

      const addLine = Effect.fn("SalesOrderRepo.addLine")(function* (input: AddOrderLineInput) {
        const lineId = yield* Effect.gen(function* () {
          const order = yield* lockOrder(input.orderNo);
          yield* requireOpenOrder(order);
          yield* customerCanOrder(order.customerCode);
          const parts = yield* sql`
            SELECT id, kind, customer_code AS "customerCode",
                   spec_version_id AS "specVersionId", description
            FROM parts WHERE id = ${input.partId}
          `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
          const [part] = parts;
          if (!part) return yield* new NotFound({ entity: "Part", key: String(input.partId) });
          if (
            part.kind !== "finished" ||
            part.specVersionId === null ||
            part.customerCode !== order.customerCode
          ) {
            return yield* new ValidationFailed({
              message: "a repeat order needs a finished part of the order's customer",
            });
          }
          const versions = yield* sql`
            SELECT v.id AS "specVersionId", s.spec_no AS "specNo", v.version_no AS "versionNo",
                   v.status, s.customer_code AS "customerCode", v.description,
                   v.bought_in AS "boughtIn", v.price_unit_code AS "priceUnitCode",
                   v.delivery_address_id AS "deliveryAddressId", v.customer_ref AS "customerRef"
            FROM spec_versions v JOIN specs s ON s.id = v.spec_id
            WHERE v.id = ${part.specVersionId}
            FOR UPDATE OF v
          `.pipe(Effect.flatMap(decodeSpecVersions), Effect.orDie);
          const spec = versions[0]!;
          if (!ORDERABLE.has(spec.status)) {
            return yield* new InvalidState({
              entity: "SpecVersion",
              key: `${spec.specNo}.${String(spec.versionNo).padStart(3, "0")}`,
              message: `spec is ${spec.status}; only an approved or live spec can be ordered`,
            });
          }
          yield* refuseDuplicatePart(order.orderNo, part.id);
          const price =
            input.price ?? (yield* priceFromBands(order.customerCode, part.id, input.quantity));
          if (price === null) {
            return yield* new ValidationFailed({
              message: `price required: the customer has no price for ${input.quantity}`,
            });
          }
          if (spec.status === "approved") {
            yield* sql`
              UPDATE spec_versions SET status = 'live', updated_at = now()
              WHERE id = ${spec.specVersionId}
            `.pipe(Effect.orDie);
          }
          const orderType: SalesOrderType = spec.boughtIn
            ? "bought_in"
            : input.createWorksOrder
              ? "sales_and_works"
              : "sales_only";
          return yield* insertLine({
            orderNo: order.orderNo,
            customerCode: order.customerCode,
            partId: part.id,
            specVersionId: spec.specVersionId,
            orderType,
            description: input.description ?? (part.description || spec.description),
            quantity: input.quantity,
            price,
            priceUnitCode: spec.priceUnitCode,
            costPrice: yield* costFromBreaks(spec.specVersionId, input.quantity),
            dueOn: input.dueOn,
            planOn: input.planOn ?? (orderType === "sales_only" ? null : input.dueOn),
            customerPo: input.customerPo ?? "",
            deliveryRef: input.deliveryRef ?? "",
          });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* created(input.orderNo, lineId);
      });

      const updateOrder = Effect.fn("SalesOrderRepo.updateOrder")(function* (
        input: UpdateSalesOrderInput,
      ) {
        yield* Effect.gen(function* () {
          const order = yield* lockOrder(input.orderNo);
          if (order.status === "cancelled") yield* requireOpenOrder(order);
          const patch: Record<string, unknown> = {};
          if (input.customerPo !== undefined) patch.customer_po = input.customerPo;
          if (input.specialInstructions !== undefined) {
            patch.special_instructions = input.specialInstructions;
          }
          if (input.deliveryAddressId !== undefined) {
            if (input.deliveryAddressId !== null) {
              yield* checkDeliveryAddress(input.deliveryAddressId, order.customerCode);
            }
            patch.delivery_address_id = input.deliveryAddressId;
          }
          if (Object.keys(patch).length === 0) return;
          yield* sql`
            UPDATE sales_orders SET ${sql.update(patch)}, updated_at = now()
            WHERE order_no = ${order.orderNo}
          `;
          if (input.customerPo !== undefined) {
            yield* sql`
              UPDATE sales_order_lines SET customer_po = ${input.customerPo}
              WHERE order_no = ${order.orderNo} AND status = 'open'
            `;
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.orderNo));
      });

      const lockLine = Effect.fn("SalesOrderRepo.lockLine")(function* (lineId: number) {
        const rows = yield* sql`
          SELECT l.id, l.order_no AS "orderNo", l.status, l.quantity::float8 AS quantity,
                 l.despatched_qty::float8 AS "despatchedQty", l.part_id AS "partId",
                 p.spec_version_id AS "specVersionId", w.wo_no AS "woNo", w.status AS "woStatus",
                 (SELECT count(*) FROM production_bookings b
                  JOIN job_operations o ON o.id = b.job_operation_id
                  WHERE o.wo_no = w.wo_no)::float8 AS bookings,
                 (SELECT count(*) FROM material_issues i WHERE i.wo_no = w.wo_no)::float8 AS issues
          FROM sales_order_lines l
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN works_orders w ON w.sales_order_line_id = l.id
          WHERE l.id = ${lineId}
          FOR UPDATE OF l
        `.pipe(Effect.flatMap(decodeLineLocks), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "SalesOrderLine", key: String(lineId) });
        return row;
      });

      const lineState = (id: number, message: string) =>
        new InvalidState({ entity: "SalesOrderLine", key: String(id), message });

      const updateLine = Effect.fn("SalesOrderRepo.updateLine")(function* (
        input: UpdateOrderLineInput,
      ) {
        yield* Effect.gen(function* () {
          const current = yield* lockLine(input.lineId);
          if (current.status !== "open") {
            return yield* lineState(current.id, `line is ${current.status}`);
          }
          if (input.quantity !== undefined && input.quantity < current.despatchedQty) {
            return yield* new ValidationFailed({
              message: `quantity cannot go below the ${current.despatchedQty} despatched`,
            });
          }
          const patch: Record<string, unknown> = {};
          if (input.quantity !== undefined) {
            patch.quantity = input.quantity;
            if (current.specVersionId !== null) {
              patch.cost_price = yield* costFromBreaks(current.specVersionId, input.quantity);
            }
          }
          if (input.price !== undefined) patch.price = input.price;
          if (input.dueOn !== undefined) patch.due_on = input.dueOn;
          if (input.planOn !== undefined) patch.plan_on = input.planOn;
          if (input.customerPo !== undefined) patch.customer_po = input.customerPo;
          if (input.deliveryRef !== undefined) patch.delivery_ref = input.deliveryRef;
          if (input.description !== undefined) patch.description = input.description;
          if (Object.keys(patch).length === 0) return;
          yield* sql`UPDATE sales_order_lines SET ${sql.update(patch)} WHERE id = ${current.id}`;

          // Quantity and due date flow to a works order nobody has booked against yet.
          const flows = input.quantity !== undefined || input.dueOn !== undefined;
          if (
            flows &&
            current.woNo !== null &&
            (current.woStatus === "open" || current.woStatus === "in_progress") &&
            current.bookings === 0
          ) {
            const woPatch: Record<string, unknown> = {};
            if (input.quantity !== undefined) woPatch.quantity = input.quantity;
            if (input.dueOn !== undefined) woPatch.due_on = input.dueOn;
            yield* sql`UPDATE works_orders SET ${sql.update(woPatch)} WHERE wo_no = ${current.woNo}`;
            if (input.quantity !== undefined) {
              yield* sql`
                UPDATE job_operations SET planned_qty = ${input.quantity}
                WHERE wo_no = ${current.woNo}
              `;
            }
          }
          yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${current.orderNo}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* line(input.lineId);
      });

      const cancelLine = Effect.fn("SalesOrderRepo.cancelLine")(function* (lineId: number) {
        yield* Effect.gen(function* () {
          const current = yield* lockLine(lineId);
          if (current.status !== "open") {
            return yield* lineState(current.id, `line is ${current.status}`);
          }
          if (current.despatchedQty > 0) {
            return yield* lineState(current.id, "part of the line has been despatched");
          }
          if (current.bookings > 0 || current.issues > 0) {
            return yield* lineState(
              current.id,
              `works order ${current.woNo} has bookings or material issued`,
            );
          }
          yield* sql`UPDATE sales_order_lines SET status = 'cancelled' WHERE id = ${current.id}`;
          if (current.woNo !== null && current.woStatus !== "complete") {
            yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${current.woNo}`;
          }
          // The order closes once no line is open.
          yield* sql`
            UPDATE sales_orders so
            SET status = CASE WHEN EXISTS (SELECT 1 FROM sales_order_lines l
                                           WHERE l.order_no = so.order_no
                                             AND l.status = 'complete')
                              THEN 'complete' ELSE 'cancelled' END,
                updated_at = now()
            WHERE so.order_no = ${current.orderNo}
              AND NOT EXISTS (SELECT 1 FROM sales_order_lines l
                              WHERE l.order_no = so.order_no AND l.status = 'open')
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* line(lineId);
      });

      const setCharges = Effect.fn("SalesOrderRepo.setCharges")(function* (
        input: SetOrderChargesInput,
      ) {
        yield* Effect.gen(function* () {
          const order = yield* lockOrder(input.orderNo);
          if (order.status === "cancelled") yield* requireOpenOrder(order);
          yield* sql`DELETE FROM sales_order_charges WHERE order_no = ${order.orderNo} AND NOT invoiced`;
          for (const charge of input.charges) {
            yield* sql`
              INSERT INTO sales_order_charges ${sql.insert({
                order_no: order.orderNo,
                description: charge.description,
                value: charge.value,
                recurring: charge.recurring ?? false,
              })}
            `;
          }
          yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${order.orderNo}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* chargesOf(input.orderNo);
      });

      return SalesOrderRepo.of({
        list,
        listLines,
        get,
        createFromSpec,
        addLine,
        updateOrder,
        updateLine,
        cancelLine,
        setCharges,
      });
    }),
  );
}
