import { ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { IS_LOT_UNIT, KEPT_QTY } from "../shared/LineValue.ts";

/*
 * What a credit note line may take off the invoice line it credits, and what that is worth.
 * Raising a credit note and amending an issued one work it out the same way.
 */

/** Money and quantities in integer hundredths, to compare and split without float drift. */
export const cents = (value: number) => Math.round(value * 100);

const CreditableLine = Schema.Struct({
  id: Schema.Int,
  lineNo: Schema.Int,
  salesOrderNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  salesOrderLineId: Schema.NullOr(Schema.Int),
  partId: Schema.NullOr(Schema.Int),
  description: Schema.String,
  quantity: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  goodsValue: Schema.Number,
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
  taxValue: Schema.Number,
  costPrice: Schema.Number,
  isCharge: Schema.Boolean,
  plussagePct: Schema.Number,
  discountPct: Schema.Number,
  creditedQty: Schema.Number,
  creditedGoods: Schema.Number,
  creditedTax: Schema.Number,
  billsAhead: Schema.Boolean,
});
export type CreditableLine = typeof CreditableLine.Type;
const decodeCreditable = Schema.decodeUnknownEffect(Schema.Array(CreditableLine));
const decodeGoods = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ goods: Schema.Number })),
);
const decodeRebilled = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ orderNo: Schema.Int, lineNo: Schema.Int, invoiceNo: Schema.Int })),
);

/**
 * The lines of an invoice with what credit notes have taken off each, by line id.
 * `exceptCreditId` leaves out one credit note's own lines: the one being amended.
 */
export const creditableLines = (
  sql: SqlClient.SqlClient,
  invoiceId: number,
  exceptCreditId: number | null = null,
) =>
  sql`
    SELECT l.id, l.line_no AS "lineNo", l.sales_order_line_id AS "salesOrderLineId",
           l.sales_order_no AS "salesOrderNo", l.customer_po AS "customerPo",
           l.part_id AS "partId", l.description, l.quantity::float8 AS quantity,
           l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
           l.goods_value::float8 AS "goodsValue", l.tax_code AS "taxCode",
           l.tax_rate_pct::float8 AS "taxRatePct", l.tax_value::float8 AS "taxValue",
           l.cost_price::float8 AS "costPrice", l.is_charge AS "isCharge",
           l.plussage_pct::float8 AS "plussagePct",
           l.discount_pct::float8 AS "discountPct",
           coalesce(cr.qty, 0)::float8 AS "creditedQty",
           coalesce(cr.goods, 0)::float8 AS "creditedGoods",
           coalesce(cr.tax, 0)::float8 AS "creditedTax",
           l.bills_ahead AS "billsAhead"
    FROM invoice_lines l
    LEFT JOIN LATERAL (
      SELECT sum(cl.quantity) FILTER (WHERE NOT cl.price_credit) AS qty,
             sum(cl.goods_value) AS goods,
             sum(cl.tax_value) AS tax
      FROM invoice_lines cl JOIN invoices ci ON ci.id = cl.invoice_id
      WHERE cl.credited_line_id = l.id AND ci.status <> 'void'
        AND ci.id IS DISTINCT FROM ${exceptCreditId}::int
    ) cr ON true
    WHERE l.invoice_id = ${invoiceId}
  `.pipe(
    Effect.flatMap(decodeCreditable),
    Effect.orDie,
    Effect.map((lines) => new Map(lines.map((line) => [line.id, line]))),
  );

/** `quantity` of the line credited at its invoiced price: its share of the goods and tax. */
export const quantityCredit = (line: CreditableLine, creditQuantity: number) =>
  Effect.gen(function* () {
    const goodsLeft = cents(line.goodsValue) - cents(line.creditedGoods);
    const taxLeft = cents(line.taxValue) - cents(line.creditedTax);
    const quantity = cents(creditQuantity);
    const remaining = cents(line.quantity) - cents(line.creditedQty);
    if (quantity > remaining) {
      return yield* new ValidationFailed({
        message: `Line ${line.lineNo}: ${creditQuantity} is more than the ${remaining / 100} left to credit`,
      });
    }
    // The last credit of a line takes whatever value is left, so credits add up to the
    // invoiced value exactly; earlier ones are pro rata, never more than is left (a price
    // credit may have taken some).
    const whole = quantity === remaining;
    const share = (value: number, left: number) =>
      whole
        ? left / 100
        : Math.min(Math.round((cents(value) * quantity) / cents(line.quantity)), left) / 100;
    const goodsValue = share(line.goodsValue, goodsLeft);
    return {
      goodsValue,
      taxValue: cents(goodsValue) === goodsLeft ? taxLeft / 100 : share(line.taxValue, taxLeft),
    };
  });

