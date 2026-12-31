import { chargedTaxes, taxOnTotal } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { loadTaxCodes } from "../finance/taxCodes.ts";
import { cents, creditableLines } from "./creditValues.ts";

const decodeLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      taxCode: Schema.NullOr(Schema.String),
      ratePct: Schema.Number,
      goods: Schema.Number,
      tax: Schema.Number,
      takesDeposit: Schema.Boolean,
      /** Tax alone, or a tax recorded by tax: it is no share of the goods. */
      byItself: Schema.Boolean,
      credited: Schema.Boolean,
      creditedLineId: Schema.NullOr(Schema.Int),
      creditedInvoiceId: Schema.NullOr(Schema.Int),
    }),
  ),
);

/**
 * Works an invoice's or credit note's tax out for each tax on the total it is charged on, as
 * QuickBooks Online does (`taxOnTotal`), and shares it over the lines, so the lines add up to it.
 * A line keeps its tax when it takes off a deposit (the deposit was taxed on its own invoice) or
 * has been credited, and so does one that credits the last of its invoice line, or tax alone:
 * credits add up to what was billed. Lines that take off a deposit are left out of the total
 * with `deposits: false`, to work out what the deposit can come off.
 */
export const settleTax = Effect.fn("settleTax")(function* (
  sql: SqlClient.SqlClient,
  invoiceId: number,
  { deposits }: { readonly deposits: boolean } = { deposits: true },
) {
  const all = yield* sql`
    SELECT l.id, l.tax_code AS "taxCode", l.tax_rate_pct::float8 AS "ratePct",
           l.goods_value::float8 AS goods, l.tax_value::float8 AS tax,
           l.deposit_invoice_id IS NOT NULL AS "takesDeposit",
           (l.tax_credit OR l.tax_split IS NOT NULL) AS "byItself",
           EXISTS (SELECT 1 FROM invoice_lines cl JOIN invoices cn ON cn.id = cl.invoice_id
                   WHERE cl.credited_line_id = l.id AND cn.status <> 'void') AS credited,
           l.credited_line_id AS "creditedLineId", i.credited_invoice_id AS "creditedInvoiceId"
    FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
    WHERE l.invoice_id = ${invoiceId}
    ORDER BY l.line_no
  `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
  if (!all.some((line) => line.ratePct !== 0)) return;
  const creditedInvoiceId = all[0]!.creditedInvoiceId;
  const creditable =
    creditedInvoiceId === null
      ? undefined
      : yield* creditableLines(sql, creditedInvoiceId, invoiceId);
  const codes = yield* loadTaxCodes(sql);
  const lines = all.flatMap((line) => {
    if (line.byItself || (line.takesDeposit && !deposits)) return [];
    const from = line.creditedLineId === null ? undefined : creditable?.get(line.creditedLineId);
    if (from?.taxAlone) return [];
    const code = line.taxCode === null ? undefined : codes.get(line.taxCode);
    const goods = cents(line.goods);
    const last = from !== undefined && goods === cents(from.goodsValue) - cents(from.creditedGoods);
    return [
      {
        id: line.id,
        tax: cents(line.tax),
        taxCode: line.taxCode,
        ratePct: line.ratePct,
        taxes: chargedTaxes(
          code && { name: code.description, attributes: code.attributes },
          line.ratePct,
        ),
        goods,
        fixedTax: line.takesDeposit || line.credited || last ? cents(line.tax) : undefined,
        mostTax: from && cents(from.taxValue) - cents(from.creditedTax),
      },
    ];
  });
  const taxes = taxOnTotal(lines);
  const changed = lines.flatMap(({ id, tax }, i) =>
    tax === taxes[i] ? [] : [{ id, tax: taxes[i]! / 100 }],
  );
  if (changed.length === 0) return;
  yield* sql`
    UPDATE invoice_lines l SET tax_value = v.tax
    FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) AS v(id integer, tax numeric)
    WHERE l.id = v.id
  `.pipe(Effect.orDie);
});
