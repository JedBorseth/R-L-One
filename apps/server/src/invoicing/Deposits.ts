import {
  type CreateDepositPayload,
  type CurrentUser,
  InvalidState,
  type InvoiceDetail,
  InvoiceStatus,
  NotFound,
  type OrderDeposits,
  roundMoney,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { requireOpenDay } from "../finance/periods.ts";
import { VALUE_LEFT_TO_INVOICE } from "../shared/BilledAhead.ts";
import {
  DEPOSIT_CREDITED,
  DEPOSIT_LEFT,
  DEPOSIT_LEFT_TAX,
  DEPOSIT_USED,
} from "../shared/DepositValue.ts";
import { LINE_VALUE } from "../shared/LineValue.ts";
import { References } from "../shared/References.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { cents } from "./creditValues.ts";
import { InvoiceStore } from "./InvoiceStore.ts";

const OrderRow = Schema.Struct({
  customerCode: Schema.String,
  customerPo: Schema.String,
  status: Schema.String,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  deliveryAddressId: Schema.NullOr(Schema.Int),
  taxCode: Schema.NullOr(Schema.String),
});
const decodeOrders = Schema.decodeUnknownEffect(Schema.Array(OrderRow));
const decodeValues = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ orderValue: Schema.Number, mostDeposit: Schema.Number })),
);
const decodeDeposits = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      invoiceNo: Schema.Int,
      status: InvoiceStatus,
      invoiceDate: Schema.String,
      raisedOnOrderNo: Schema.NullOr(Schema.Int),
      orderNo: Schema.Int,
      currencyCode: Schema.String,
      amount: Schema.Number,
      used: Schema.Number,
      credited: Schema.Number,
      left: Schema.Number,
      leftTax: Schema.Number,
      taxCode: Schema.NullOr(Schema.String),
      taxRatePct: Schema.Number,
    }),
  ),
);
const decodeHeld = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ depositOrderNo: Schema.NullOr(Schema.Int), left: Schema.Number })),
);

/**
 * Deposits (docs/departures.md, "Deposits"): raised on an open order as a manual invoice, taken
 * off by the invoices that bill the order (`InvoiceStore.applyDeposits`), and what is left over
 * carried to another order of the customer.
 */
export class Deposits extends Context.Service<
  Deposits,
  {
    readonly create: (
      input: CreateDepositPayload,
    ) => Effect.Effect<
      InvoiceDetail,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly move: (
      invoiceNo: number,
      salesOrderNo: number,
    ) => Effect.Effect<InvoiceDetail, NotFound | InvalidState | ValidationFailed>;
    readonly ofOrder: (salesOrderNo: number) => Effect.Effect<OrderDeposits, NotFound>;
  }
