import { AccountingExport, type AccountingExportKind } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CHANGED_SINCE_EXPORT } from "../invoicing/InvoiceStore.ts";
import { actorId } from "../shared/Actor.ts";

/**
 * SQL: accounting was given supplier invoice `pi` and what it keys of it has changed since. The
 * fingerprint is kept when it is given or corrected, so one put back as it was is not changed.
 */
export const SUPPLIER_CHANGED_SINCE_EXPORT = `
  (pi.exported_at IS NOT NULL
   AND pi.exported_fingerprint IS DISTINCT FROM supplier_invoice_fingerprint(pi.id))`;

/**
 * Keeps what accounting was given: `ids` are `invoices.id` or `purchase_invoices.id`. Joins the
 * caller's transaction. Void invoices are left out, as they are of the file.
 */
export const recordAccountingExport = Effect.fn("finance.recordAccountingExport")(function* (
  sql: SqlClient.SqlClient,
  made: {
    readonly kind: AccountingExportKind;
    readonly reason: AccountingExport["reason"];
    readonly reference?: string;
  },
  ids: ReadonlyArray<number>,
) {
  if (ids.length === 0) return;
  const documents =
    made.kind === "invoices"
      ? sql`SELECT i.id AS invoice_id, NULL::integer AS purchase_invoice_id,
                   i.invoice_no::text AS document_no, i.customer_code AS account_code,
                   NULL::text AS fingerprint
            FROM invoices i WHERE i.id IN ${sql.in(ids)} AND i.status <> 'void'`
      : sql`SELECT NULL::integer AS invoice_id, pi.id AS purchase_invoice_id,
                   pi.invoice_no AS document_no, pi.supplier_code AS account_code,
                   supplier_invoice_fingerprint(pi.id) AS fingerprint
            FROM purchase_invoices pi WHERE pi.id IN ${sql.in(ids)}`;
  yield* sql`
    WITH docs AS (${documents}), made AS (
      INSERT INTO accounting_exports (kind, reason, reference, made_by)
      SELECT ${made.kind}, ${made.reason}, ${made.reference ?? ""}, ${yield* actorId}
      WHERE EXISTS (SELECT 1 FROM docs)
      RETURNING id
    )
    INSERT INTO accounting_export_documents (export_id, invoice_id, purchase_invoice_id,
                                             document_no, account_code, fingerprint)
    SELECT made.id, docs.invoice_id, docs.purchase_invoice_id, docs.document_no,
           docs.account_code, docs.fingerprint
    FROM made, docs
  `.pipe(Effect.orDie);
});

const decodeExports = Schema.decodeUnknownEffect(Schema.Array(AccountingExport));

/** What accounting was given, newest first, and what of it changed since. */
export class AccountingExports extends Context.Service<
  AccountingExports,
  {
    readonly list: (input: {
      readonly limit?: number;
      readonly offset?: number;
    }) => Effect.Effect<ReadonlyArray<AccountingExport>>;
  }
>()("rl-one/finance/AccountingExports") {
  static readonly layer = Layer.effect(
    AccountingExports,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const list = Effect.fn("AccountingExports.list")(function* (input: {
        readonly limit?: number;
        readonly offset?: number;
      }) {
        return yield* sql`
          SELECT e.id, e.kind, e.reason, e.reference, e.made_at AS "madeAt",
                 (SELECT u.name FROM auth_user u WHERE u.id = e.made_by) AS "madeByName",
                 d.documents, d.changed, d.removed
          FROM (SELECT * FROM accounting_exports ORDER BY made_at DESC, id DESC
                LIMIT ${Math.min(input.limit ?? 50, 200)} OFFSET ${input.offset ?? 0}) e
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS documents,
                   -- In this file as it is now, one corrected since a change is not changed.
                   coalesce(json_agg(json_build_object(
                              'id', coalesce(i.invoice_no, pi.id),
                              'documentNo', coalesce(i.invoice_no::text, pi.invoice_no))
                              ORDER BY i.invoice_no, pi.id)
                            FILTER (WHERE (${sql.literal(CHANGED_SINCE_EXPORT)}
                                           AND EXISTS (SELECT 1 FROM invoice_amendments a
                                                       WHERE a.invoice_id = i.id
                                                         AND a.amended_at > e.made_at
                                                         AND (a.field <> 'status'
                                                              OR a.new_value = 'void')))
                                       OR (${sql.literal(SUPPLIER_CHANGED_SINCE_EXPORT)}
                                           AND x.fingerprint
                                               <> supplier_invoice_fingerprint(pi.id))),
                            '[]'::json) AS changed,
                   coalesce(json_agg(x.document_no || ' (' || x.account_code || ')'
                                     ORDER BY x.document_no)
                            FILTER (WHERE x.invoice_id IS NULL AND x.purchase_invoice_id IS NULL),
                            '[]'::json) AS removed
            FROM accounting_export_documents x
            LEFT JOIN invoices i ON i.id = x.invoice_id
            LEFT JOIN purchase_invoices pi ON pi.id = x.purchase_invoice_id
            WHERE x.export_id = e.id
          ) d
          ORDER BY e.made_at DESC, e.id DESC
        `.pipe(Effect.flatMap(decodeExports), Effect.orDie);
      });
      return AccountingExports.of({ list });
    }),
  );
}
