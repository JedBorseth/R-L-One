import {
  BUSINESS_TIME_ZONE,
  type InvoiceExportPayload,
  InvoiceExportRow,
  PostingException,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { dueDate } from "../invoicing/dueDate.ts";
import { CHANGED_SINCE_EXPORT } from "../invoicing/InvoiceStore.ts";
import { type TaxCodeInfo, taxBreakdown } from "../invoicing/taxBreakdown.ts";
import { HOME_CURRENCY } from "../sales/currency.ts";
import { groupBy } from "../shared/groupBy.ts";
import { invalid } from "../shared/refusals.ts";
import { rowsAs } from "../shared/rows.ts";
import { postingTotals } from "./postingTotals.ts";
import { loadTaxCodes } from "./taxCodes.ts";

const { invoiceTaxes: _invoiceTaxes, dueOn: _dueOn, ...rowFields } = InvoiceExportRow.fields;
const QueriedRow = Schema.Struct({
  ...rowFields,
  taxSplit: Schema.NullOr(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.Number })),
  ),
  price: Schema.Number,
  goodsValue: Schema.Number,
  taxValue: Schema.Number,
  costPrice: Schema.Number,
  invoiceGoods: Schema.Number,
  invoiceTax: Schema.Number,
  invoiceTotal: Schema.Number,
});
const readExceptions = rowsAs(PostingException);
const readRows = rowsAs(QueriedRow);

const cents = (value: number) => Math.round(value * 100);

/**
 * An invoice's tax by tax name (GST, PST, HST, QST), split as its printed summary is and
 * added up across codes. Taxes at 0% are left out. Credit notes come back negative, as the
 * rows' money does.
 */
const taxesOf = (
  lines: ReadonlyArray<typeof QueriedRow.Type>,
  codes: ReadonlyMap<string, TaxCodeInfo>,
) => {
  const sign = lines[0]!.type === "credit_note" ? -1 : 1;
  const taxes = taxBreakdown(
    lines.map((l) => ({
      taxCode: l.taxCode === "" ? null : l.taxCode,
      taxRatePct: l.taxRatePct,
      goodsValue: sign * l.goodsValue,
      taxValue: sign * l.taxValue,
      taxSplit: l.taxSplit,
    })),
    codes,
  );
  const sums = new Map<string, number>();
  for (const t of taxes) {
    if (t.ratePct === 0) continue;
    sums.set(t.name, (sums.get(t.name) ?? 0) + cents(t.taxValue ?? 0));
  }
  return [...sums].map(([name, value]) => ({ name, taxValue: (sign * value) / 100 }));
};

/** More than this is not one accounting hand-off: narrow the dates. */
export const EXPORT_ROW_LIMIT = 50_000;

/**
 * PCKs013 Export Invoice Details: issued and posted invoices and credit notes, one row per
 * line with the header's values. Credit notes count negative (quantity and money), so a
 * file's columns add up to what was billed.
 */
