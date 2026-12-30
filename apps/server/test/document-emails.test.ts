import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  EMAIL_ATTACHED_MAX_BYTES,
  type EmailedDocument,
  RlOneRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { EmailLinks } from "../src/mail/EmailLinks.ts";
import {
  loggingMailer,
  Mailer,
  type MailerService,
  type MailMessage,
  NOT_SET_UP,
} from "../src/mail/Mailer.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, orderEntry, testLayer, testUser, zz } from "./support.ts";

/**
 * Documents emailed by staff (docs/email.md, "Documents staff email"): who each is offered to,
 * what stops one, that the document counts as sent only once its email has gone, and the link
 * that stands in for a file too big to attach.
 */

// A stand-in mailer: each test sets what it does (no network).
let mailer: MailerService = loggingMailer;
const TestMailer = Layer.succeed(Mailer, {
  send: (message: MailMessage) => Effect.suspend(() => mailer.send(message)),
});

/** A mailer that takes every message and keeps it in `sent`. */
const capturing = () => {
  const sent: Array<MailMessage> = [];
  mailer = {
    send: (message) =>
      Effect.sync(() => {
        sent.push(message);
        return { outcome: "sent", sentTo: [...message.to], withheld: [], detail: "" } as const;
      }),
  };
  return sent;
};
const reset = Effect.ensuring(
  Effect.sync(() => {
    mailer = loggingMailer;
  }),
);

const makeClient = RpcTest.makeClient(RlOneRpcs);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const PDF = new TextEncoder().encode("%PDF-1.7 ZZ");
const SITE = "https://zz.example.com";
const message = {
  recipients: ["zz.buyer@example.com"],
  subject: "ZZ subject",
  body: "ZZ words",
};

