import {
  type AddOrderLineInput,
  AlreadyExists,
  BelowMinimumOrderValue,
  type CreateOrderFromSpecInput,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  type ListOrderLinesInput,
  type ListSalesOrdersInput,
  NotFound,
  type PriceSource,
  type RollBackOrderLinePricesInput,
  SalesOrder,
  SalesOrderCharge,
  SalesOrderLine,
  SalesOrderLineAmendment,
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
import { KitJobs } from "../production/KitJobs.ts";
import { actorId } from "../shared/Actor.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { References } from "../shared/References.ts";
import { Sequences } from "../shared/Sequences.ts";
import { OrderLineAmendments } from "./OrderLineAmendments.ts";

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
  l.price_source AS "priceSource", l.price_increase_id AS "priceIncreaseId",
  (SELECT pi.name FROM price_increases pi WHERE pi.id = l.price_increase_id) AS "priceIncreaseName",
  l.pre_increase_price::float8 AS "preIncreasePrice",
  l.rolled_back_at AS "rolledBackAt",
  (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u WHERE u.id = l.rolled_back_by)
    AS "rolledBackBy",
  l.rollback_reason AS "rollbackReason",
  (SELECT pi.name FROM price_increases pi WHERE pi.id = l.rolled_back_increase_id)
    AS "rolledBackIncreaseName",
  l.rolled_back_from::float8 AS "rolledBackFrom",
  l.below_min_order_value::float8 AS "belowMinOrderValue",
  (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u WHERE u.id = l.below_min_accepted_by)
    AS "belowMinAcceptedBy",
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
const decodeJsonAmendments = decodeJsonRows(SalesOrderLineAmendment);

/** An order's line amendments, for `sales_orders h`, newest first. */
const AMENDMENTS = jsonRows(
  `SELECT a.id, a.sales_order_line_id AS "lineId", l.line_no AS "lineNo",
          a.amended_at AS "amendedAt", coalesce(nullif(u.name, ''), u.email) AS "amendedBy",
          a.old_quantity::float8 AS "oldQuantity", a.new_quantity::float8 AS "newQuantity",
          a.old_due_on::text AS "oldDueOn", a.new_due_on::text AS "newDueOn",
          a.old_price::float8 AS "oldPrice", a.new_price::float8 AS "newPrice",
          l.price_unit_code AS "priceUnitCode", a.price_option AS "priceOption",
          a.old_cost_price::float8 AS "oldCostPrice", a.new_cost_price::float8 AS "newCostPrice",
          a.wo_no AS "worksOrderNo",
          a.job_quantity_from::float8 AS "jobQuantityFrom",
          a.job_quantity_to::float8 AS "jobQuantityTo",
          a.job_due_from::text AS "jobDueFrom", a.job_due_to::text AS "jobDueTo", a.note
   FROM sales_order_line_amendments a
   JOIN sales_order_lines l ON l.id = a.sales_order_line_id
   LEFT JOIN auth_user u ON u.id = a.amended_by
   WHERE l.order_no = h.order_no`,
  `x."amendedAt" DESC, x.id DESC`,
);
const decodeCreated = Schema.decodeUnknownEffect(SalesOrderLineCreated);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.Number) })),
);
const decodeTexts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.String })),
);

/** A price as it stood on a date (`price_on`), and the price row it came from. */
const PricedRow = Schema.Struct({
  price: Schema.Number,
  increaseId: Schema.NullOr(Schema.Int),
  beforePrice: Schema.NullOr(Schema.Number),
  /** The break's or band's price today. */
  current: Schema.Number,
  /** Break: spec version id and seq. Band: customer price id and from qty. */
  key: Schema.Int,
  sub: Schema.Int,
});
const decodePriced = Schema.decodeUnknownEffect(Schema.Array(PricedRow));

const MinimumRow = Schema.Struct({
  quantity: Schema.Number,
  minOrderValue: Schema.NullOr(Schema.Number),
});
const decodeMinimums = Schema.decodeUnknownEffect(Schema.Array(MinimumRow));

const RollbackLockRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  priceIncreaseId: Schema.NullOr(Schema.Int),
  preIncreasePrice: Schema.NullOr(Schema.Number),
});
const decodeRollbackLocks = Schema.decodeUnknownEffect(Schema.Array(RollbackLockRow));

/** How a line was priced: the price, where it came from and the increase it carries. */
interface Pricing {
  readonly price: number;
  readonly source: PriceSource;
  readonly increaseId: number | null;
  readonly beforePrice: number | null;
}

