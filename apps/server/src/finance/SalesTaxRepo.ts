import {
  type IsoDate,
  type SalesTaxLine,
  type SalesTaxPaid,
  type SalesTaxSummary,
  type SalesTaxTotal,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { taxBreakdown } from "../invoicing/taxBreakdown.ts";
import { HOME_CURRENCY } from "../sales/currency.ts";
import { loadTaxCodes } from "./taxCodes.ts";

/** One document's lines at one tax code and rate, in its own currency. */
const GroupRow = Schema.Struct({
  invoiceNo: Schema.Int,
  isCredit: Schema.Boolean,
  /** C$ per one unit of its currency: 1 in C$, null when a foreign one has none. */
  rate: Schema.NullOr(Schema.Number),
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
  goodsValue: Schema.Number,
  taxValue: Schema.Number,
  /** The taxes it is made of where that is recorded: a credit of one tax alone. */
  taxSplit: Schema.NullOr(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.Number })),
  ),
});
/** One supplier invoice's tax at one code; `taxCode` null for one with no tax recorded. */
const PaidRow = Schema.Struct({
  id: Schema.Int,
  rate: Schema.NullOr(Schema.Number),
  taxCode: Schema.NullOr(Schema.String),
  taxValue: Schema.Number,
});
const decodePaid = Schema.decodeUnknownEffect(Schema.Array(PaidRow));
const decodeGroups = Schema.decodeUnknownEffect(Schema.Array(GroupRow));
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));

const text = new Intl.Collator("en", { numeric: true });

/** Cents while adding up, so thousands of invoices add without drift. */
interface Sums {
  readonly line: Pick<SalesTaxLine, "name" | "ratePct" | "taxCode" | "taxCodeName">;
  invoicedGoods: number;
  creditedGoods: number;
  invoicedTax: number;
  creditedTax: number;
}

/**
 * What the GST and PST returns need: the tax charged on issued and posted invoices by invoice
 * date, less credit notes, in C$. The invoice export repeats an invoice's tax on each of its
 * lines, so adding its tax columns up counts one with three lines three times; this counts each
 * document once. Beside it, the tax on the suppliers' invoices counted in the same dates
 * (`accounting_date`), split the same way.
 */
export class SalesTaxRepo extends Context.Service<
  SalesTaxRepo,
  {
    readonly summary: (input: {
      readonly from: IsoDate;
      readonly to: IsoDate;
    }) => Effect.Effect<SalesTaxSummary, ValidationFailed>;
  }
