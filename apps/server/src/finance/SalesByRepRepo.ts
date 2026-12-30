import {
  CommissionSettings,
  RepInvoice,
  type RepSales,
  type SalesByRep,
  type SalesByRepPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const QueriedInvoice = Schema.Struct({
  ...RepInvoice.fields,
  repName: Schema.String,
  commissionPct: Schema.NullOr(Schema.Number),
});
const decodeInvoices = Schema.decodeUnknownEffect(Schema.Array(QueriedInvoice));
const decodeSettings = Schema.decodeUnknownEffect(Schema.Array(CommissionSettings));

const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);

const cents = (value: number) => Math.round(value * 100);

/**
 * Matches a description with one of `words` as a whole word, or its plural; none match null.
 * `substring` with it gives the word. In any case: `(?i)`.
 */
const wordPattern = (words: ReadonlyArray<string>): string | null =>
  words.length === 0
    ? null
    : `(?i)\\m(${words.map((word) => word.replace(/[^\p{L}\p{N} ]/gu, "\\$&")).join("|")})(?:s|es)?\\M`;

const byRep = (invoices: ReadonlyArray<typeof QueriedInvoice.Type>): ReadonlyArray<RepSales> => {
  const groups = new Map<string | null, Array<typeof QueriedInvoice.Type>>();
  for (const invoice of invoices) {
    const group = groups.get(invoice.repCode);
    if (group) group.push(invoice);
    else groups.set(invoice.repCode, [invoice]);
  }
  return [...groups].map(([repCode, rows]) => {
    const { repName, commissionPct } = rows[0]!;
    const sum = (key: "goods" | "leftOut" | "base") =>
      rows.reduce((total, row) => total + cents(row[key]), 0);
    const creditNotes = rows.filter((row) => row.type === "credit_note").length;
    return {
      repCode,
      repName,
      invoices: rows.length - creditNotes,
      creditNotes,
      goods: sum("goods") / 100,
      leftOut: sum("leftOut") / 100,
      base: sum("base") / 100,
      commissionPct,
      commission:
        commissionPct === null ? null : Math.round((sum("base") * commissionPct) / 100) / 100,
    };
  });
};

/** Sales by rep, from the rep kept on each invoice at issue (docs/finance.md). */
export class SalesByRepRepo extends Context.Service<
  SalesByRepRepo,
  {
    readonly report: (input: SalesByRepPayload) => Effect.Effect<SalesByRep, ValidationFailed>;
    readonly settings: Effect.Effect<CommissionSettings>;
    readonly updateSettings: (input: CommissionSettings) => Effect.Effect<CommissionSettings>;
  }
>()("rl-one/finance/SalesByRepRepo") {
  static readonly layer = Layer.effect(
    SalesByRepRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const columns = sql`commission_excluded_words AS "excludedWords"`;

      const settings = sql`SELECT ${columns} FROM system_parameters`.pipe(
        Effect.flatMap(decodeSettings),
        Effect.orDie,
        Effect.map((rows) => rows[0]!),
      );

      const updateSettings = Effect.fn("SalesByRepRepo.updateSettings")(function* (
        input: CommissionSettings,
      ) {
        const words = [...new Set(input.excludedWords.map((word) => word.toLowerCase()))];
        const [row] = yield* sql`
          INSERT INTO system_parameters (id, commission_excluded_words, updated_at)
          VALUES (true, ${words}, now())
          ON CONFLICT (id) DO UPDATE
          SET commission_excluded_words = excluded.commission_excluded_words, updated_at = now()
          RETURNING ${columns}
        `.pipe(Effect.flatMap(decodeSettings), Effect.orDie);
        return row!;
      });

      const report = Effect.fn("SalesByRepRepo.report")(function* ({
        from,
        to,
      }: SalesByRepPayload) {
        if (from > to) {
          return yield* new ValidationFailed({ message: "The from date is after the to date" });
        }
        const { excludedWords } = yield* settings;
        const pattern = wordPattern(excludedWords);
        const rows = yield* sql`
          WITH lines AS (
            SELECT l.invoice_id, l.line_no, l.description,
                   round(l.goods_value * coalesce(i.exchange_rate, 1), 2)
                     * CASE WHEN i.type = 'credit_note' THEN -1 ELSE 1 END AS value,
                   -- What left it out, or null. A credited line counts as the line it credits
                   -- did. An item always earns commission, whatever it is called; a charge item
                   -- says for itself, and only a charge with none goes by its words.
                   CASE
                     WHEN c.charge_type IS NOT NULL THEN
                       CASE WHEN ct.attributes @> '{"noCommission": true}'
                            THEN 'charge item ' || c.charge_type END
                     WHEN c.charge_for = 'freight' THEN 'BOL freight'
                     WHEN c.charge_for = 'pallets' THEN 'BOL pallets'
                     WHEN c.is_charge OR (c.part_id IS NULL AND c.sales_order_line_id IS NULL)
                       THEN 'word "' || lower(substring(c.description FROM ${pattern}::text)) || '"'
                   END AS left_out_by
            FROM invoices i
            JOIN invoice_lines l ON l.invoice_id = i.id
            JOIN invoice_lines c ON c.id = coalesce(l.credited_line_id, l.id)
            LEFT JOIN reference_codes ct ON ct.kind = c.charge_type_k AND ct.code = c.charge_type
            WHERE i.status IN ('issued', 'posted')
              AND i.invoice_date BETWEEN ${from}::date AND ${to}::date
          ), sums AS (
            SELECT invoice_id, sum(value) AS goods,
                   coalesce(sum(value) FILTER (WHERE left_out_by IS NOT NULL), 0) AS left_out,
                   coalesce(string_agg(description || ' (' || left_out_by || ')', ', '
                                       ORDER BY line_no)
                              FILTER (WHERE left_out_by IS NOT NULL), '') AS left_out_lines
            FROM lines GROUP BY invoice_id
          )
          SELECT i.rep_code AS "repCode",
                 CASE WHEN i.rep_code IS NULL THEN 'No rep'
                      ELSE coalesce(nullif(r.description, ''), i.rep_code) END AS "repName",
                 CASE WHEN jsonb_typeof(r.attributes->'commissionPct') = 'number'
                      THEN (r.attributes->>'commissionPct')::float8 END AS "commissionPct",
                 i.invoice_no AS "invoiceNo", i.type, i.invoice_date::text AS "invoiceDate",
                 i.customer_code AS "customerCode", c.name AS "customerName",
                 s.goods::float8 AS goods, s.left_out::float8 AS "leftOut",
                 (s.goods - s.left_out)::float8 AS base, s.left_out_lines AS "leftOutLines"
          FROM sums s
          JOIN invoices i ON i.id = s.invoice_id
          JOIN customers c ON c.code = i.customer_code
          LEFT JOIN reference_codes r ON r.kind = 'rep' AND r.code = i.rep_code
          ORDER BY i.rep_code IS NULL, "repName", i.rep_code, i.invoice_date, i.invoice_no
        `.pipe(Effect.flatMap(decodeInvoices), Effect.orDie);
        const items = yield* sql`
          SELECT code FROM reference_codes
          WHERE kind = 'charge_type' AND attributes @> '{"noCommission": true}'
          ORDER BY code
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
        return {
          reps: byRep(rows),
          invoices: rows.map(({ repName: _name, commissionPct: _pct, ...invoice }) => invoice),
          excludedItems: items.map((item) => item.code),
          excludedWords,
        };
      });

      return SalesByRepRepo.of({ report, settings, updateSettings });
    }),
  );
}
