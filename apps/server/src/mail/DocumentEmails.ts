import {
  CurrentUser,
  DocumentEmail,
  type DocumentEmailRpcs,
  EMAILED_DOCUMENT_SIGHT,
  type EmailedDocument,
  EmailRecipient,
  emailedAcknowledgementsName,
  emailedPurchaseOrdersName,
  InvoiceStatus,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { drawingStatusSql } from "../attachments/drawingSql.ts";
import { readBytes } from "../files/FileStorage.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { SupplierRequests } from "../purchasing/SupplierRequests.ts";
import { AcknowledgementRepo } from "../sales/AcknowledgementRepo.ts";
import { atOnce } from "../shared/atOnce.ts";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { CONTACT_NAME } from "../shared/contactName.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, invalidState, needs, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import {
  checkedMessage,
  copyAddressOf,
  type DocumentToEmail,
  type EmailFile,
  emailAddressOf,
  emailDocument,
  pdfFile,
} from "./emailRecords.ts";

/**
 * Emailing invoices, credit notes, acknowledgements, purchase orders, "ready for pickup" notices,
 * supplier quote requests and price increase letters (docs/email.md, "Documents staff email"):
 * who each is offered to, the emails sent of it, and sending one. Nothing here runs unless a member of staff presses send.
 */

type Sent = Payloads<typeof DocumentEmailRpcs>;
/** Which documents, and whose for one that several accounts get (a price increase). */
type Emailed = Sent["getDocumentEmailing"];

const readEmails = rowsAs(DocumentEmail);
const readCandidates = rowsAs(EmailRecipient);
const readInvoices = rowsOf({
  number: Schema.Int,
  account: Schema.String,
  status: InvoiceStatus,
  isCredit: Schema.Boolean,
  signedBolRequired: Schema.Boolean,
  signedBolKept: Schema.Boolean,
});
const readAccounts = rowsOf({ number: Schema.Int, account: Schema.String });
const readIncreases = rowsOf({
  status: Schema.String,
  recordOnly: Schema.Boolean,
  customerName: Schema.NullOr(Schema.String),
});
const readPickups = rowsOf({
  status: Schema.String,
  deliveryMethod: Schema.String,
  ready: Schema.Boolean,
  delivered: Schema.Boolean,
});
const readFiles = rowsOf({
  name: Schema.String,
  contentType: Schema.String,
  sizeBytes: Schema.Int,
  storageKey: Schema.NullOr(Schema.String),
  content: Schema.NullOr(Schema.Uint8Array),
});

/** The table and key of each document, to tell one that doesn't exist. */
const DOCUMENTS: Record<EmailedDocument, { entity: string; table: string; key: string }> = {
  invoice: { entity: "Invoice", table: "invoices", key: "invoice_no" },
  acknowledgement: { entity: "SalesOrder", table: "sales_orders", key: "order_no" },
  purchase_order: { entity: "PurchaseOrder", table: "purchase_orders", key: "po_no" },
  pickup: { entity: "Despatch", table: "despatch_notes", key: "despatch_no" },
  supplier_request: { entity: "SupplierRequest", table: "supplier_requests", key: "request_no" },
  price_increase: { entity: "PriceIncrease", table: "price_increases", key: "id" },
};

/** Lowest first and without repeats: the order rows are locked in, always the same. */
const inOrder = (numbers: ReadonlyArray<number>) => [...new Set(numbers)].sort((a, b) => a - b);