const manualPrice = (price: number): Pricing => ({
  price,
  source: "manual",
  increaseId: null,
  beforePrice: null,
});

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
  deliveryAddressId: Schema.NullOr(Schema.Int),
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
  readonly pricing: Pricing;
  readonly priceUnitCode: string;
  readonly costPrice: number;
  readonly belowMinimum: { readonly minOrderValue: number; readonly acceptedBy: string } | null;
  readonly dueOn: IsoDate;
  readonly planOn: IsoDate | null;
  readonly customerPo: string;
  readonly deliveryRef: string;
  /** A kit: hold free component stock for it before raising component jobs. */
  readonly useComponentStock?: boolean | undefined;
}

/**
 * Sales orders and their lines and charges. Converting a quote (`createFromSpec`) and adding
 * a repeat line (`addLine`) price the line, create the part and customer price on the first
 * order, and raise the works order, all in one transaction.
 *
 * Selling prices (go-live questionnaire Q1-Q3, Q6, Q7, 2026-12-14):
 * - A first order takes the spec's quantity break for its exact quantity; a repeat takes the
 *   customer's price bands. Both as they stood on the order date (`price_on`): a customer
 *   price increase raises both, and orders dated before its effective date keep the old
 *   price. Nothing recosts a spec: its prices are the won quote's plus increases.
 * - A price keyed on a line (at entry or later) never changes the price bands or breaks.
 * - A line below the minimum order value of the break it falls in is refused
 *   (`BelowMinimumOrderValue`) unless entered with `acceptBelowMinimum`, which is recorded.
 * - `rollBackPrices` puts lines back to their price before the increase they carry, as an
 *   exception, recorded on the line.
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
      | NotFound
      | InvalidState
      | ValidationFailed
      | UnknownReference
      | AlreadyExists
      | BelowMinimumOrderValue,
      CurrentUser
    >;
    readonly addLine: (
      input: AddOrderLineInput,
    ) => Effect.Effect<
      SalesOrderLineCreated,
      | NotFound
      | InvalidState
      | ValidationFailed
      | UnknownReference
      | AlreadyExists
      | BelowMinimumOrderValue,
      CurrentUser
    >;
    readonly updateOrder: (
      input: UpdateSalesOrderInput,
    ) => Effect.Effect<SalesOrder, NotFound | InvalidState | ValidationFailed>;
    readonly updateLine: (
      input: UpdateOrderLineInput,
    ) => Effect.Effect<SalesOrderLine, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly cancelLine: (
      lineId: number,
    ) => Effect.Effect<SalesOrderLine, NotFound | InvalidState, CurrentUser>;
    readonly setCharges: (
      input: SetOrderChargesInput,
    ) => Effect.Effect<ReadonlyArray<SalesOrderCharge>, NotFound | InvalidState>;
    readonly rollBackPrices: (
      input: RollBackOrderLinePricesInput,
    ) => Effect.Effect<
      ReadonlyArray<SalesOrderLine>,
      NotFound | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/sales/SalesOrderRepo") {
  static readonly layer = Layer.effect(
    SalesOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const jobs = yield* JobFactory;
      const amendments = yield* OrderLineAmendments;
      const kits = yield* KitJobs;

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
                 )} AS charges,
                 ${sql.literal(AMENDMENTS)} AS amendments
          FROM sales_orders h JOIN customers c ON c.code = h.customer_code
          LEFT JOIN auth_user u ON u.id = h.ack_sent_by
          WHERE h.order_no = ${orderNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        const lines = yield* decodeJsonLines(row.lines);
        const charges = yield* decodeJsonCharges(row.charges);
        const lineAmendments = yield* decodeJsonAmendments(row.amendments);
        return yield* decodeOrder({ ...row, lines, charges, amendments: lineAmendments }).pipe(
          Effect.orDie,
        );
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
        if (input.priceIncreaseId !== undefined) {
          where.push(
            sql`(l.price_increase_id = ${input.priceIncreaseId} OR l.rolled_back_increase_id = ${input.priceIncreaseId})`,
          );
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
          SELECT order_no AS "orderNo", customer_code AS "customerCode", status,
                 delivery_address_id AS "deliveryAddressId"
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

      /** The spec break quoted for exactly `quantity`, as it stood on `asOf`. */
      const breakPrice = (specVersionId: number, quantity: number, asOf: string) =>
        sql`
          SELECT p.price::float8 AS price, p.increase_id AS "increaseId",
                 p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
                 b.spec_version_id AS key, b.seq AS sub
          FROM spec_qty_breaks b
          CROSS JOIN LATERAL price_on('spec_break', b.spec_version_id, b.seq, b.price_each,
                                      ${asOf}::date) p
          WHERE b.spec_version_id = ${specVersionId} AND b.quantity = ${quantity}
            AND b.price_each IS NOT NULL
          ORDER BY b.seq LIMIT 1
        `.pipe(
          Effect.flatMap(decodePriced),
          Effect.map((rows) => rows[0] ?? null),
          Effect.orDie,
        );

      /**
       * The customer's band price for a part, as it stood on `asOf`: the highest band starting
       * at or below qty, from the deliver-to price of the order's delivery address if it has one
       * that applies, else from the customer's default list (go-live questionnaire S6,
       * 2026-12-14).
       */
      const bandPrice = (
        customerCode: string,
        partId: number,
        quantity: number,
        asOf: string,
        deliveryAddressId: number | null,
      ) =>
        sql`
          SELECT p.price::float8 AS price, p.increase_id AS "increaseId",
                 p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
                 cp.id AS key, b.from_qty AS sub
          FROM customer_prices cp
          JOIN customer_price_bands b ON b.customer_price_id = cp.id
          CROSS JOIN LATERAL price_on('customer_band', cp.id, b.from_qty, b.price_each,
                                      ${asOf}::date) p
          WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${partId} AND cp.live
            AND (cp.delivery_address_id IS NULL
                 OR cp.delivery_address_id = ${deliveryAddressId}::int)
            AND b.from_qty <= ${quantity}
          ORDER BY cp.delivery_address_id IS NULL, b.from_qty DESC, cp.id LIMIT 1
        `.pipe(
          Effect.flatMap(decodePriced),
          Effect.map((rows) => rows[0] ?? null),
          Effect.orDie,
        );

      const pricing = (row: typeof PricedRow.Type, source: PriceSource): Pricing => ({
        price: row.price,
        source,
        increaseId: row.increaseId,
        beforePrice: row.increaseId === null ? null : row.beforePrice,
      });

      const orderDateOf = (orderNo: number) =>
        sql`SELECT order_date::text AS value FROM sales_orders WHERE order_no = ${orderNo}`.pipe(
          Effect.flatMap(decodeTexts),
          Effect.map((rows) => rows[0]!.value),
          Effect.orDie,
        );

      /**
       * The minimum order value check (go-live questionnaire Q6). The break a line falls in
       * is the highest at or below its quantity, else the smallest; a line valued below that
       * break's minimum is refused unless `accept`, and then the minimum and who accepted it
       * go on the line.
       */
      const checkMinimum = Effect.fn("SalesOrderRepo.checkMinimum")(function* (
        specVersionId: number,
        quantity: number,
        price: number,
        priceUnitCode: string,
        accept: boolean,
      ) {
        const [minimum] = yield* sql`
          SELECT quantity::float8 AS quantity, min_order_value::float8 AS "minOrderValue"
          FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId}
          ORDER BY (quantity <= ${quantity}) DESC,
                   CASE WHEN quantity <= ${quantity} THEN -quantity ELSE quantity END
          LIMIT 1
        `.pipe(Effect.flatMap(decodeMinimums), Effect.orDie);
        if (!minimum || minimum.minOrderValue === null) return null;
        const [value] = yield* sql`
          SELECT round(priced_value(${quantity}, ${price}, ${priceUnitCode}), 2)::float8 AS value
        `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
        const lineValue = value?.value ?? 0;
        if (lineValue >= minimum.minOrderValue) return null;
        if (!accept) {
          return yield* new BelowMinimumOrderValue({
            breakQuantity: minimum.quantity,
            minOrderValue: minimum.minOrderValue,
            lineValue,
            message: `the line is worth ${lineValue.toFixed(2)}, below the ${minimum.minOrderValue.toFixed(2)} minimum order value of the ${minimum.quantity} break`,
          });
        }
        return { minOrderValue: minimum.minOrderValue, acceptedBy: yield* actorId };
      });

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
            price: input.pricing.price,
            price_source: input.pricing.source,
            price_increase_id: input.pricing.increaseId,
            pre_increase_price: input.pricing.beforePrice,
            price_unit_code: input.priceUnitCode,
            cost_price: input.costPrice,
            below_min_order_value: input.belowMinimum?.minOrderValue ?? null,
            below_min_accepted_by: input.belowMinimum?.acceptedBy ?? null,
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
          // A kit's components: held from stock or raised as jobs of their own.
          yield* kits.raise({
            kitWoNo: input.orderNo * 100 + lineNo,
            specVersionId: input.specVersionId,
            quantity: input.quantity,
            dueOn: input.dueOn,
            useComponentStock: input.useComponentStock,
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
          let orderDeliveryAddressId: number | null;
          if (input.orderNo !== undefined) {
            const order = yield* lockOrder(input.orderNo);
            yield* requireOpenOrder(order);
            if (order.customerCode !== customer.code) {
              return yield* new ValidationFailed({
                message: `order ${order.orderNo} belongs to another customer`,
              });
            }
            orderNo = order.orderNo;
            orderDeliveryAddressId = order.deliveryAddressId;
          } else {
            const deliveryAddressId = input.deliveryAddressId ?? spec.deliveryAddressId;
            orderDeliveryAddressId = deliveryAddressId;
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

          // Priced as the spec's break and the customer's bands stood on the order date.
          const asOf = yield* orderDateOf(orderNo);
          const fromBreak =
            input.price === undefined
              ? yield* breakPrice(spec.specVersionId, input.quantity, asOf)
              : null;
          const fromBands =
            input.price === undefined && fromBreak === null
              ? yield* bandPrice(
                  customer.code,
                  partId,
                  input.quantity,
                  asOf,
                  orderDeliveryAddressId,
                )
              : null;
          const priced: Pricing | null =
            input.price !== undefined
              ? manualPrice(input.price)
              : fromBreak !== null
                ? pricing(fromBreak, "break")
                : fromBands !== null
                  ? pricing(fromBands, "band")
                  : null;
          if (priced === null) {
            return yield* new ValidationFailed({
              message: `price required: no quoted break or customer price for ${input.quantity}`,
            });
          }
          const price = priced.price;
          const priceUnitCode = input.priceUnitCode ?? spec.priceUnitCode;
          const belowMinimum = yield* checkMinimum(
            spec.specVersionId,
            input.quantity,
            price,
            priceUnitCode,
            input.acceptBelowMinimum ?? false,
          );
          const costPrice = yield* costFromBreaks(spec.specVersionId, input.quantity);

          // The customer's price list for the part starts at the first order's price.
          const prices = yield* sql`
            SELECT id FROM customer_prices
            WHERE customer_code = ${customer.code} AND part_id = ${partId}
              AND delivery_address_id IS NULL
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (prices.length === 0) {
            // Priced from the break before an approved increase takes effect: the price list
            // starts at today's break price and carries that increase's change, so repeats
            // dated before its effective date still get the old price and undo still works.
            const pending = fromBreak !== null && fromBreak.current !== fromBreak.price;
            const listPrice = pending ? fromBreak.current : price;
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
              VALUES (${priceId}, 0, ${listPrice})
            `.pipe(Effect.orDie);
            yield* sql`
              INSERT INTO customer_price_history (customer_price_id, from_qty, old_price,
                                                  new_price, reason, created_by)
              VALUES (${priceId}, 0, NULL, ${listPrice}, 'first order', ${yield* actorId})
            `.pipe(Effect.orDie);
            if (pending) {
              yield* sql`
                INSERT INTO price_increase_changes (increase_id, target, customer_code,
                                                    customer_price_id, from_qty, old_price,
                                                    new_price)
                SELECT ch.increase_id, 'customer_band', ${customer.code}, ${priceId}, 0,
                       ch.old_price, ch.new_price
                FROM price_increase_changes ch
                JOIN price_increases pi ON pi.id = ch.increase_id
                WHERE ch.target = 'spec_break' AND ch.spec_version_id = ${fromBreak.key}
                  AND ch.seq = ${fromBreak.sub} AND pi.status = 'applied'
                  AND pi.effective_date > ${asOf}::date
                ORDER BY pi.effective_date, ch.id
              `.pipe(Effect.orDie);
            }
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
            pricing: priced,
            priceUnitCode,
            costPrice,
            belowMinimum,
            dueOn: input.dueOn,
            planOn: input.planOn ?? (orderType === "sales_only" ? null : input.dueOn),
            customerPo: input.customerPo ?? "",
            deliveryRef: input.deliveryRef ?? "",
            useComponentStock: input.useComponentStock,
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
          const asOf = yield* orderDateOf(order.orderNo);
          const fromBands =
            input.price === undefined
              ? yield* bandPrice(
                  order.customerCode,
                  part.id,
                  input.quantity,
                  asOf,
                  order.deliveryAddressId,
                )
              : null;
          const priced: Pricing | null =
            input.price !== undefined
              ? manualPrice(input.price)
              : fromBands !== null
                ? pricing(fromBands, "band")
                : null;
          if (priced === null) {
            return yield* new ValidationFailed({
              message: `price required: the customer has no price for ${input.quantity}`,
            });
          }
          const belowMinimum = yield* checkMinimum(
            spec.specVersionId,
            input.quantity,
            priced.price,
            spec.priceUnitCode,
            input.acceptBelowMinimum ?? false,
          );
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
            pricing: priced,
            priceUnitCode: spec.priceUnitCode,
            costPrice: yield* costFromBreaks(spec.specVersionId, input.quantity),
            belowMinimum,
            dueOn: input.dueOn,
            planOn: input.planOn ?? (orderType === "sales_only" ? null : input.dueOn),
            customerPo: input.customerPo ?? "",
            deliveryRef: input.deliveryRef ?? "",
            useComponentStock: input.useComponentStock,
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
          if (input.quantity !== undefined) {
            // A call-off schedule calls off the line's quantity; it cannot drop below it.
            const [scheduled] = yield* sql`
              SELECT sum(quantity)::float8 AS value FROM sales_order_call_offs
              WHERE sales_order_line_id = ${current.id}
            `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
            if (scheduled?.value != null && input.quantity < scheduled.value) {
              return yield* new ValidationFailed({
                message: `quantity cannot go below the ${scheduled.value} in its call-off schedule`,
              });
            }
          }
          const patch: Record<string, unknown> = {};
          if (input.planOn !== undefined) patch.plan_on = input.planOn;
          if (input.customerPo !== undefined) patch.customer_po = input.customerPo;
          if (input.deliveryRef !== undefined) patch.delivery_ref = input.deliveryRef;
          if (input.description !== undefined) patch.description = input.description;
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE sales_order_lines SET ${sql.update(patch)} WHERE id = ${current.id}`;
          }
          // Quantity, due date and price are amendments: recorded, with the cost price
          // following the quantity and the job following when nobody has started it.
          if (
            input.quantity !== undefined ||
            input.dueOn !== undefined ||
            input.price !== undefined
          ) {
            yield* amendments.apply(current.id, {
              quantity: input.quantity,
              dueOn: input.dueOn,
              priceOption: input.price === undefined ? "keep" : "set",
              price: input.price,
              lenient: true,
            });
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
            yield* kits.release(current.woNo);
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

      const rollBackPrices = Effect.fn("SalesOrderRepo.rollBackPrices")(function* (
        input: RollBackOrderLinePricesInput,
      ) {
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* new ValidationFailed({ message: "Give the reason for the exception" });
        }
        const ids = [...new Set(input.lineIds)];
        const by = yield* actorId;
        yield* Effect.gen(function* () {
          const locked = yield* sql`
            SELECT id, order_no AS "orderNo", line_no AS "lineNo", status,
                   price_increase_id AS "priceIncreaseId",
                   pre_increase_price::float8 AS "preIncreasePrice"
            FROM sales_order_lines WHERE ${sql.in("id", ids)}
            ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeRollbackLocks), Effect.orDie);
          const missing = ids.find((id) => !locked.some((l) => l.id === id));
          if (missing !== undefined) {
            return yield* new NotFound({ entity: "SalesOrderLine", key: String(missing) });
          }
          for (const l of locked) {
            const name = `order ${l.orderNo} line ${l.lineNo}`;
            if (l.status !== "open") return yield* lineState(l.id, `${name} is ${l.status}`);
            if (l.priceIncreaseId === null || l.preIncreasePrice === null) {
              return yield* lineState(l.id, `${name} is not priced at a price increase`);
            }
          }
          yield* sql`
            UPDATE sales_order_lines
            SET rolled_back_increase_id = price_increase_id, rolled_back_from = price,
                price = pre_increase_price, rolled_back_at = now(), rolled_back_by = ${by},
                rollback_reason = ${reason}, price_increase_id = NULL, pre_increase_price = NULL
            WHERE ${sql.in("id", ids)}
          `;
          yield* sql`
            UPDATE sales_orders SET updated_at = now()
            WHERE order_no IN (SELECT order_no FROM sales_order_lines WHERE ${sql.in("id", ids)})
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* sql`
          SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)}
          WHERE ${sql.in("l.id", ids)} ORDER BY l.order_no, l.line_no
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
      });

      return SalesOrderRepo.of({
        rollBackPrices,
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