/** An order for 10 by ZZ Olga at a ZZ customer, shipped as a pickup; its invoice is pending. */
const shipped = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* makeClient;
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  yield* sql`
    UPDATE customers SET email = 'zz.office@example.com; zz.ap@example.com'
    WHERE code = ${customerCode}
  `;
  const contacts = yield* sql`
    INSERT INTO contacts (customer_code, forename, surname, email)
    VALUES (${customerCode}, 'ZZ Olga', 'Orders', 'zz.olga@example.com'),
           (${customerCode}, 'ZZ Ann', 'Accounts', 'zz.ann@example.com')
    RETURNING id
  `.pipe(Effect.flatMap(decodeIds));
  const { specVersionId } = yield* fixtures.spec(customerCode);
  const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
  const orderNo = yield* (yield* Sequences).next("sales_order");
  yield* sql`
    INSERT INTO sales_orders (order_no, customer_code, contact_id, created_by)
    VALUES (${orderNo}, ${customerCode}, ${contacts[0]!.id}, ${yield* orderEntry})
  `;
  const [line] = yield* sql`
    INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
    VALUES (${orderNo}, 1, ${partId}, 'sales_only', 10, 2, '2026-12-01')
    RETURNING id
  `.pipe(Effect.flatMap(decodeIds));
  yield* (yield* StockLedger).receive({
    type: "production_receipt",
    partId,
    quantity: 10,
    unitCost: 1,
    reference: "ZZ test stock",
  });
  const bol = yield* client.createDespatch({
    customerCode: customerCode as CustomerCode,
    deliveryMethod: "pickup",
    lines: [{ salesOrderLineId: line!.id, quantity: 10 }],
  });
  return {
    client,
    customerCode: customerCode as CustomerCode,
    orderNo,
    despatchNo: bol.despatchNo,
    invoiceNo: bol.invoiceNo!,
    accountsContactId: contacts[1]!.id,
  };
}).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(RpcHandlers, TestMailer, EmailLinks.layer)), { timeout: 60_000 })(
  "documents staff email",
  (it) => {
    it.effect("offers the contact marked for a document, else who the order is with", () =>
      Effect.gen(function* () {
        const { client, orderNo, invoiceNo, despatchNo, accountsContactId } = yield* shipped;
        const offered = (document: EmailedDocument, number: number) =>
          client
            .getDocumentEmailing({ document, numbers: [number] })
            .pipe(Effect.map((e) => e.recipients.map((r) => [r.email, r.source])));

        // Nobody is marked: the order's contact, and for an invoice the account's addresses.
        const olga = [["zz.olga@example.com", "order"]];
        expect(yield* offered("acknowledgement", orderNo)).toEqual(olga);
        expect(yield* offered("pickup", despatchNo)).toEqual(olga);
        expect(yield* offered("invoice", invoiceNo)).toEqual([
          ["zz.office@example.com", "account"],
          ["zz.ap@example.com", "account"],
        ]);

        const marked = yield* client.updateContact({ id: accountsContactId, getsInvoices: true });
        expect(marked).toMatchObject({ getsInvoices: true, getsPickupNotices: false });
        expect(yield* offered("invoice", invoiceNo)).toEqual([["zz.ann@example.com", "marked"]]);
        expect(yield* offered("pickup", despatchNo)).toEqual(olga);

        // The shop floor may open a BOL, and never sees a customer's address.
        const floor = yield* client
          .getDocumentEmailing({ document: "pickup", numbers: [despatchNo] })
          .pipe(asRoles(["shopfloor"]));
        expect(floor.recipients).toEqual([]);
        const invoice = yield* client
          .getDocumentEmailing({ document: "invoice", numbers: [invoiceNo] })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(invoice._tag).toBe("Forbidden");
      }),
    );

    it.effect("emails an issued invoice, with the signed BOL where the customer wants it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { client, customerCode, invoiceNo, despatchNo } = yield* shipped;
        const sent = capturing();
        const email = (withSignedBol: boolean) =>
          client.emailInvoices({
            invoiceNos: [invoiceNo],
            ...message,
            pdf: PDF,
            pdfName: "PO-ZZ - Invoice",
            withSignedBol: withSignedBol ? [invoiceNo] : [],
            site: SITE,
          });
        const refused = (withSignedBol: boolean) =>
          email(withSignedBol).pipe(
            Effect.flip,
            Effect.map((e) => e._tag),
          );

        expect(yield* refused(false), "a draft").toBe("InvalidState");
        yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
        expect(yield* refused(true), "no signed BOL to go with it").toBe("InvalidState");

        yield* sql`UPDATE customers SET signed_bol_required = true WHERE code = ${customerCode}`;
        expect(yield* refused(false), "the customer wants the signed BOL").toBe("InvalidState");
        yield* client.uploadProofOfDelivery({
          despatchNo,
          fileName: "zz-signed.pdf",
          contentType: "application/pdf",
          data: PDF,
        });
        expect(yield* refused(false), "still without it").toBe("InvalidState");
        expect(sent).toEqual([]);

        yield* email(true);
        expect(sent).toEqual([
          {
            to: ["zz.buyer@example.com"],
            cc: [testUser.email],
            replyTo: testUser.email,
            subject: "ZZ subject",
            text: "ZZ words",
            attachments: [
              {
                name: "PO-ZZ - Invoice.pdf",
                contentType: "application/pdf",
                content: PDF,
              },
            ],
          },
        ]);
        const { emails } = yield* client.getDocumentEmailing({
          document: "invoice",
          numbers: [invoiceNo],
        });
        expect(emails).toHaveLength(1);
        expect(emails[0]).toMatchObject({
          outcome: "sent",
          recipients: ["zz.buyer@example.com"],
          cc: [testUser.email],
          attachments: ["PO-ZZ - Invoice.pdf"],
          sentByName: testUser.name,
        });
        // It counts as sent, without anybody marking it.
        expect(yield* client.getInvoice({ invoiceNo })).toMatchObject({
          notSent: false,
          sends: [{ method: "email", sentTo: "zz.buyer@example.com", withSignedBol: true }],
        });
      }).pipe(reset),
    );

    it.effect("marks an acknowledgement sent only once its email has gone", () =>
      Effect.gen(function* () {
        const { client, orderNo } = yield* shipped;
        const email = client.emailOrderAcknowledgements({
          orderNos: [orderNo],
          ...message,
          pdf: PDF,
          site: SITE,
        });
        const sentAt = client
          .getOrderAcknowledgement({ orderNo })
          .pipe(Effect.map((ack) => ack.ackSentAt));

        // A site without the mail keys sends nothing: only the attempt is kept.
        expect(yield* email).toMatchObject({ outcome: "logged", detail: NOT_SET_UP });
        expect(yield* sentAt).toBeNull();

        capturing();
        expect(yield* email).toMatchObject({ outcome: "sent" });
        expect(yield* sentAt).not.toBeNull();
      }).pipe(reset),
    );

    it.effect("emails one customer several acknowledgements, a cancelled order's among them", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { client, customerCode, orderNo } = yield* shipped;
        const theirs = yield* shipped;
        const [pat] = yield* sql`
          INSERT INTO contacts (customer_code, surname, email)
          VALUES (${customerCode}, 'ZZ Pat', 'zz.pat@example.com') RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const cancelledNo = yield* (yield* Sequences).next("sales_order");
        yield* sql`
          INSERT INTO sales_orders (order_no, customer_code, contact_id, status, created_by)
          VALUES (${cancelledNo}, ${customerCode}, ${pat!.id}, 'cancelled', ${yield* orderEntry})
        `;
        const orderNos = [cancelledNo, orderNo];
        // Nobody is marked for them: whoever placed any of the orders.
        const { recipients } = yield* client.getDocumentEmailing({
          document: "acknowledgement",
          numbers: orderNos,
        });
        expect(recipients.map((r) => r.email)).toEqual([
          "zz.olga@example.com",
          "zz.pat@example.com",
        ]);

        const sent = capturing();
        const email = (nos: ReadonlyArray<number>) =>
          client.emailOrderAcknowledgements({ orderNos: nos, ...message, pdf: PDF, site: SITE });
        // One customer's never goes to another.
        expect((yield* email([orderNo, theirs.orderNo]).pipe(Effect.flip))._tag).toBe(
          "ValidationFailed",
        );
        expect(sent).toEqual([]);

        yield* email(orderNos);
        expect(sent).toHaveLength(1);
        const acks = yield* client.listOrderAcknowledgements({ orderNos });
        expect(acks.map((a) => [a.orderNo, a.status, a.ackSentAt !== null])).toEqual([
          [orderNo, "complete", true],
          [cancelledNo, "cancelled", true],
        ]);
      }).pipe(reset),
    );

    it.effect("emails a PO with the files picked, records the send and locks the PO", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* makeClient;
        const supplierCode = yield* fixtures.supplier();
        yield* sql`
          UPDATE suppliers SET email = 'zz.info@example.com', po_email = 'zz.pos@example.com'
          WHERE code = ${supplierCode}
        `;
        const { poNo } = yield* client.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ tape", quantity: 2 }],
        });
        const offered = client
          .getDocumentEmailing({ document: "purchase_order", numbers: [poNo] })
          .pipe(Effect.map((e) => e.recipients.map((r) => r.email)));
        expect(yield* offered).toEqual(["zz.pos@example.com"]);
        yield* client.createSupplierContact({
          supplierCode,
          surname: "ZZ Desk",
          email: "zz.desk@example.com",
          getsPurchaseOrders: true,
        });
        expect(yield* offered).toEqual(["zz.desk@example.com"]);

        // Two approved revisions of one drawing (the first is old), and a file of our own.
        const files = yield* sql`
          INSERT INTO attachments (po_no, file_name, content_type, size_bytes, content, drawing,
                                   revision, uploaded_at, approved_at, approved_by)
          VALUES (${poNo}, 'zz-rev1.dxf', 'image/vnd.dxf', 4, ${new Uint8Array([1, 1, 1, 1])},
                  'cad', '1', now() - interval '3 days', now() - interval '3 days', ${testUser.id}),
                 (${poNo}, 'zz-rev2.dxf', 'image/vnd.dxf', 4, ${new Uint8Array([2, 2, 2, 2])},
                  'cad', '2', now() - interval '2 days', now() - interval '2 days', ${testUser.id}),
                 (${poNo}, 'zz-ours.txt', 'text/plain', 4, ${new Uint8Array([3, 3, 3, 3])},
                  NULL, '', now(), NULL, NULL)
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const [old, current] = files.map((f) => f.id);
        const sent = capturing();
        const email = (attachmentIds: ReadonlyArray<number>) =>
          client.emailPurchaseOrders({
            poNos: [poNo],
            ...message,
            pdf: PDF,
            attachmentIds,
            note: "ZZ rush",
            site: SITE,
          });

        expect((yield* email([old!, current!]).pipe(Effect.flip))._tag).toBe("ValidationFailed");
        expect((yield* client.getPurchaseOrder({ poNo })).printedAt).toBeNull();
        expect(sent).toEqual([]);

        yield* email([current!]);
        expect(sent[0]!.attachments).toEqual([
          { name: `Purchase order ${poNo}.pdf`, contentType: "application/pdf", content: PDF },
          {
            name: "zz-rev2.dxf",
            contentType: "image/vnd.dxf",
            content: new Uint8Array([2, 2, 2, 2]),
          },
        ]);
        const order = yield* client.getPurchaseOrder({ poNo });
        expect(order.printedAt).not.toBeNull();
        expect(order.sends).toHaveLength(1);
        expect(order.sends[0]).toMatchObject({
          method: "email",
          sentTo: "zz.buyer@example.com",
          note: "ZZ rush",
        });
        expect(order.sends[0]!.files.map((f) => f.fileName)).toEqual(["zz-rev2.dxf"]);
      }).pipe(reset),
    );

    it.effect("emails one customer several invoices, and records it on each", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
        const invoiced = Effect.gen(function* () {
          const code = (yield* fixtures.customer(zz("C"), { taxCode })) as CustomerCode;
          const nos = yield* Effect.forEach([1, 2], (price) =>
            client
              .createManualInvoice({
                customerCode: code,
                lines: [{ description: "ZZ cartons", quantity: 1, price }],
              })
              .pipe(Effect.map((i) => i.invoiceNo)),
          );
          yield* client.issueInvoices({ invoiceNos: nos });
          return nos as [number, number];
        });
        const [first, second] = yield* invoiced;
        const [theirs] = yield* invoiced;
        const sent = capturing();
        const email = (invoiceNos: ReadonlyArray<number>) =>
          client.emailInvoices({
            invoiceNos,
            ...message,
            pdf: PDF,
            pdfName: "ZZ invoices",
            withSignedBol: [],
            site: SITE,
          });

        // One customer's invoice never goes to another.
        expect((yield* email([first, theirs]).pipe(Effect.flip))._tag).toBe("ValidationFailed");
        expect(sent).toEqual([]);

        yield* email([second, first]);
        expect(sent).toHaveLength(1);
        for (const no of [first, second]) {
          const { emails } = yield* client.getDocumentEmailing({
            document: "invoice",
            numbers: [no],
          });
          expect(emails.map((e) => [e.number, e.outcome])).toEqual([[no, "sent"]]);
        }
      }).pipe(reset),
    );

    it.effect("sends what is too big to attach as a link, open for 30 days", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* makeClient;
        const supplierCode = yield* fixtures.supplier();
        const poNos = yield* Effect.forEach([1, 2], (quantity) =>
          client
            .createPurchaseOrder({
              type: "sundry",
              supplierCode,
              lines: [{ description: "ZZ tape", quantity }],
            })
            .pipe(Effect.map((po) => po.poNo)),
        );
        const [file] = yield* sql`
          INSERT INTO attachments (po_no, file_name, content_type, size_bytes, content, uploaded_at)
          VALUES (${poNos[1]!}, 'zz-ours.txt', 'text/plain', 4, ${new Uint8Array([3, 3, 3, 3])},
                  now())
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const big = new Uint8Array(EMAIL_ATTACHED_MAX_BYTES + 1);
        big.set(PDF);
        const email = client.emailPurchaseOrders({
          poNos,
          ...message,
          pdf: big,
          attachmentIds: [file!.id],
          site: SITE,
        });
        const links = sql<{ readonly n: number }>`
          SELECT count(*)::int AS n FROM email_links l
          JOIN email_sends es ON es.id = l.email_send_id
          WHERE es.document_type = 'purchase_order' AND ${sql.in("es.document_id", poNos)}
        `.pipe(Effect.map(([row]) => row!.n));

        // It didn't go: no link opens, and neither PO is locked.
        expect(yield* email).toMatchObject({ outcome: "logged" });
        expect(yield* links).toBe(0);

        const sent = capturing();
        const recorded = yield* email;
        expect(yield* links).toBe(1);
        const name = `Purchase orders ${poNos.join(", ")}.pdf`;
        expect(recorded.attachments).toEqual(["zz-ours.txt", `${name} (as a link)`]);
        const [mail] = sent as [MailMessage];
        // Only the PDF is too big: the small file is still attached.
        expect(mail.attachments!.map((a) => a.name)).toEqual(["zz-ours.txt"]);
        const token = /https:\/\/zz\.example\.com\/s\/file\/([\w-]+)$/.exec(mail.text)![1]!;

        const files = yield* EmailLinks;
        const opened = (yield* files.open(token))!;
        expect(opened).toMatchObject({ fileName: name, contentType: "application/pdf" });
        expect(opened.content.size).toBe(big.length);
        // The record of the email doesn't hold a link that opens.
        const [kept] = yield* sql<{ readonly body: string }>`
          SELECT body FROM email_sends WHERE id = ${recorded.id}
        `;
        expect(kept!.body).toContain(`${name}: (link)`);
        expect(kept!.body).not.toContain(token);

        // Each PO's send names its own files.
        const sends = yield* Effect.forEach(poNos, (poNo) =>
          client.getPurchaseOrder({ poNo }).pipe(Effect.map((po) => po.sends)),
        );
        expect(sends.map((s) => s.map((x) => x.files.map((f) => f.fileName)))).toEqual([
          [[]],
          [["zz-ours.txt"]],
        ]);

        yield* sql`
          UPDATE email_links SET expires_at = now() - interval '1 second'
          WHERE email_send_id = ${recorded.id}
        `;
        expect(yield* files.open(token)).toBeUndefined();
      }).pipe(reset),
    );

    it.effect("emails a supplier quote request and marks it sent once it has gone", () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const supplierCode = yield* fixtures.supplier();
        const { requestNo } = yield* client.createSupplierRequest({
          supplierCode,
          description: "ZZ odd board",
          breaks: [{ quantity: 20, unitCode: "MSF" }],
        });
        const other = yield* client.createSupplierRequest({
          supplierCode,
          description: "ZZ other board",
          breaks: [{ quantity: 20, unitCode: "MSF" }],
        });
        yield* client.createSupplierContact({
          supplierCode,
          surname: "ZZ Quotes",
          email: "zz.quotes@example.com",
          getsQuoteRequests: true,
        });
        const { recipients } = yield* client.getDocumentEmailing({
          document: "supplier_request",
          numbers: [requestNo],
        });
        expect(recipients.map((r) => [r.email, r.source])).toEqual([
          ["zz.quotes@example.com", "marked"],
        ]);
        const sql = yield* SqlClient.SqlClient;
        const [drawing, stray] = yield* sql`
          INSERT INTO attachments (supplier_request_no, file_name, content_type, size_bytes,
                                   content, uploaded_at)
          VALUES (${requestNo}, 'zz-insert.txt', 'text/plain', 4, ${new Uint8Array([3, 3, 3, 3])},
                  now()),
                 (${other.requestNo}, 'zz-other.txt', 'text/plain', 4,
                  ${new Uint8Array([4, 4, 4, 4])}, now())
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const emailWith = (attachmentIds: ReadonlyArray<number>) =>
          client.emailSupplierRequest({ requestNo, ...message, attachmentIds, site: SITE });
        const email = emailWith([drawing!.id]);
        // A file of another request is refused.
        expect((yield* Effect.flip(emailWith([drawing!.id, stray!.id])))._tag).toBe(
          "ValidationFailed",
        );
        const status = client
          .getSupplierRequest({ requestNo })
          .pipe(Effect.map((r) => [r.status, r.sentMethod, r.sentTo]));

        yield* email;
        expect((yield* status)[0]).toBe("draft");
        const mails = capturing();
        yield* email;
        expect(yield* status).toEqual(["sent", "email", "zz.buyer@example.com"]);
        expect(mails.map((m) => m.attachments?.map((a) => a.name))).toEqual([["zz-insert.txt"]]);
      }).pipe(reset),
    );

    it.effect("emails a customer their price letter only once the increase is approved", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* makeClient;
        const [customerCode, other, uncovered] = (yield* Effect.forEach(["A", "B", "D"], (c) =>
          fixtures.customer(zz(c)),
        )) as [CustomerCode, CustomerCode, CustomerCode];
        const [increase] = yield* sql`
          INSERT INTO price_increases (kind, name, status, effective_date, default_pct)
          VALUES ('customer', 'ZZ spring', 'draft', '2040-03-01', 5) RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const { id } = increase!;
        for (const code of [customerCode, other]) {
          yield* sql`
            INSERT INTO price_increase_customers (increase_id, customer_code, pct)
            VALUES (${id}, ${code}, 5)
          `;
        }
        const sent = capturing();
        const email = (code: CustomerCode) =>
          client.emailPriceIncreaseLetter({
            id,
            customerCode: code,
            ...message,
            pdf: PDF,
            site: SITE,
          });
        const refused = (code: CustomerCode) =>
          email(code).pipe(
            Effect.flip,
            Effect.map((e) => e._tag),
          );
        expect(yield* refused(customerCode), "a draft").toBe("InvalidState");
        yield* sql`UPDATE price_increases SET status = 'applied' WHERE id = ${id}`;
        expect(yield* refused(uncovered), "not in the increase").toBe("InvalidState");
        expect(sent).toEqual([]);

        yield* email(customerCode);
        const emailsOf = (code: CustomerCode) =>
          client
            .getDocumentEmailing({ document: "price_increase", numbers: [id], customerCode: code })
            .pipe(Effect.map((e) => e.emails.length));
        // Each customer's own: the other's letter hasn't gone.
        expect([yield* emailsOf(customerCode), yield* emailsOf(other)]).toEqual([1, 0]);
      }).pipe(reset),
    );

    it.effect("tells a customer of a pickup only while it is ready and waiting", () =>
      Effect.gen(function* () {
        const { client, despatchNo } = yield* shipped;
        const sent = capturing();
        const email = client.emailPickupReady({ despatchNo, ...message });
        expect((yield* email.pipe(Effect.flip))._tag).toBe("InvalidState");
        yield* client.setReadyForPickup({ despatchNo, ready: true });
        // Marking it emails nobody: that takes a person.
        expect(sent).toEqual([]);
        yield* email;
        expect(sent).toHaveLength(1);

        yield* client.recordDeliveryWithoutTrip({
          despatchNo,
          outcome: "delivered",
          receiverName: "ZZ Receiver",
          note: "",
          capturedAt: new Date(),
          idempotencyKey: `zz-pickup-${despatchNo}`,
        });
        expect((yield* email.pipe(Effect.flip))._tag).toBe("InvalidState");
        expect(sent).toHaveLength(1);
      }).pipe(reset),
    );
  },
);
