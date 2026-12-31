import { dateText, roundCents, roundTo, toCents, ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { loadTaxCodes } from "../finance/taxCodes.ts";
import { DEPOSIT_USED, DEPOSIT_USED_TAX } from "../shared/DepositValue.ts";
import { IS_LOT_UNIT, KEPT_QTY } from "../shared/LineValue.ts";
import { lineTaxParts, shareOut, type TaxPart } from "./taxBreakdown.ts";

/*
 * What a credit note line may take off the invoice line it credits, and what that is worth.
 * Raising a credit note and amending an issued one work it out the same way.
 */

/** Why a credit note can't be dated `credit`: its invoice is dated later. */
export const creditTooEarly = (credit: string, invoiceNo: number, invoice: string) =>
  `Invoice ${invoiceNo} is dated ${dateText(invoice)}, so a credit against it can't be dated ${dateText(credit)}: it would count in a tax period before the sale`;

const decodeEarlyCredits = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      creditNo: Schema.Int,
      creditDate: Schema.String,
      invoiceNo: Schema.Int,
      invoiceDate: Schema.String,
    }),
  ),
);

/** The credit notes among the documents `ids`, or against them, dated before their invoice. */
export const creditDatedEarly = (sql: SqlClient.SqlClient, ids: ReadonlyArray<number>) =>
  sql`
    SELECT cn.invoice_no AS "creditNo", cn.invoice_date::text AS "creditDate",
           inv.invoice_no AS "invoiceNo", inv.invoice_date::text AS "invoiceDate"
    FROM invoices cn JOIN invoices inv ON inv.id = cn.credited_invoice_id
    WHERE ${sql.or([sql.in("cn.id", ids), sql.in("inv.id", ids)])}
      AND cn.status <> 'void' AND cn.invoice_date < inv.invoice_date
    ORDER BY cn.invoice_no
  `.pipe(Effect.flatMap(decodeEarlyCredits), Effect.orDie);

/** Money and quantities in integer hundredths, to compare and split without float drift. */
export const cents = toCents;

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
  /** It takes a deposit off, so it is not credited: the deposit's own invoice is. */
  takesDeposit: Schema.Boolean,
  /** The line is a deposit; `creditedGoods` and `creditedTax` count what invoices took off it. */
  isDeposit: Schema.Boolean,
  /** The credits taken off it, for their tax. */
  credits: Schema.Array(
    Schema.Struct({
      taxValue: Schema.Number,
      taxCredit: Schema.Boolean,
      taxSplit: Schema.NullOr(
        Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.Number })),
      ),
    }),
  ),
});
export interface CreditableLine extends Schema.Schema.Type<typeof CreditableLine> {
  /** Its tax by tax (GST, PST), less what credits took of each. In cents. */
  readonly taxesLeft: ReadonlyArray<{ readonly name: string; readonly cents: number }>;
  /** A credit took tax alone, so what is left is no longer the tax code's share of the goods. */
  readonly taxAlone: boolean;
}
const decodeCreditable = Schema.decodeUnknownEffect(Schema.Array(CreditableLine));
const decodeGoods = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ goods: Schema.Number })),
);
const decodeRebilled = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ orderNo: Schema.Int, lineNo: Schema.Int, invoiceNo: Schema.Int })),
);

/**
 * The lines of an invoice with what credit notes have taken off each, by line id. What invoices
 * took off a deposit is no longer there to credit either.
 * `exceptCreditId` leaves out one credit note's own lines: the one being amended.
 */
export const creditableLines = (
  sql: SqlClient.SqlClient,
  invoiceId: number,
  exceptCreditId: number | null = null,
) =>
  Effect.gen(function* () {
    const codes = yield* loadTaxCodes(sql);
    const lines = yield* sql`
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
           (coalesce(cr.goods, 0) + dep.used)::float8 AS "creditedGoods",
           (coalesce(cr.tax, 0) + dep.used_tax)::float8 AS "creditedTax",
           l.bills_ahead AS "billsAhead", l.deposit_invoice_id IS NOT NULL AS "takesDeposit",
           hi.deposit_order_no IS NOT NULL AS "isDeposit",
           (CASE WHEN dep.used_tax <> 0
                 THEN jsonb_build_array(jsonb_build_object('taxValue', dep.used_tax::float8,
                                                           'taxCredit', false, 'taxSplit', NULL))
                 ELSE '[]'::jsonb END || coalesce(cr.credits, '[]'::jsonb)) AS credits
    FROM invoice_lines l
    JOIN invoices hi ON hi.id = l.invoice_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN hi.deposit_order_no IS NULL THEN 0
                  ELSE ${sql.literal(DEPOSIT_USED("hi.id"))} END AS used,
             CASE WHEN hi.deposit_order_no IS NULL THEN 0
                  ELSE ${sql.literal(DEPOSIT_USED_TAX("hi.id"))} END AS used_tax
    ) dep
    LEFT JOIN LATERAL (
      SELECT sum(cl.quantity) FILTER (WHERE NOT cl.price_credit) AS qty,
             sum(cl.goods_value) AS goods,
             sum(cl.tax_value) AS tax,
             jsonb_agg(jsonb_build_object('taxValue', cl.tax_value::float8,
                                          'taxCredit', cl.tax_credit, 'taxSplit', cl.tax_split)
                       ORDER BY cl.id) AS credits
      FROM invoice_lines cl JOIN invoices ci ON ci.id = cl.invoice_id
      WHERE cl.credited_line_id = l.id AND ci.status <> 'void'
        AND ci.id IS DISTINCT FROM ${exceptCreditId}::int
    ) cr ON true
    WHERE l.invoice_id = ${invoiceId}
  `.pipe(Effect.flatMap(decodeCreditable), Effect.orDie);
    return new Map(
      lines.map((line): readonly [number, CreditableLine] => {
        const taken = new Map<string, number>();
        for (const credit of line.credits) {
          for (const part of lineTaxParts({ ...line, ...credit }, codes)) {
            taken.set(part.name, (taken.get(part.name) ?? 0) + cents(part.value));
          }
        }
        const taxesLeft = lineTaxParts({ ...line, taxSplit: null }, codes).map((part) => ({
          name: part.name,
          cents: Math.max(0, cents(part.value) - (taken.get(part.name) ?? 0)),
        }));
        return [
          line.id,
          { ...line, taxesLeft, taxAlone: line.credits.some((credit) => credit.taxCredit) },
        ];
      }),
    );
  });

