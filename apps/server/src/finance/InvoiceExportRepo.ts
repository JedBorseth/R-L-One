import {
  BUSINESS_TIME_ZONE,
  type InvoiceExportPayload,
  InvoiceExportRow,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const StoredRow = Schema.Struct({
  ...InvoiceExportRow.fields,
  price: Schema.Number,
  goodsValue: Schema.Number,
  taxValue: Schema.Number,
  costPrice: Schema.Number,
  invoiceGoods: Schema.Number,
  invoiceTax: Schema.Number,
  invoiceTotal: Schema.Number,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(StoredRow));

/** More than this is not one accounting hand-off: narrow the dates. */
export const EXPORT_ROW_LIMIT = 50_000;

/**
 * PCKs013 Export Invoice Details: issued and posted invoices and credit notes, one row per
 * line with the header's values. Credit notes count negative (quantity and money), so a
 * file's columns add up to what was billed.
 */
export class InvoiceExportRepo extends Context.Service<
  InvoiceExportRepo,
  {
    readonly rows: (
      input: InvoiceExportPayload,
    ) => Effect.Effect<ReadonlyArray<typeof StoredRow.Type>, ValidationFailed>;
  }
>()("rl-one/finance/InvoiceExportRepo") {
  static readonly layer = Layer.effect(
    InvoiceExportRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const rows = Effect.fn("InvoiceExportRepo.rows")(function* (input: InvoiceExportPayload) {
        const byNumber = input.invoiceNos !== undefined;
        if (!byNumber && (input.from === undefined || input.to === undefined)) {
          return yield* new ValidationFailed({
            message: "Give a date range (from and to), or the invoice numbers to export",
          });
        }
        if (!byNumber && input.from! > input.to!) {
          return yield* new ValidationFailed({ message: "The from date is after the to date" });
        }
        const postedOn = sql.literal(`(i.posted_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`);
        const filters = byNumber
          ? [sql`i.invoice_no IN ${sql.in(input.invoiceNos!)}`]
          : input.dateUsed === "posting"
            ? [
                sql`i.status = 'posted'`,
                sql`${postedOn} BETWEEN ${input.from!}::date AND ${input.to!}::date`,
              ]
            : [sql`i.invoice_date BETWEEN ${input.from!}::date AND ${input.to!}::date`];
        const found = yield* sql`
          SELECT i.invoice_no AS "invoiceNo", i.type, i.status,
                 i.invoice_date::text AS "invoiceDate", ${postedOn}::text AS "postedOn",
                 i.posting_ref AS "postingRef", i.period_year_no AS "periodYearNo",
                 i.period_no AS "periodNo", i.customer_code AS "customerCode",
                 c.name AS "customerName", i.currency_code AS "currencyCode",
                 i.despatch_no AS "despatchNo", ci.invoice_no AS "creditedInvoiceNo",
                 i.narrative, l.line_no AS "lineNo", l.sales_order_no AS "orderNo",
                 coalesce(nullif(l.customer_po, ''), i.customer_po) AS "customerPo", coalesce(p.part_no, '') AS "partNo",
                 l.description, l.is_charge AS "isCharge",
                 (s.sign * l.quantity)::float8 AS quantity, l.price::float8 AS price,
                 l.price_unit_code AS "priceUnitCode",
                 (s.sign * l.goods_value)::float8 AS "goodsValue",
                 coalesce(l.tax_code, '') AS "taxCode", l.tax_rate_pct::float8 AS "taxRatePct",
                 (s.sign * l.tax_value)::float8 AS "taxValue",
                 l.cost_price::float8 AS "costPrice",
                 (s.sign * i.goods_total)::float8 AS "invoiceGoods",
                 (s.sign * i.tax_total)::float8 AS "invoiceTax",
                 (s.sign * i.total)::float8 AS "invoiceTotal"
          FROM invoices i
          CROSS JOIN LATERAL (
            SELECT CASE WHEN i.type = 'credit_note' THEN -1 ELSE 1 END AS sign
          ) s
          JOIN invoice_lines l ON l.invoice_id = i.id
          JOIN customers c ON c.code = i.customer_code
          LEFT JOIN invoices ci ON ci.id = i.credited_invoice_id
          LEFT JOIN parts p ON p.id = l.part_id
          WHERE i.status IN ('issued', 'posted') AND ${sql.and(filters)}
          ORDER BY i.invoice_no, l.line_no
          LIMIT ${EXPORT_ROW_LIMIT + 1}
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        if (found.length > EXPORT_ROW_LIMIT) {
          return yield* new ValidationFailed({
            message: `More than ${EXPORT_ROW_LIMIT.toLocaleString("en-CA")} lines: export a shorter date range`,
          });
        }
        return found;
      });

      return InvoiceExportRepo.of({ rows });
    }),
  );
}
