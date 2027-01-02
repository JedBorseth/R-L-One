import { BilledNotShipped, type InvoiceSendMethod } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { BILLED_NOT_SHIPPED } from "../shared/BilledNotShipped.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs } from "../shared/rows.ts";
import { InvoiceStore } from "./InvoiceStore.ts";

const readBilled = rowsAs(BilledNotShipped);

/** What accounts does with an invoice once it is out: sent, replaced, credited for short goods. */
export class InvoiceFollowUps extends Context.Service<InvoiceFollowUps>()(
  "rl-one/invoicing/InvoiceFollowUps",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* InvoiceStore;

      /** Goods and deposits billed for orders that will not ship them, oldest first. */
      const billedNotShipped = sql`
        SELECT b.kind, b.order_no AS "orderNo", b.line_no AS "lineNo",
               b.customer_code AS "customerCode", c.name AS "customerName", b.description,
               b.invoice_no AS "invoiceNo", b.status AS "invoiceStatus",
               b.invoice_line_id AS "invoiceLineId", b.quantity::float8 AS quantity,
               b.goods::float8 AS "goodsValue", b.currency_code AS "currencyCode",
               b.exchange_rate::float8 AS "exchangeRate"
        FROM (${sql.literal(BILLED_NOT_SHIPPED)}) b
        JOIN customers c ON c.code = b.customer_code
        ORDER BY b.invoice_date, b.invoice_no, b.line_no
      `.pipe(readBilled, Effect.withSpan("InvoiceFollowUps.billedNotShipped"));

      /** One send per invoice; whatever sends invoices for staff records it here too. */
      const markSent = Effect.fn("InvoiceFollowUps.markSent")(
        function* (input: {
          readonly invoiceNos: ReadonlyArray<number>;
          readonly method: InvoiceSendMethod;
          readonly sentTo?: string;
          readonly withSignedBol?: boolean;
        }) {
          const unique = [...new Set(input.invoiceNos)];
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const locked = yield* store.lockMany(unique);
              const found = new Map(locked.map((row) => [row.invoiceNo, row]));
              for (const invoiceNo of unique) {
                const row = found.get(invoiceNo);
                if (!row) return yield* notFound("Invoice", invoiceNo);
                if (row.status !== "issued" && row.status !== "posted") {
                  return yield* invalidState(
                    "Invoice",
                    invoiceNo,
                    row.status === "void"
                      ? `Invoice ${invoiceNo} is void`
                      : `Invoice ${invoiceNo} is not issued yet: issue it before it is sent`,
                  );
                }
              }
              yield* sql`
                INSERT INTO invoice_sends (invoice_id, sent_by, method, sent_to, with_signed_bol)
                SELECT id, ${yield* actorId}, ${input.method}, ${input.sentTo?.trim() ?? ""},
                       ${input.withSignedBol ?? false}
                FROM invoices WHERE id IN ${sql.in(locked.map((row) => row.id))} ORDER BY id
              `.pipe(Effect.orDie);
            }),
          );
          return yield* store.summaries(unique);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const setReplacement = Effect.fn("InvoiceFollowUps.setReplacement")(
        function* (
          creditNoteNo: number,
          replacementInvoiceNo: number | null,
          { otherCustomer }: { readonly otherCustomer: boolean },
        ) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const locked = yield* store.lockMany(
                replacementInvoiceNo === null
                  ? [creditNoteNo]
                  : [creditNoteNo, replacementInvoiceNo],
              );
              const find = (invoiceNo: number) => {
                const row = locked.find((l) => l.invoiceNo === invoiceNo);
                return row ? Effect.succeed(row) : Effect.fail(notFound("Invoice", invoiceNo));
              };
              const credit = yield* find(creditNoteNo);
              const fail = (message: string) => invalid(message);
              if (credit.type !== "credit_note") {
                return yield* fail(`${creditNoteNo} is an invoice, not a credit note`);
              }
              if (credit.status === "void") {
                return yield* invalidState(
                  "Invoice",
                  creditNoteNo,
                  `Credit note ${creditNoteNo} is void`,
                );
              }
              let replacementId: number | null = null;
              if (replacementInvoiceNo !== null) {
                const invoice = yield* find(replacementInvoiceNo);
                if (invoice.type === "credit_note") {
                  return yield* fail(`${replacementInvoiceNo} is a credit note, not an invoice`);
                }
                // Right when the wrong customer was billed, so it is asked for by name.
                if (invoice.customerCode !== credit.customerCode && !otherCustomer) {
                  const [customer] = yield* sql<{ name: string }>`
                    SELECT name FROM customers WHERE code = ${invoice.customerCode}
                  `.pipe(Effect.orDie);
                  return yield* fail(
                    `Invoice ${replacementInvoiceNo} is for another customer, ${customer!.name}. If the wrong customer was billed, tick "The wrong customer was billed" and save again`,
                  );
                }
                if (invoice.status === "void") {
                  return yield* fail(`Invoice ${replacementInvoiceNo} is void`);
                }
                const [credited] = yield* sql<{ id: number }>`
                  SELECT credited_invoice_id AS id FROM invoices WHERE id = ${credit.id}
                `.pipe(Effect.orDie);
                if (credited?.id === invoice.id) {
                  return yield* fail(
                    `Invoice ${replacementInvoiceNo} is the one it credits: give the invoice raised in its place`,
                  );
                }
                replacementId = invoice.id;
              }
              yield* sql`
                UPDATE invoices SET replacement_invoice_id = ${replacementId} WHERE id = ${credit.id}
              `.pipe(Effect.orDie);
            }),
          );
          return yield* store.get(creditNoteNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      return { billedNotShipped, markSent, setReplacement };
    }),
  },
) {
  static readonly layer = Layer.effect(InvoiceFollowUps, InvoiceFollowUps.make);
}