/** What a credit line takes off: `taxSplit` when its tax is not the code's own split. */
export interface CreditValue {
  readonly goodsValue: number;
  readonly taxValue: number;
  readonly taxSplit: ReadonlyArray<TaxPart> | null;
}

/** `tax` cents of what is left of the line's tax, by tax: null when there is only one tax. */
const splitLeft = (line: CreditableLine, tax: number): ReadonlyArray<TaxPart> | null => {
  if (line.taxesLeft.length < 2) return null;
  const shares = shareOut(
    tax,
    line.taxesLeft.map((part) => part.cents),
  );
  return line.taxesLeft.map((part, i) => ({ name: part.name, value: shares[i]! / 100 }));
};

/**
 * The tax that goes with a credit of `goods` cents. Once a credit has taken tax alone, that is
 * the goods' share of the tax still left, by tax; `usual` is what it is otherwise.
 */
const taxWith = (
  line: CreditableLine,
  goods: number,
  usual: number,
): Pick<CreditValue, "taxValue" | "taxSplit"> => {
  if (!line.taxAlone) return { taxValue: usual / 100, taxSplit: null };
  const goodsLeft = cents(line.goodsValue) - cents(line.creditedGoods);
  const taxLeft = cents(line.taxValue) - cents(line.creditedTax);
  const tax = goods === goodsLeft ? taxLeft : roundCents((taxLeft * goods) / goodsLeft);
  return { taxValue: tax / 100, taxSplit: splitLeft(line, tax) };
};

/**
 * Tax alone, up to what is left of it: of one tax by name ("PST"), else of the line's tax as a
 * whole.
 */
export const taxCredit = (line: CreditableLine, value: number, taxName: string | undefined) =>
  Effect.gen(function* () {
    const refuse = (message: string) =>
      new ValidationFailed({ message: `Line ${line.lineNo}: ${message}` });
    const tax = cents(value);
    if (tax === 0) return yield* refuse("the smallest tax to credit is 0.01");
    if (line.taxesLeft.length === 0) return yield* refuse("no tax was charged on it");
    const taxLeft = cents(line.taxValue) - cents(line.creditedTax);
    const part = line.taxesLeft.find((p) => p.name === taxName);
    if (taxName !== undefined && part === undefined) {
      return yield* refuse(`${taxName} was not charged on it`);
    }
    // Splitting each credit to the cent can leave a tax a cent apart from the line's total.
    const left = part === undefined ? taxLeft : Math.min(part.cents, taxLeft);
    if (tax > left) {
      return yield* refuse(
        `${value} of ${taxName ?? "tax"} is more than the ${left / 100} left to credit`,
      );
    }
    const taxSplit =
      part !== undefined && line.taxesLeft.length > 1
        ? [{ name: part.name, value: tax / 100 }]
        : line.taxAlone
          ? splitLeft(line, tax)
          : null;
    return { goodsValue: 0, taxValue: tax / 100, taxSplit } satisfies CreditValue;
  });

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
        : Math.min(roundCents((cents(value) * quantity) / cents(line.quantity)), left) / 100;
    const goodsValue = share(line.goodsValue, goodsLeft);
    const tax = cents(goodsValue) === goodsLeft ? taxLeft : cents(share(line.taxValue, taxLeft));
    return { goodsValue, ...taxWith(line, cents(goodsValue), tax) } satisfies CreditValue;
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
        : Math.min(roundCents((goods * line.taxRatePct) / 100), taxLeft);
    return { goodsValue: goods / 100, ...taxWith(line, goods, tax) } satisfies CreditValue;
  });

/**
 * A percentage of what the line billed (an allowance), up to what is left of it. The price
 * printed is that share of the invoiced one; the value is worked out from the line's own, so it
 * is the percentage to the cent.
 */
export const percentCredit = (line: CreditableLine, percent: number) =>
  Effect.gen(function* () {
    const goodsLeft = cents(line.goodsValue) - cents(line.creditedGoods);
    const taxLeft = cents(line.taxValue) - cents(line.creditedTax);
    const goods = Math.min(roundCents((cents(line.goodsValue) * percent) / 100), goodsLeft);
    if (goods <= 0) {
      return yield* new ValidationFailed({
        message:
          goodsLeft <= 0
            ? `Line ${line.lineNo} has nothing left to credit`
            : `Line ${line.lineNo}: ${percent}% comes to 0.00`,
      });
    }
    const tax =
      goods === goodsLeft
        ? taxLeft
        : Math.min(roundCents((goods * line.taxRatePct) / 100), taxLeft);
    return {
      price: roundTo((line.price * percent) / 100, 4),
      goodsValue: goods / 100,
      ...taxWith(line, goods, tax),
    };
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