>()("rl-one/invoicing/Deposits") {
  static readonly layer = Layer.effect(
    Deposits,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* InvoiceStore;
      const references = yield* References;
      const sequences = yield* Sequences;

      const orderValues = Effect.fn("Deposits.orderValues")(function* (orderNo: number) {
        const [row] = yield* sql`
          SELECT (coalesce((SELECT sum(${sql.literal(LINE_VALUE("l"))}) FROM sales_order_lines l
                            WHERE l.order_no = so.order_no AND l.status <> 'cancelled'
                              AND l.order_type <> 'works_only'), 0)
                  + coalesce((SELECT sum(ch.value) FROM sales_order_charges ch
                              WHERE ch.order_no = so.order_no AND NOT ch.recurring), 0))::float8
                   AS "orderValue",
                 greatest(
                   coalesce((SELECT sum(round(${sql.literal(VALUE_LEFT_TO_INVOICE)}, 2))
                             FROM sales_order_lines l WHERE l.order_no = so.order_no), 0)
                   + coalesce((SELECT sum(ch.value) FROM sales_order_charges ch
                               WHERE ch.order_no = so.order_no AND NOT ch.invoiced
                                 AND NOT ch.recurring), 0)
                   - coalesce((SELECT sum(${sql.literal(DEPOSIT_LEFT("d"))}) FROM invoices d
                               WHERE d.deposit_order_no = so.order_no AND d.status <> 'void'), 0),
                   0)::float8 AS "mostDeposit"
          FROM sales_orders so WHERE so.order_no = ${orderNo}
        `.pipe(Effect.flatMap(decodeValues), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        return row;
      });

      /** The order, locked, so two deposits can't both be the last that fits. */
      const openOrder = Effect.fn("Deposits.openOrder")(function* (orderNo: number) {
        const [order] = yield* sql`
          SELECT so.customer_code AS "customerCode", so.customer_po AS "customerPo", so.status,
                 so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
                 so.delivery_address_id AS "deliveryAddressId",
                 ship_to_tax_code(so.customer_code, so.delivery_address_id) AS "taxCode"
          FROM sales_orders so
          WHERE so.order_no = ${orderNo}
          FOR UPDATE OF so
        `.pipe(Effect.flatMap(decodeOrders), Effect.orDie);
        if (!order) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        if (order.status !== "open") {
          return yield* new InvalidState({
            entity: "SalesOrder",
            key: String(orderNo),
            message: `Order ${orderNo} is ${order.status}: a deposit goes on an open order, whose invoices take it off`,
          });
        }
        return order;
      });

      const create = Effect.fn("Deposits.create")(
        function* (input: CreateDepositPayload) {
          yield* references.checkAll([
            ["taxCode", "tax_code", input.taxCode],
            ["incomeAccount", "income_account", input.incomeAccount],
          ]);
          const orderNo = input.salesOrderNo;
          const invoiceNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* holdNumbers(sql, "manual_invoice");
              const order = yield* openOrder(orderNo);
              yield* requireOpenDay(sql, input.invoiceDate, "The deposit", {
                entity: "SalesOrder",
                key: String(orderNo),
              });
              const { orderValue, mostDeposit } = yield* orderValues(orderNo);
              const amount =
                "amount" in input.of
                  ? cents(input.of.amount) / 100
                  : roundMoney((orderValue * input.of.percent) / 100);
              if (amount <= 0) {
                return yield* new ValidationFailed({ message: "The deposit comes to 0.00" });
              }
              if (cents(amount) > cents(mostDeposit)) {
                return yield* new ValidationFailed({
                  message: `A deposit of ${amount.toFixed(2)} is more than the ${mostDeposit.toFixed(2)} order ${orderNo} has left to invoice, less deposits not used yet`,
                });
              }
              const taxCode = input.taxCode ?? order.taxCode;
              const share = "percent" in input.of ? ` (${input.of.percent}%)` : "";
              const invoiceNo = yield* sequences.next("manual_invoice");
              const invoiceId = yield* store.insertHeader({
                invoiceNo,
                type: "manual_invoice",
                customerCode: order.customerCode,
                deliveryAddressId: order.deliveryAddressId,
                despatchNo: null,
                salesOrderNo: orderNo,
                depositOrderNo: orderNo,
                creditedInvoiceId: null,
                invoiceDate: input.invoiceDate ?? null,
                customerPo: order.customerPo,
                narrative: input.narrative?.trim() ?? "",
                currencyCode: order.currencyCode,
                exchangeRate: order.exchangeRate,
              });
              yield* store.insertLine({
                invoiceId,
                lineNo: 1,
                salesOrderNo: orderNo,
                customerPo: order.customerPo,
                description: input.description?.trim() || `Deposit on order ${orderNo}${share}`,
                quantity: 1,
                price: amount,
                priceUnitCode: "EAC",
                goodsValue: amount,
                taxCode,
                taxRatePct: yield* store.taxRate(taxCode),
                costPrice: 0,
                isCharge: true,
                chargeFor: "deposits",
                spaceBefore: false,
                ...(input.incomeAccount === undefined
                  ? {}
                  : { incomeAccount: input.incomeAccount }),
              });
              yield* store.refreshTotals(invoiceId);
              return invoiceNo;
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const move = Effect.fn("Deposits.move")(
        function* (invoiceNo: number, salesOrderNo: number) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const order = yield* openOrder(salesOrderNo);
              const invoice = yield* store.lock(invoiceNo);
              const refuse = (message: string) =>
                new InvalidState({ entity: "Invoice", key: String(invoiceNo), message });
              const [held] = yield* sql`
                SELECT d.deposit_order_no AS "depositOrderNo",
                       ${sql.literal(DEPOSIT_LEFT("d"))}::float8 AS left
                FROM invoices d WHERE d.id = ${invoice.id}
              `.pipe(Effect.flatMap(decodeHeld), Effect.orDie);
              if (!held || held.depositOrderNo === null) {
                return yield* refuse(`Invoice ${invoiceNo} is not a deposit`);
              }
              if (invoice.status === "void") {
                return yield* refuse(`Deposit ${invoiceNo} is void`);
              }
              if (held.left <= 0) {
                return yield* refuse(`Deposit ${invoiceNo} has nothing left to carry over`);
              }
              if (held.depositOrderNo === salesOrderNo) {
                return yield* new ValidationFailed({
                  message: `Deposit ${invoiceNo} is on order ${salesOrderNo} already`,
                });
              }
              if (order.customerCode !== invoice.customerCode) {
                return yield* new ValidationFailed({
                  message: `Order ${salesOrderNo} is for another customer`,
                });
              }
              if (order.currencyCode !== invoice.currencyCode) {
                return yield* new ValidationFailed({
                  message: `Order ${salesOrderNo} is in ${order.currencyCode} and the deposit in ${invoice.currencyCode}: credit the deposit and raise one on the order`,
                });
              }
              yield* sql`
                UPDATE invoices SET deposit_order_no = ${salesOrderNo} WHERE id = ${invoice.id}
              `.pipe(Effect.orDie);
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const ofOrder = Effect.fn("Deposits.ofOrder")(function* (salesOrderNo: number) {
        const values = yield* orderValues(salesOrderNo);
        const deposits = yield* sql`
          SELECT d.invoice_no AS "invoiceNo", d.status, d.invoice_date::text AS "invoiceDate",
                 d.sales_order_no AS "raisedOnOrderNo", d.deposit_order_no AS "orderNo",
                 d.currency_code AS "currencyCode", d.goods_total::float8 AS amount,
                 ${sql.literal(DEPOSIT_USED("d.id"))}::float8 AS used,
                 ${sql.literal(DEPOSIT_CREDITED("d.id"))}::float8 AS credited,
                 ${sql.literal(DEPOSIT_LEFT("d"))}::float8 AS left,
                 ${sql.literal(DEPOSIT_LEFT_TAX("d"))}::float8 AS "leftTax",
                 l.tax_code AS "taxCode", l.tax_rate_pct::float8 AS "taxRatePct"
          FROM invoices d JOIN invoice_lines l ON l.invoice_id = d.id AND l.line_no = 1
          WHERE d.deposit_order_no IS NOT NULL AND d.status <> 'void'
            AND (d.deposit_order_no = ${salesOrderNo} OR d.sales_order_no = ${salesOrderNo})
          ORDER BY d.id
        `.pipe(Effect.flatMap(decodeDeposits), Effect.orDie);
        return { ...values, deposits: deposits as OrderDeposits["deposits"] };
      });

      return Deposits.of({ create, move, ofOrder });
    }),
  );
}