export class DocumentEmails extends Context.Service<DocumentEmails>()(
  "rl-one/mail/DocumentEmails",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orderAcks = yield* AcknowledgementRepo;
      const purchasing = yield* PurchasingRepo;
      const supplierRequests = yield* SupplierRequests;

      const emailsWhere = (where: Statement.Fragment) =>
        sql`
          SELECT es.id, es.document_id AS number, es.recipients, es.cc, es.withheld, es.subject, es.attachments, es.outcome,
                 es.detail, es.sent_at AS "sentAt", eu.name AS "sentByName"
          FROM email_sends es LEFT JOIN auth_user eu ON eu.id = es.sent_by
          WHERE ${where} ORDER BY es.id
        `.pipe(readEmails);

      const contact = sql`ct.id, ${sql.literal(CONTACT_NAME("ct"))}, ct.email`;
      /** A customer's contacts carrying a mark, for a customer code picked by `customer`. */
      const marked = (mark: string, customer: Statement.Fragment) => sql`
        SELECT 1 AS rank, ct.id, ${sql.literal(CONTACT_NAME("ct"))} AS name, ct.email,
               'marked' AS source
        FROM contacts ct WHERE ct.customer_code = (${customer}) AND ct.${sql.literal(mark)}
      `;
      const account = (customer: Statement.Fragment) => sql`
        SELECT 9 AS rank, 0 AS id, c.name, c.email, 'account' AS source
        FROM customers c WHERE c.code = (${customer})
      `;

      /** A supplier's contacts carrying a mark, else where its POs go, else its own email. */
      const supplierMarked = (mark: string, supplier: Statement.Fragment) => sql`
        SELECT 1 AS rank, sc.id, ${sql.literal(CONTACT_NAME("sc"))} AS name, sc.email,
               'marked' AS source
        FROM supplier_contacts sc
        WHERE sc.supplier_code = (${supplier}) AND sc.${sql.literal(mark)}
        UNION ALL
        SELECT 9, 0, s.name, coalesce(nullif(btrim(s.po_email), ''), s.email), 'account'
        FROM suppliers s WHERE s.code = (${supplier})
      `;

      /** Everyone a document could go to, best first (docs/email.md, "Who gets which"). */
      const candidatesOf = ({ document, numbers, customerCode }: Emailed): Statement.Fragment => {
        const number = numbers[0]!;
        switch (document) {
          case "invoice": {
            const customer = sql`SELECT customer_code FROM invoices WHERE invoice_no = ${number}`;
            return sql`${marked("gets_invoices", customer)} UNION ALL ${account(customer)}`;
          }
          case "acknowledgement": {
            const customer = sql`SELECT customer_code FROM sales_orders WHERE order_no = ${number}`;
            return sql`
              ${marked("gets_acknowledgements", customer)}
              UNION ALL
              SELECT 3, ${contact}, 'order'
              FROM sales_orders so JOIN contacts ct ON ct.id = so.contact_id
              WHERE ${sql.in("so.order_no", numbers)}
              UNION ALL ${account(customer)}`;
          }
          case "purchase_order":
            return supplierMarked(
              "gets_purchase_orders",
              sql`SELECT supplier_code FROM purchase_orders WHERE po_no = ${number}`,
            );
          case "supplier_request":
            return supplierMarked(
              "gets_quote_requests",
              sql`SELECT supplier_code FROM supplier_requests WHERE request_no = ${number}`,
            );
          case "price_increase": {
            const customer = sql`
              SELECT customer_code FROM price_increase_customers
              WHERE increase_id = ${number} AND customer_code = ${customerCode ?? ""}`;
            return sql`${marked("gets_price_letters", customer)} UNION ALL ${account(customer)}`;
          }
          case "pickup": {
            const customer = sql`
              SELECT customer_code FROM despatch_notes WHERE despatch_no = ${number}`;
            return sql`
              ${marked("gets_pickup_notices", customer)}
              UNION ALL
              SELECT 2, 0, da.contact_name, da.contact_email, 'delivery'
              FROM despatch_notes d JOIN delivery_addresses da ON da.id = d.delivery_address_id
              WHERE d.despatch_no = ${number}
              UNION ALL
              SELECT 3, ${contact}, 'order'
              FROM despatch_lines dl
              JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
              JOIN sales_orders so ON so.order_no = l.order_no
              JOIN contacts ct ON ct.id = so.contact_id
              WHERE dl.despatch_no = ${number}
              UNION ALL
              SELECT 4, ${contact}, 'item'
              FROM despatch_lines dl
              JOIN parts p ON p.id = dl.part_id
              JOIN spec_versions v ON v.id = p.spec_version_id
              JOIN contacts ct ON ct.id = v.contact_id
              WHERE dl.despatch_no = ${number}
              UNION ALL ${account(customer)}`;
          }
        }
      };

      /** Who `document` is offered to: everybody at the first place that has an address. */
      const recipientsOf = Effect.fn("DocumentEmails.recipientsOf")(function* (input: Emailed) {
        const rows = yield* sql`
          SELECT coalesce(x.name, '') AS name, coalesce(x.email, '') AS email, x.source
          FROM (${candidatesOf(input)}) x ORDER BY x.rank, x.id
        `.pipe(readCandidates);
        const found: Array<EmailRecipient> = [];
        for (const row of rows) {
          if (found.length > 0 && found[0]!.source !== row.source) break;
          // An account's one email field often holds several addresses.
          for (const part of row.email.split(/[\s,;]+/)) {
            const email = emailAddressOf(part);
            if (email === null) continue;
            if (found.some((f) => f.email.toLowerCase() === email.toLowerCase())) continue;
            found.push({ name: row.name.trim(), email, source: row.source });
          }
        }
        return found;
      });

      const refuse = (document: EmailedDocument, number: number, message: string) =>
        invalidState(DOCUMENTS[document].entity, number, message);

      /** Refuses the first of `numbers` that isn't among the `rows` found for them. */
      const allFound = (
        document: EmailedDocument,
        numbers: ReadonlyArray<number>,
        rows: ReadonlyArray<{ readonly number: number }>,
      ) => {
        const missing = numbers.find((n) => !rows.some((row) => row.number === n));
        return missing === undefined
          ? Effect.void
          : Effect.fail(notFound(DOCUMENTS[document].entity, missing));
      };

      /** Refuses documents of several accounts: `what` names them ("customer: these orders"). */
      const oneAccount = (rows: ReadonlyArray<{ readonly account: string }>, what: string) =>
        rows.some((row) => row.account !== rows[0]!.account)
          ? Effect.fail(invalid(`One email goes to one ${what} are for several`))
          : Effect.void;

      /** What decides whether each invoice may be emailed, in the order given. */
      const invoiceFacts = Effect.fn("DocumentEmails.invoiceFacts")(function* (
        invoiceNos: ReadonlyArray<number>,
      ) {
        const rows = yield* sql`
          SELECT i.invoice_no AS number, i.customer_code AS account, i.status,
                 i.type = 'credit_note' AS "isCredit",
                 c.signed_bol_required AND i.despatch_no IS NOT NULL
                   AND i.type <> 'credit_note' AS "signedBolRequired",
                 i.type <> 'credit_note' AND EXISTS (
                   SELECT 1 FROM despatch_proofs p WHERE p.despatch_no = i.despatch_no
                 ) AS "signedBolKept"
          FROM invoices i JOIN customers c ON c.code = i.customer_code
          WHERE ${sql.in("i.invoice_no", invoiceNos)}
          ORDER BY i.invoice_no
        `.pipe(readInvoices);
        yield* allFound("invoice", invoiceNos, rows);
        return rows;
      });

      const emailing = Effect.fn("DocumentEmails.emailing")(function* (input: Emailed) {
        const user = yield* CurrentUser;
        const { document, numbers, customerCode } = input;
        const { table, key } = DOCUMENTS[document];
        const contacts = seesContacts(user);
        const exists = sql<{ readonly number: number }>`
          SELECT ${sql(key)} AS number FROM ${sql(table)} WHERE ${sql.in(key, numbers)}
        `.pipe(
          Effect.orDie,
          Effect.flatMap((found) => allFound(document, numbers, found)),
        );
        const [, emails, recipients, facts] = yield* atOnce([
          exists,
          emailsWhere(
            sql`es.document_type = ${document} AND ${sql.in("es.document_id", numbers)}
                AND ${customerCode === undefined ? sql`true` : sql`es.customer_code = ${customerCode}`}`,
          ),
          contacts ? recipientsOf(input) : Effect.succeed([]),
          document === "invoice" ? invoiceFacts(numbers) : Effect.succeed([]),
        ]);
        return {
          recipients,
          copyTo: copyAddressOf(user),
          signedBolRequired: facts.filter((i) => i.signedBolRequired).map((i) => i.number),
          emails: contacts
            ? emails
            : emails.map((e) => ({
                ...e,
                recipients: [],
                cc: [],
                withheld: [],
                detail: withoutContacts(e.detail),
              })),
        };
      });

      /** Refuses a sender who can't see all their own browser puts in the document. */
      const seesAllOf = (document: EmailedDocument) =>
        Effect.forEach(EMAILED_DOCUMENT_SIGHT[document], needs, { discard: true });

      /** Sends it; the email as recorded, the same for each document that went in it. */
      const send = <A, E, R>(
        input: DocumentToEmail<A, E, R> & { readonly documentType: EmailedDocument },
      ) =>
        emailDocument(sql, input).pipe(
          Effect.flatMap(([id]) => emailsWhere(sql`es.id = ${id!}`)),
          Effect.map(([email]) => email!),
        );

      const invoices = Effect.fn("DocumentEmails.invoices")(function* (
        input: Sent["emailInvoices"],
      ) {
        yield* seesAllOf("invoice");
        const facts = yield* invoiceFacts(inOrder(input.invoiceNos));
        const several = facts.length > 1;
        const message = yield* checkedMessage(
          several ? "the invoices" : facts[0]!.isCredit ? "the credit note" : "the invoice",
          input,
        );
        yield* oneAccount(facts, "customer: these invoices");
        for (const f of facts) {
          const no = (why: string) => refuse("invoice", f.number, why);
          const what = `${f.isCredit ? "Credit note" : "Invoice"} ${f.number}`;
          const goes = input.withSignedBol.includes(f.number);
          if (f.status === "void") return yield* no(`${what} is void: there is nothing to send`);
          if (f.status !== "issued" && f.status !== "posted") {
            return yield* no(`${what} isn't issued yet: issue it before you email it`);
          }
          if (f.signedBolRequired && !goes) {
            return yield* no(
              `This customer wants the signed BOL with ${what.toLowerCase()}: send the two together`,
            );
          }
          if (goes && !f.signedBolKept) {
            return yield* no(
              `There is no signed BOL to send with ${what.toLowerCase()}: upload the proof of delivery on the BOL first`,
            );
          }
        }
        const numbers = facts.map((f) => f.number);
        const sender = yield* CurrentUser;
        // `sql.in` of nothing is false.
        const withSignedBol = numbers.filter((n) => input.withSignedBol.includes(n));
        return yield* send({
          documentType: "invoice",
          documentIds: numbers,
          message,
          record: Effect.void,
          // Once it has gone the invoices count as sent (docs/finance.md, "Mark sent").
          sent: (_, { withheld }) =>
            sql`
              INSERT INTO invoice_sends (invoice_id, sent_by, method, sent_to, with_signed_bol)
              SELECT i.id, ${sender.id}, 'email',
                     ${message.recipients.filter((r) => !withheld.includes(r)).join(", ")},
                     ${sql.in("i.invoice_no", withSignedBol)}
              FROM invoices i WHERE ${sql.in("i.invoice_no", numbers)} ORDER BY i.id
            `.pipe(Effect.orDie, Effect.as(null)),
          files: () => [pdfFile(input.pdfName, input.pdf)],
          site: input.site,
        });
      });

      /** Whose each of several documents is. */
      const accountsOf = Effect.fn("DocumentEmails.accountsOf")(function* (
        document: EmailedDocument,
        account: "customer_code" | "supplier_code",
        numbers: ReadonlyArray<number>,
      ) {
        const { table, key } = DOCUMENTS[document];
        const rows = yield* sql`
          SELECT ${sql(key)} AS number, ${sql(account)} AS account FROM ${sql(table)}
          WHERE ${sql.in(key, numbers)}
        `.pipe(readAccounts);
        yield* allFound(document, numbers, rows);
        return rows;
      });

      const acknowledgements = Effect.fn("DocumentEmails.acknowledgements")(function* (
        input: Sent["emailOrderAcknowledgements"],
      ) {
        yield* seesAllOf("acknowledgement");
        const orderNos = inOrder(input.orderNos);
        const message = yield* checkedMessage(
          orderNos.length > 1 ? "the acknowledgements" : "the acknowledgement",
          input,
        );
        yield* oneAccount(
          yield* accountsOf("acknowledgement", "customer_code", orderNos),
          "customer: these orders",
        );
        return yield* send({
          documentType: "acknowledgement",
          documentIds: orderNos,
          message,
          record: orderAcks.markAllSent(orderNos),
          files: () => [pdfFile(emailedAcknowledgementsName(orderNos), input.pdf)],
          site: input.site,
        });
      });

      /**
       * The files named to go with the records `on` picks out (attachments `a`), which `where`
       * names. Refuses one they don't have, or an old drawing.
       */
      const recordFiles = Effect.fn("DocumentEmails.recordFiles")(function* (
        on: Statement.Fragment,
        where: string,
        ids: ReadonlyArray<number>,
      ) {
        if (ids.length === 0) return [];
        const files = yield* sql`
          SELECT a.file_name AS name, a.content_type AS "contentType",
                 a.size_bytes AS "sizeBytes", a.storage_key AS "storageKey", a.content
          FROM attachments a
          WHERE ${on} AND ${sql.in("a.id", ids)}
            AND ${sql.literal(drawingStatusSql("a"))} IS DISTINCT FROM 'old'
          ORDER BY a.po_no, a.uploaded_at, a.id
        `.pipe(readFiles);
        if (files.length !== new Set(ids).size) {
          return yield* invalid(
            `One of the files is no longer on ${where}, or is an old revision of a drawing: check them again`,
          );
        }
        return files.map(
          (f): EmailFile => ({
            ...f,
            read: readBytes(f).pipe(
              Effect.filterOrFail(
                (content) => content !== undefined,
                () => invalid(`The file ${f.name} couldn't be read`),
              ),
            ),
            // Storage keeps a deleted file for 30 days, as long as a link to it works.
            kept: { storage_key: f.storageKey, content: f.content },
          }),
        );
      });

      const purchaseOrders = Effect.fn("DocumentEmails.purchaseOrders")(function* (
        input: Sent["emailPurchaseOrders"],
      ) {
        yield* seesAllOf("purchase_order");
        const { attachmentIds, note } = input;
        const poNos = inOrder(input.poNos);
        const several = poNos.length > 1;
        const message = yield* checkedMessage(several ? "the POs" : "the PO", input);
        yield* oneAccount(
          yield* accountsOf("purchase_order", "supplier_code", poNos),
          "supplier: these POs",
        );
        const files = yield* recordFiles(sql.in("a.po_no", poNos), "its PO", attachmentIds);
        return yield* send({
          documentType: "purchase_order",
          documentIds: poNos,
          message,
          record: Effect.forEach(
            poNos,
            (poNo) =>
              purchasing.recordSent({
                poNo,
                method: "email",
                sentTo: message.recipients.join(", "),
                attachmentIds,
                ...(note === undefined ? {} : { note }),
              }),
            { discard: true },
          ),
          files: () => [pdfFile(emailedPurchaseOrdersName(poNos), input.pdf), ...files],
          site: input.site,
        });
      });

      const pickup = Effect.fn("DocumentEmails.pickup")(function* (
        input: Sent["emailPickupReady"],
      ) {
        yield* seesAllOf("pickup");
        const { despatchNo } = input;
        const message = yield* checkedMessage("the notice", input);
        const no = (why: string) => refuse("pickup", despatchNo, why);
        const bol = yield* sql`
          SELECT d.status, d.delivery_method AS "deliveryMethod",
                 d.ready_for_pickup_at IS NOT NULL AS ready,
                 EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
                   AS delivered
          FROM despatch_notes d WHERE d.despatch_no = ${despatchNo}
        `.pipe(readPickups, oneOr(notFound("Despatch", despatchNo)));
        if (bol.status !== "confirmed") return yield* no("The shipment is cancelled");
        if (bol.deliveryMethod !== "pickup") {
          return yield* no(`BOL ${despatchNo} is not a customer pickup`);
        }
        if (bol.delivered) return yield* no(`BOL ${despatchNo} was picked up already`);
        if (!bol.ready) return yield* no("Mark it ready for pickup before you tell the customer");
        return yield* send({
          documentType: "pickup",
          documentIds: [despatchNo],
          message,
          record: Effect.void,
          files: () => [],
        });
      });

      const supplierRequest = Effect.fn("DocumentEmails.supplierRequest")(function* (
        input: Sent["emailSupplierRequest"],
      ) {
        yield* seesAllOf("supplier_request");
        const { requestNo } = input;
        const message = yield* checkedMessage("the request", input);
        const files = yield* recordFiles(
          sql`a.supplier_request_no = ${requestNo}`,
          "the request",
          input.attachmentIds,
        );
        return yield* send({
          documentType: "supplier_request",
          documentIds: [requestNo],
          message,
          record: supplierRequests.recordSent({
            requestNo,
            method: "email",
            sentTo: message.recipients.join(", "),
          }),
          files: () => files,
          site: input.site,
        });
      });

      const priceLetter = Effect.fn("DocumentEmails.priceLetter")(function* (
        input: Sent["emailPriceIncreaseLetter"],
      ) {
        yield* seesAllOf("price_increase");
        const { id, customerCode } = input;
        const message = yield* checkedMessage("the letter", input);
        const increase = yield* sql`
          SELECT pi.status, pi.record_only AS "recordOnly",
                 (SELECT cu.name FROM price_increase_customers c
                  JOIN customers cu ON cu.code = c.customer_code
                  WHERE c.increase_id = pi.id AND c.customer_code = ${customerCode}
                    AND c.pct <> 0) AS "customerName"
          FROM price_increases pi WHERE pi.id = ${id} AND pi.kind = 'customer'
        `.pipe(readIncreases, oneOr(notFound("PriceIncrease", id)));
        const no = (why: string) => refuse("price_increase", id, why);
        if (increase.customerName === null || increase.recordOnly) {
          return yield* no("The increase changes no price of this customer's: there is no letter");
        }
        if (increase.status !== "applied") {
          return yield* no("Approve the increase before you tell customers about it");
        }
        return yield* send({
          documentType: "price_increase",
          documentIds: [id],
          customerCode,
          message,
          record: Effect.void,
          files: () => [pdfFile(`Price letter ${increase.customerName}`, input.pdf)],
          site: input.site,
        });
      });

      return {
        emailing,
        invoices,
        acknowledgements,
        purchaseOrders,
        pickup,
        supplierRequest,
        priceLetter,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(DocumentEmails, DocumentEmails.make);
}
