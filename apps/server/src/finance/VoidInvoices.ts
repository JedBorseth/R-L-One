import { type ListVoidInvoicesPayload, VoidInvoice } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { rowsAs } from "../shared/rows.ts";
import { given } from "../shared/sqlParts.ts";

const readRows = rowsAs(VoidInvoice);

/**
 * Invoice and credit note numbers that are void, and why: an auditor asks about every number
 * missing from what was posted.
 */
export class VoidInvoices extends Context.Service<VoidInvoices>()("rl-one/finance/VoidInvoices", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const list = Effect.fn("VoidInvoices.list")(function* (input: ListVoidInvoicesPayload) {
      return yield* sql`
          SELECT i.invoice_no AS "invoiceNo", i.type, i.invoice_date::text AS "invoiceDate",
                 i.customer_code AS "customerCode", c.name AS "customerName",
                 i.total::float8 AS total, i.currency_code AS "currencyCode",
                 i.exchange_rate::float8 AS "exchangeRate",
                 i.despatch_no AS "despatchNo", i.issued_at IS NOT NULL AS issued,
                 i.void_reason AS reason, i.voided_at AS "voidedAt",
                 coalesce(nullif(u.name, ''), u.email) AS "voidedBy"
          FROM invoices i
          JOIN customers c ON c.code = i.customer_code
          LEFT JOIN auth_user u ON u.id = i.voided_by
          WHERE i.status = 'void' AND ${sql.and(
            given(
              input.from && sql`i.invoice_date >= ${input.from}::date`,
              input.to && sql`i.invoice_date <= ${input.to}::date`,
            ),
          )}
          ORDER BY i.invoice_no
        `.pipe(readRows);
    });

    return { list };
  }),
}) {
  static readonly layer = Layer.effect(VoidInvoices, VoidInvoices.make);
}
