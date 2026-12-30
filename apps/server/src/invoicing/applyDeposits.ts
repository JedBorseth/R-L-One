import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { DEPOSIT_LEFT, DEPOSIT_LEFT_TAX } from "../shared/DepositValue.ts";
import type { InvoiceLineInput } from "./InvoiceStore.ts";

const cents = (value: number) => Math.round(value * 100);

const decodeTaken = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ depositId: Schema.Int, orderNo: Schema.Int, goods: Schema.Number })),
);
const decodeBilled = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ orderNo: Schema.Int, goods: Schema.Number, tax: Schema.Number })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeDeposits = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      invoiceNo: Schema.Int,
      orderNo: Schema.Int,
      goods: Schema.Number,
      tax: Schema.Number,
      customerPo: Schema.String,
      taxCode: Schema.NullOr(Schema.String),
      taxRatePct: Schema.Number,
      incomeAccount: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeNext = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ lineNo: Schema.Int })));

/**
 * How much of a deposit an order's lines on an invoice can take, in cents: what is left of it,
 * up to the goods, and never so much with its tax that they would come to less than nothing (a
 * taxed deposit on goods that are not).
 */
export const depositShare = (
  left: { readonly goods: number; readonly tax: number },
  room: { readonly goods: number; readonly total: number },
  most: number = left.goods,
): { readonly goods: number; readonly tax: number } => {
  if (left.goods <= 0) return { goods: 0, tax: 0 };
  const taxOn = (goods: number) =>
    goods === left.goods ? left.tax : Math.round((left.tax * goods) / left.goods);
  let goods = Math.min(left.goods, room.goods, most);
  if (goods + taxOn(goods) > room.total) {
    goods = Math.floor((room.total * left.goods) / (left.goods + left.tax));
  }
  if (goods <= 0) return { goods: 0, tax: 0 };
  return { goods, tax: Math.min(taxOn(goods), room.total - goods) };
};

/**
 * Takes the deposits of the orders a pending invoice bills off it, a line each, oldest deposit
 * first: what is left of each, up to what the invoice bills for that order. Lines it put there
 * before are worked out again, so it runs after anything that changes what a pending invoice
 * bills. A deposit since moved to another order keeps what this invoice had of it, no more.
 */
export const applyDeposits = Effect.fn("applyDeposits")(function* (
  sql: SqlClient.SqlClient,
  insertLine: (input: InvoiceLineInput) => Effect.Effect<number>,
  invoiceId: number,
) {
  const taken = yield* sql`
    SELECT deposit_invoice_id AS "depositId", sales_order_no AS "orderNo",
           -goods_value::float8 AS goods
    FROM invoice_lines WHERE invoice_id = ${invoiceId} AND deposit_invoice_id IS NOT NULL
  `.pipe(Effect.flatMap(decodeTaken), Effect.orDie);
  // A deposit's own invoice, and a line no order is named for, take nothing off.
  const billed = yield* sql`
    SELECT o."orderNo", sum(o.goods)::float8 AS goods, sum(o.tax)::float8 AS tax
    FROM (SELECT coalesce(l.sales_order_no, i.sales_order_no) AS "orderNo",
                 l.goods_value AS goods, l.tax_value AS tax
          FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          WHERE l.invoice_id = ${invoiceId} AND l.deposit_invoice_id IS NULL
            AND i.deposit_order_no IS NULL AND i.type <> 'credit_note') o
    WHERE o."orderNo" IS NOT NULL
    GROUP BY o."orderNo" ORDER BY o."orderNo"
  `.pipe(Effect.flatMap(decodeBilled), Effect.orDie);
  if (billed.length === 0 && taken.length === 0) return;

  // Locked first, then read in a statement of its own, which sees what an invoice committed
  // meanwhile took off them.
  const held = yield* sql`
    SELECT d.id FROM invoices d
    WHERE d.status <> 'void' AND d.deposit_order_no IS NOT NULL
      AND d.currency_code = (SELECT currency_code FROM invoices WHERE id = ${invoiceId})
      AND ${sql.or([
        ...(billed.length > 0
          ? [
              sql.in(
                "d.deposit_order_no",
                billed.map((o) => o.orderNo),
              ),
            ]
          : []),
        ...(taken.length > 0
          ? [
              sql.in(
                "d.id",
                taken.map((t) => t.depositId),
              ),
            ]
          : []),
      ])}
    ORDER BY d.id
    FOR UPDATE
  `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
  if (taken.length > 0) {
    yield* sql`
      DELETE FROM invoice_lines WHERE invoice_id = ${invoiceId} AND deposit_invoice_id IS NOT NULL
    `.pipe(Effect.orDie);
  }
  if (held.length === 0) return;
  const deposits = yield* sql`
    SELECT d.id, d.invoice_no AS "invoiceNo", d.deposit_order_no AS "orderNo",
           ${sql.literal(DEPOSIT_LEFT("d"))}::float8 AS goods,
           ${sql.literal(DEPOSIT_LEFT_TAX("d"))}::float8 AS tax,
           l.customer_po AS "customerPo", l.tax_code AS "taxCode",
           l.tax_rate_pct::float8 AS "taxRatePct", l.income_account AS "incomeAccount"
    FROM invoices d JOIN invoice_lines l ON l.invoice_id = d.id AND l.line_no = 1
    WHERE ${sql.in(
      "d.id",
      held.map((d) => d.id),
    )}
    ORDER BY d.id
  `.pipe(Effect.flatMap(decodeDeposits), Effect.orDie);
  const [next] = yield* sql`
    SELECT coalesce(max(line_no), 0)::int + 1 AS "lineNo" FROM invoice_lines
    WHERE invoice_id = ${invoiceId}
  `.pipe(Effect.flatMap(decodeNext), Effect.orDie);
  let lineNo = next!.lineNo;
  const left = new Map(
    deposits.map((d) => [d.id, { goods: cents(d.goods), tax: cents(d.tax) }] as const),
  );

  for (const order of billed) {
    let goodsRoom = cents(order.goods);
    let totalRoom = goodsRoom + cents(order.tax);
    for (const deposit of deposits) {
      const before = taken.find((t) => t.depositId === deposit.id && t.orderNo === order.orderNo);
      const most = deposit.orderNo === order.orderNo ? undefined : cents(before?.goods ?? 0);
      const has = left.get(deposit.id)!;
      const share = depositShare(has, { goods: goodsRoom, total: totalRoom }, most);
      if (share.goods === 0) continue;
      goodsRoom -= share.goods;
      totalRoom -= share.goods + share.tax;
      left.set(deposit.id, { goods: has.goods - share.goods, tax: has.tax - share.tax });
      yield* insertLine({
        invoiceId,
        lineNo: lineNo++,
        depositInvoiceId: deposit.id,
        salesOrderNo: order.orderNo,
        customerPo: deposit.customerPo,
        description: `Less deposit, invoice ${deposit.invoiceNo}`,
        quantity: 1,
        price: -share.goods / 100,
        priceUnitCode: "EAC",
        goodsValue: -share.goods / 100,
        taxCode: deposit.taxCode,
        taxRatePct: deposit.taxRatePct,
        // Never "-0".
        taxValue: share.tax === 0 ? 0 : -share.tax / 100,
        costPrice: 0,
        isCharge: true,
        chargeFor: "deposits",
        // The account the deposit went to, whatever Setup says by now, so it comes back to nothing.
        ...(deposit.incomeAccount === null ? {} : { incomeAccount: deposit.incomeAccount }),
      });
    }
  }
});
