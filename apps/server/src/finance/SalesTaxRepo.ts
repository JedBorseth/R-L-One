import {
  type IsoDate,
  type SalesTaxLine,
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
});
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
 * document once.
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
                 sum(l.goods_value)::float8 AS "goodsValue", sum(l.tax_value)::float8 AS "taxValue"
          FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id
          WHERE i.status IN ('issued', 'posted') AND ${dated}
          GROUP BY i.id, l.tax_code, l.tax_rate_pct
          ORDER BY i.invoice_no, min(l.line_no)
        `.pipe(Effect.flatMap(decodeGroups), Effect.orDie);
        const [pending] = yield* sql`
          SELECT count(*)::int AS count FROM invoices i WHERE i.status = 'pending' AND ${dated}
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        const codes = yield* loadTaxCodes(sql);

        const sums = new Map<string, Sums>();
        const invoices = new Set<number>();
        const creditNotes = new Set<number>();
        const withoutRate = new Set<number>();
        let sales = 0;
        for (const group of groups) {
          if (group.rate === null) {
            withoutRate.add(group.invoiceNo);
            continue;
          }
          (group.isCredit ? creditNotes : invoices).add(group.invoiceNo);
          // To Canadian cents before the split, so its parts add up to the tax as converted.
          const { rate, isCredit } = group;
          const inHome = (value: number) => Math.round(value * rate * 100) / 100;
          const goods = inHome(group.goodsValue);
          sales += (isCredit ? -1 : 1) * Math.round(goods * 100);
          for (const tax of taxBreakdown(
            [{ ...group, goodsValue: goods, taxValue: inHome(group.taxValue) }],
            codes,
          )) {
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
        };
      });

      return SalesTaxRepo.of({ summary });
    }),
  );
}