/**
 * A price credit (an overcharge): `quantity` of the line at a price of its own, up to the
 * quantity invoiced and the value left to credit.
 */
export const priceCredit = (
  sql: SqlClient.SqlClient,
  line: CreditableLine,
  quantity: number,
  price: number,
) =>
  Effect.gen(function* () {
    if (cents(quantity) > cents(line.quantity)) {
      return yield* new ValidationFailed({
        message: `Line ${line.lineNo}: ${quantity} is more than the ${line.quantity} invoiced`,
      });
    }
    const [priced] = yield* sql`
      SELECT round(priced_value(${quantity}::numeric, ${price}::numeric,
                                ${line.priceUnitCode}), 2)::float8 AS goods
    `.pipe(Effect.flatMap(decodeGoods), Effect.orDie);
    const goods = cents(priced!.goods);
    const goodsLeft = cents(line.goodsValue) - cents(line.creditedGoods);
    const taxLeft = cents(line.taxValue) - cents(line.creditedTax);
    if (goods > goodsLeft) {
      return yield* new ValidationFailed({
        message: `Line ${line.lineNo}: a credit of ${goods / 100} is more than the ${goodsLeft / 100} left to credit`,
      });
    }
    // The credit that takes the last of the goods takes the last of the tax, so cents lost
    // rounding the earlier ones don't stay owing.
    const tax =
      goods === goodsLeft
        ? taxLeft
        : Math.min(Math.round((goods * line.taxRatePct) / 100), taxLeft);
    return { goodsValue: goods / 100, taxValue: tax / 100 };
  });

/**
 * A lot price this credit note gave back whose order line has been billed the lot again since
 * (docs/departures.md, "Lot prices"): taking the credit back would bill the lot twice. Locks
 * the order lines, as the despatch that bills them does.
 */
export const lotBilledAgain = (sql: SqlClient.SqlClient, creditId: number) =>
  Effect.gen(function* () {
    yield* sql`
      SELECT id FROM sales_order_lines WHERE id IN (
        SELECT bl.sales_order_line_id FROM invoice_lines cl
        JOIN invoice_lines bl ON bl.id = cl.credited_line_id
        WHERE cl.invoice_id = ${creditId} AND bl.sales_order_line_id IS NOT NULL)
      ORDER BY id FOR UPDATE
    `.pipe(Effect.orDie);
    const [rebilled] = yield* sql`
      SELECT sol.order_no AS "orderNo", sol.line_no AS "lineNo", i.invoice_no AS "invoiceNo"
      FROM invoice_lines cl
      JOIN invoice_lines bl ON bl.id = cl.credited_line_id
      JOIN sales_order_lines sol ON sol.id = bl.sales_order_line_id
      JOIN invoice_lines il ON il.sales_order_line_id = sol.id AND il.id <> bl.id
      JOIN invoices i ON i.id = il.invoice_id
      WHERE cl.invoice_id = ${creditId} AND NOT cl.price_credit AND NOT bl.is_charge
        AND bl.goods_value > 0 AND ${sql.literal(IS_LOT_UNIT("bl.price_unit_code"))}
        AND NOT il.is_charge AND (i.type = 'invoice' OR il.bills_ahead) AND i.status <> 'void'
        AND il.goods_value > 0 AND ${sql.literal(KEPT_QTY("il"))} > 0
      ORDER BY i.invoice_no LIMIT 1
    `.pipe(Effect.flatMap(decodeRebilled), Effect.orDie);
    return rebilled;
  });