export class InvoiceExportRepo extends Context.Service<InvoiceExportRepo>()(
  "rl-one/finance/InvoiceExportRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const rows = Effect.fn("InvoiceExportRepo.rows")(function* (input: InvoiceExportPayload) {
        const byNumber = input.invoiceNos !== undefined;
        if (!byNumber && (input.from === undefined || input.to === undefined)) {
          return yield* invalid(
            "Give a date range (from and to), or the invoice numbers to export",
          );
        }
        if (!byNumber && input.from! > input.to!) {
          return yield* invalid("The from date is after the to date");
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
                 i.invoice_date::text AS "invoiceDate",
                 CASE WHEN i.type = 'credit_note' THEN ''
                      ELSE coalesce(i.payment_terms, invoice_terms(i.type, coalesce(i.deposit_order_no, i.sales_order_no),
                                                         c.code, c.payment_terms)) END AS "paymentTerms",
                 ${postedOn}::text AS "postedOn",
                 i.posting_ref AS "postingRef", i.period_year_no AS "periodYearNo",
                 i.period_no AS "periodNo", i.customer_code AS "customerCode",
                 c.name AS "customerName", i.currency_code AS "currencyCode",
                 i.exchange_rate::float8 AS "exchangeRate",
                 i.despatch_no AS "despatchNo", ci.invoice_no AS "creditedInvoiceNo",
                 i.on_account AS "onAccount", i.old_invoice_no AS "oldInvoiceNo",
                 i.narrative, l.line_no AS "lineNo", l.sales_order_no AS "orderNo",
                 coalesce(nullif(l.customer_po, ''), i.customer_po) AS "customerPo", coalesce(p.part_no, '') AS "partNo",
                 l.description, l.is_charge AS "isCharge",
                 l.tax_credit AS "taxCredit", l.tax_split AS "taxSplit",
                 coalesce(l.income_account, '') AS "incomeAccount",
                 coalesce(ia.description, '') AS "incomeAccountName",
                 (s.sign * l.quantity)::float8 AS quantity, l.price::float8 AS price,
                 l.price_unit_code AS "priceUnitCode",
                 (s.sign * l.goods_value)::float8 AS "goodsValue",
                 coalesce(l.tax_code, '') AS "taxCode", l.tax_rate_pct::float8 AS "taxRatePct",
                 (s.sign * l.tax_value)::float8 AS "taxValue",
                 l.cost_price::float8 AS "costPrice",
                 -- What the goods are charged to: a charge has none.
                 (CASE WHEN l.is_charge THEN ''
                       ELSE coalesce(nullif(pa.own_cost, ''), pa.rule_cost, '') END)
                   AS "costAccount",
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
          LEFT JOIN part_accounts pa ON pa.part_id = l.part_id
          LEFT JOIN reference_codes ia
            ON ia.kind = l.income_account_k AND ia.code = l.income_account
          WHERE i.status IN ('issued', 'posted') AND ${sql.and(filters)}
          ORDER BY i.invoice_no, l.line_no
          LIMIT ${EXPORT_ROW_LIMIT + 1}
        `.pipe(readRows);
        if (found.length > EXPORT_ROW_LIMIT) {
          return yield* invalid(
            `More than ${EXPORT_ROW_LIMIT.toLocaleString("en-CA")} lines: export a shorter date range`,
          );
        }
        const codes = yield* loadTaxCodes(sql);
        const taxes = new Map(
          [...groupBy(found, (row) => row.invoiceNo)].map(([invoiceNo, lines]) => [
            invoiceNo,
            taxesOf(lines, codes),
          ]),
        );
        return found.map(({ taxSplit: _, ...row }) => ({
          ...row,
          dueOn: dueDate(row.paymentTerms, row.invoiceDate) as InvoiceExportRow["dueOn"],
          invoiceTaxes: taxes.get(row.invoiceNo)!,
        }));
      });

      /** What those rows come to, and the documents among them to look at first. */
      const totals = Effect.fn("InvoiceExportRepo.totals")(function* (input: InvoiceExportPayload) {
        const found = yield* rows(input);
        const byInvoice = groupBy(found, (row) => row.invoiceNo);
        // One amended before accounting had it is in the file as it is now: only a change after
        // they were given it leaves QuickBooks with old values.
        const changed =
          byInvoice.size === 0
            ? []
            : yield* sql`
                SELECT i.invoice_no AS id, i.invoice_no::text AS "documentNo", c.name,
                       i.invoice_date::text AS date, 'changed_since_export' AS problem,
                       (i.exported_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date::text || ' / '
                         || (max(a.amended_at) AT TIME ZONE ${BUSINESS_TIME_ZONE})::date::text
                         AS detail
                FROM invoice_amendments a
                JOIN invoices i ON i.id = a.invoice_id
                JOIN customers c ON c.code = i.customer_code
                WHERE i.invoice_no IN ${sql.in([...byInvoice.keys()])} AND a.field <> 'status'
                  AND ${sql.literal(CHANGED_SINCE_EXPORT)}
                GROUP BY i.id, c.name
              `.pipe(readExceptions);
        const documentOf = (row: (typeof found)[number]) => ({
          id: row.invoiceNo,
          documentNo: String(row.invoiceNo),
          name: row.customerName,
          date: row.invoiceDate,
        });
        const unbalanced = [...byInvoice.values()].flatMap((lines) => {
          const row = lines[0]!;
          const goods = lines.reduce((sum, line) => sum + cents(line.goodsValue), 0);
          const tax = lines.reduce((sum, line) => sum + cents(line.taxValue), 0);
          return goods === cents(row.invoiceGoods) &&
            tax === cents(row.invoiceTax) &&
            goods + tax === cents(row.invoiceTotal)
            ? []
            : [
                {
                  ...documentOf(row),
                  problem: "out_of_balance" as const,
                  detail: `${((goods + tax) / 100).toFixed(2)} / ${row.invoiceTotal.toFixed(2)}`,
                },
              ];
        });
        return postingTotals(
          found.map((row) => ({
            ...documentOf(row),
            isCredit: row.type === "credit_note",
            currencyCode: row.currencyCode,
            rate: row.currencyCode === HOME_CURRENCY ? 1 : row.exchangeRate,
            account: row.incomeAccount,
            accountName: row.incomeAccountName,
            lineName: `${row.lineNo}: ${row.partNo || row.description}`,
            net: row.goodsValue,
            taxCode: row.taxCode,
            tax: row.taxValue,
          })),
          { taxOf: (line) => ({ taxCode: line.taxCode, taxCodeName: "", tax: line.tax }) },
          [...changed, ...unbalanced],
        );
      });

      return { rows, totals };
    }),
  },
) {
  static readonly layer = Layer.effect(InvoiceExportRepo, InvoiceExportRepo.make);
}