>()("rl-one/finance/SalesTaxRepo") {
  static readonly layer = Layer.effect(
    SalesTaxRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const summary = Effect.fn("SalesTaxRepo.summary")(function* (input: {
        readonly from: IsoDate;
        readonly to: IsoDate;
      }) {
        if (input.from > input.to) {
          return yield* new ValidationFailed({ message: "The from date is after the to date" });
        }
        const dated = sql`i.invoice_date BETWEEN ${input.from}::date AND ${input.to}::date`;
        const groups = yield* sql`
          SELECT i.invoice_no AS "invoiceNo", i.type = 'credit_note' AS "isCredit",
                 (CASE WHEN i.currency_code = ${HOME_CURRENCY} THEN 1
                       ELSE i.exchange_rate END)::float8 AS rate,
                 l.tax_code AS "taxCode", l.tax_rate_pct::float8 AS "taxRatePct",
                 sum(l.goods_value)::float8 AS "goodsValue", sum(l.tax_value)::float8 AS "taxValue",
                 (array_agg(l.tax_split))[1] AS "taxSplit"
          FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id
          WHERE i.status IN ('issued', 'posted') AND ${dated}
          -- A line whose taxes are recorded stands alone.
          GROUP BY i.id, l.tax_code, l.tax_rate_pct,
                   CASE WHEN l.tax_split IS NOT NULL THEN l.id END
          ORDER BY i.invoice_no, min(l.line_no)
        `.pipe(Effect.flatMap(decodeGroups), Effect.orDie);
        const [pending] = yield* sql`
          SELECT count(*)::int AS count FROM invoices i WHERE i.status = 'pending' AND ${dated}
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        const codes = yield* loadTaxCodes(sql);

        const paidRows = yield* sql`
          SELECT pi.id, supplier_invoice_rate(pi.id)::float8 AS rate, tx.tax_code AS "taxCode",
                 coalesce(tx.tax_value, 0)::float8 AS "taxValue"
          FROM purchase_invoices pi LEFT JOIN purchase_invoice_taxes tx ON tx.invoice_id = pi.id
          WHERE pi.accounting_date BETWEEN ${input.from}::date AND ${input.to}::date
          ORDER BY pi.id, tx.tax_code
        `.pipe(Effect.flatMap(decodePaid), Effect.orDie);
        const paidTaxes = new Map<string, number>();
        const paidWithoutRate = new Set<number>();
        for (const row of paidRows) {
          if (row.taxCode === null || row.taxValue === 0) continue;
          if (row.rate === null) {
            paidWithoutRate.add(row.id);
            continue;
          }
          const taxValue = Math.round(row.taxValue * row.rate * 100) / 100;
          // The supplier's printed amount, at the code's own rate, so GST + PST splits in two.
          const taxRatePct = codes.get(row.taxCode)?.attributes.ratePct ?? 0;
          for (const part of taxBreakdown(
            [{ taxCode: row.taxCode, taxRatePct, goodsValue: 0, taxValue }],
            codes,
          )) {
            const cents = Math.round((part.taxValue ?? 0) * 100);
            paidTaxes.set(part.name, (paidTaxes.get(part.name) ?? 0) + cents);
          }
        }

        const sums = new Map<string, Sums>();
        const invoices = new Set<number>();
        const creditNotes = new Set<number>();
        const withoutRate = new Set<number>();
        let sales = 0;
        // A document's codes are split together, so each tax is what the document prints.
        const documents = new Map<number, Array<(typeof groups)[number]>>();
        for (const group of groups) {
          const document = documents.get(group.invoiceNo) ?? [];
          document.push(group);
          documents.set(group.invoiceNo, document);
        }
        for (const [invoiceNo, document] of documents) {
          const { rate, isCredit } = document[0]!;
          if (rate === null) {
            withoutRate.add(invoiceNo);
            continue;
          }
          (isCredit ? creditNotes : invoices).add(invoiceNo);
          // To Canadian cents before the split, so its parts add up to the tax as converted.
          const inHome = (value: number) => Math.round(value * rate * 100) / 100;
          const converted = document.map((group) => ({
            ...group,
            goodsValue: inHome(group.goodsValue),
            taxValue: inHome(group.taxValue),
            taxSplit:
              group.taxSplit?.map((part) => ({ ...part, value: inHome(part.value) })) ?? null,
          }));
          for (const { goodsValue } of converted) {
            sales += (isCredit ? -1 : 1) * Math.round(goodsValue * 100);
          }
          for (const tax of taxBreakdown(converted, codes)) {
            const taxCode = tax.taxCode ?? "";
            const key = `${taxCode}|${tax.name}|${tax.ratePct}`;
            const sum = sums.get(key) ?? {
              line: {
                name: tax.name,
                ratePct: tax.ratePct,
                taxCode,
                taxCodeName: codes.get(taxCode)?.description ?? "",
              },
              invoicedGoods: 0,
              creditedGoods: 0,
              invoicedTax: 0,
              creditedTax: 0,
            };
            const goodsCents = Math.round((tax.goodsValue ?? 0) * 100);
            const taxCents = Math.round((tax.taxValue ?? 0) * 100);
            if (isCredit) {
              sum.creditedGoods += goodsCents;
              sum.creditedTax += taxCents;
            } else {
              sum.invoicedGoods += goodsCents;
              sum.invoicedTax += taxCents;
            }
            sums.set(key, sum);
          }
        }

        const lines = [...sums.values()]
          .map(
            (s): SalesTaxLine => ({
              ...s.line,
              invoicedGoods: s.invoicedGoods / 100,
              creditedGoods: s.creditedGoods / 100,
              goods: (s.invoicedGoods - s.creditedGoods) / 100,
              invoicedTax: s.invoicedTax / 100,
              creditedTax: s.creditedTax / 100,
              tax: (s.invoicedTax - s.creditedTax) / 100,
            }),
          )
          .sort((a, b) => text.compare(a.name, b.name) || text.compare(a.taxCode, b.taxCode));
        const taxes = new Map<string, { taxable: number; tax: number }>();
        for (const line of lines) {
          if (line.ratePct === 0) continue;
          const total = taxes.get(line.name) ?? { taxable: 0, tax: 0 };
          total.taxable += Math.round(line.goods * 100);
          total.tax += Math.round(line.tax * 100);
          taxes.set(line.name, total);
        }
        return {
          lines,
          taxes: [...taxes].map(
            ([name, t]): SalesTaxTotal => ({ name, taxable: t.taxable / 100, tax: t.tax / 100 }),
          ),
          sales: sales / 100,
          invoiceCount: invoices.size,
          creditNoteCount: creditNotes.size,
          pendingCount: pending?.count ?? 0,
          withoutRate: [...withoutRate],
          paid: {
            taxes: [...paidTaxes]
              .map(([name, tax]): SalesTaxPaid => ({ name, tax: tax / 100 }))
              .sort((a, b) => text.compare(a.name, b.name)),
            invoiceCount: new Set(paidRows.map((row) => row.id)).size,
            withoutTax: paidRows.filter((row) => row.taxCode === null).length,
            withoutRate: paidWithoutRate.size,
          },
        };
      });

      return SalesTaxRepo.of({ summary });
    }),
  );
}
