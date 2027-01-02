import { expect } from "@effect/vitest";
import { type CustomerCode, EMAIL_ATTACHED_MAX_BYTES, type EmailedDocument } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { EmailLinks } from "../src/mail/EmailLinks.ts";
import { type MailMessage, NOT_SET_UP } from "../src/mail/Mailer.ts";
import { attach, standInMailer } from "./office-records.ts";
import { intoStock, issuedInvoice, newItem, salesOrder, shipLines } from "./records.ts";
import {
  asRoles,
  fixtures,
  insert,
  layer,
  orderEntry,
  refusedAs,
  rpc,
  testLayer,
  testUser,
  update,
  zz,
} from "./support.ts";
import { handedOver } from "./transport-records.ts";

/**
 * Documents emailed by staff (docs/email.md, "Documents staff email"): who each is offered to,
 * what stops one, that the document counts as sent only once its email has gone, and the link
 * that stands in for a file too big to attach.
 */

const { layer: TestMailer, capturing, reset } = standInMailer();

const PDF = new TextEncoder().encode("%PDF-1.7 ZZ");
const SITE = "https://zz.example.com";
const message = {
  recipients: ["zz.buyer@example.com"],
  subject: "ZZ subject",
  body: "ZZ words",
};

/** An order for 10 by ZZ Olga at a ZZ customer, shipped as a pickup; its invoice is pending. */
const shipped = Effect.gen(function* () {
  const { customerCode, partId } = yield* newItem({
    customer: { email: "zz.office@example.com; zz.ap@example.com" },
  });
  const olga = { forename: "ZZ Olga", surname: "Orders", email: "zz.olga@example.com" };
  const contactId = yield* insert("contacts", { customerCode, ...olga });
  const ann = { forename: "ZZ Ann", surname: "Accounts", email: "zz.ann@example.com" };
  const accountsContactId = yield* insert("contacts", { customerCode, ...ann });
  const { orderNo, lineId } = yield* salesOrder(
    customerCode,
    [{ partId, quantity: 10, price: 2, orderType: "sales_only" }],
    { contactId, createdBy: yield* orderEntry },
  );
  yield* intoStock(partId, 10);
  const bol = yield* shipLines(customerCode, [[lineId, 10]], { deliveryMethod: "pickup" });
  const { despatchNo } = bol;
  return { customerCode, orderNo, despatchNo, invoiceNo: bol.invoiceNo!, accountsContactId };
});

layer(testLayer(Layer.mergeAll(RpcHandlers, TestMailer, EmailLinks.layer)), { timeout: 60_000 })(
  "documents staff email",
  (it) => {
    it("offers the contact marked for a document, else who the order is with", function* () {
      const { orderNo, invoiceNo, despatchNo, accountsContactId } = yield* shipped;
      const offered = (document: EmailedDocument, number: number) =>
        rpc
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

      const marked = yield* rpc.updateContact({ id: accountsContactId, getsInvoices: true });
      expect(marked).toMatchObject({ getsInvoices: true, getsPickupNotices: false });
      expect(yield* offered("invoice", invoiceNo)).toEqual([["zz.ann@example.com", "marked"]]);
      expect(yield* offered("pickup", despatchNo)).toEqual(olga);

      // The shop floor may open a BOL, and never sees a customer's address.
      const floor = yield* rpc
        .getDocumentEmailing({ document: "pickup", numbers: [despatchNo] })
        .pipe(asRoles(["shopfloor"]));
      expect(floor.recipients).toEqual([]);
      yield* rpc
        .getDocumentEmailing({ document: "invoice", numbers: [invoiceNo] })
        .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
    });

    it.within(reset)(
      "emails an issued invoice, with the signed BOL where the customer wants it",
      function* () {
        const { customerCode, invoiceNo, despatchNo } = yield* shipped;
        const sent = capturing();
        const email = (withSignedBol: boolean) =>
          rpc.emailInvoices({
            invoiceNos: [invoiceNo],
            ...message,
            pdf: PDF,
            pdfName: "PO-ZZ - Invoice",
            withSignedBol: withSignedBol ? [invoiceNo] : [],
            site: SITE,
          });
        const refused = refusedAs("InvalidState");

        // A draft; then issued, with no signed BOL to go with it.
        yield* email(false).pipe(refused);
        yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
        yield* email(true).pipe(refused);

        // The customer wants the signed BOL: not before it is there, and not without it after.
        yield* update("customers", { code: customerCode }, { signedBolRequired: true });
        yield* email(false).pipe(refused);
        yield* rpc.uploadProofOfDelivery({
          despatchNo,
          fileName: "zz-signed.pdf",
          contentType: "application/pdf",
          data: PDF,
        });
        yield* email(false).pipe(refused);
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
              { name: "PO-ZZ - Invoice.pdf", contentType: "application/pdf", content: PDF },
            ],
          },
        ]);
        const invoice = { document: "invoice", numbers: [invoiceNo] } as const;
        expect((yield* rpc.getDocumentEmailing(invoice)).emails).toMatchObject([
          {
            outcome: "sent",
            recipients: ["zz.buyer@example.com"],
            cc: [testUser.email],
            attachments: ["PO-ZZ - Invoice.pdf"],
            sentByName: testUser.name,
          },
        ]);
        // It counts as sent, without anybody marking it.
        expect(yield* rpc.getInvoice({ invoiceNo })).toMatchObject({
          notSent: false,
          sends: [{ method: "email", sentTo: "zz.buyer@example.com", withSignedBol: true }],
        });
      },
    );

    it.within(reset)("marks an acknowledgement sent only once its email has gone", function* () {
      const { orderNo } = yield* shipped;
      const email = rpc.emailOrderAcknowledgements({
        orderNos: [orderNo],
        ...message,
        pdf: PDF,
        site: SITE,
      });
      const sentAt = rpc
        .getOrderAcknowledgement({ orderNo })
        .pipe(Effect.map((ack) => ack.ackSentAt));

      // A site without the mail keys sends nothing: only the attempt is kept.
      expect(yield* email).toMatchObject({ outcome: "logged", detail: NOT_SET_UP });
      expect(yield* sentAt).toBeNull();

      capturing();
      expect(yield* email).toMatchObject({ outcome: "sent" });
      expect(yield* sentAt).not.toBeNull();
    });

    it.within(reset)(
      "emails one customer several acknowledgements, a cancelled order's among them",
      function* () {
        const { customerCode, orderNo } = yield* shipped;
        const theirs = yield* shipped;
        const pat = { customerCode, surname: "ZZ Pat", email: "zz.pat@example.com" };
        const contactId = yield* insert("contacts", pat);
        const cancelled = { contactId, status: "cancelled", createdBy: yield* orderEntry };
        const { orderNo: cancelledNo } = yield* salesOrder(customerCode, [], cancelled);
        const orderNos = [cancelledNo, orderNo];
        // Nobody is marked for them: whoever placed any of the orders.
        const { recipients } = yield* rpc.getDocumentEmailing({
          document: "acknowledgement",
          numbers: orderNos,
        });
        expect(recipients.map((r) => r.email)).toEqual([
          "zz.olga@example.com",
          "zz.pat@example.com",
        ]);

        const sent = capturing();
        const email = (nos: ReadonlyArray<number>) =>
          rpc.emailOrderAcknowledgements({ orderNos: nos, ...message, pdf: PDF, site: SITE });
        // One customer's never goes to another.
        yield* email([orderNo, theirs.orderNo]).pipe(refusedAs("ValidationFailed"));
        expect(sent).toEqual([]);

        yield* email(orderNos);
        expect(sent).toHaveLength(1);
        const acks = yield* rpc.listOrderAcknowledgements({ orderNos });
        expect(acks.map((a) => [a.orderNo, a.status, a.ackSentAt !== null])).toEqual([
          [orderNo, "complete", true],
          [cancelledNo, "cancelled", true],
        ]);
      },
    );

    it.within(reset)(
      "emails a PO with the files picked, records the send and locks the PO",
      function* () {
        const supplierCode = yield* fixtures.supplier();
        const emails = { email: "zz.info@example.com", poEmail: "zz.pos@example.com" };
        yield* update("suppliers", { code: supplierCode }, emails);
        const { poNo } = yield* rpc.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ tape", quantity: 2 }],
        });
        const offered = rpc
          .getDocumentEmailing({ document: "purchase_order", numbers: [poNo] })
          .pipe(Effect.map((e) => e.recipients.map((r) => r.email)));
        expect(yield* offered).toEqual(["zz.pos@example.com"]);
        yield* rpc.createSupplierContact({
          supplierCode,
          surname: "ZZ Desk",
          email: "zz.desk@example.com",
          getsPurchaseOrders: true,
        });
        expect(yield* offered).toEqual(["zz.desk@example.com"]);

        // Two approved revisions of one drawing (the first is old), and a file of our own.
        const drawing = (revision: string, daysAgo: number) => {
          const at = new Date(Date.now() - daysAgo * 86_400_000);
          const approved = { uploadedAt: at, approvedAt: at, approvedBy: testUser.id };
          const contentType = "image/vnd.dxf";
          const content = new Uint8Array([2, 2, 2, 2]);
          return { drawing: "cad", revision, contentType, content, ...approved };
        };
        const old = yield* attach({ poNo }, "zz-rev1.dxf", drawing("1", 3));
        const current = yield* attach({ poNo }, "zz-rev2.dxf", drawing("2", 2));
        yield* attach({ poNo }, "zz-ours.txt");
        const sent = capturing();
        const email = (attachmentIds: ReadonlyArray<number>) =>
          rpc.emailPurchaseOrders({
            poNos: [poNo],
            ...message,
            pdf: PDF,
            attachmentIds,
            note: "ZZ rush",
            site: SITE,
          });

        yield* email([old, current]).pipe(refusedAs("ValidationFailed"));
        expect((yield* rpc.getPurchaseOrder({ poNo })).printedAt).toBeNull();
        expect(sent).toEqual([]);

        yield* email([current]);
        expect(sent[0]!.attachments).toEqual([
          { name: `Purchase order ${poNo}.pdf`, contentType: "application/pdf", content: PDF },
          {
            name: "zz-rev2.dxf",
            contentType: "image/vnd.dxf",
            content: new Uint8Array([2, 2, 2, 2]),
          },
        ]);
        const order = yield* rpc.getPurchaseOrder({ poNo });
        expect(order.printedAt).not.toBeNull();
        expect(order.sends).toMatchObject([
          {
            method: "email",
            sentTo: "zz.buyer@example.com",
            note: "ZZ rush",
            files: [{ fileName: "zz-rev2.dxf" }],
          },
        ]);
      },
    );

    it.within(reset)("emails one customer several invoices, and records it on each", function* () {
      const invoiced = Effect.gen(function* () {
        const customerCode = yield* fixtures.customer(zz("C"), { taxPct: 0 });
        const one = yield* issuedInvoice(customerCode);
        const two = yield* issuedInvoice(customerCode);
        return [one.invoiceNo, two.invoiceNo] as const;
      });
      const [first, second] = yield* invoiced;
      const [theirs] = yield* invoiced;
      const sent = capturing();
      const email = (invoiceNos: ReadonlyArray<number>) =>
        rpc.emailInvoices({
          invoiceNos,
          ...message,
          pdf: PDF,
          pdfName: "ZZ invoices",
          withSignedBol: [],
          site: SITE,
        });

      // One customer's invoice never goes to another.
      yield* email([first, theirs]).pipe(refusedAs("ValidationFailed"));
      expect(sent).toEqual([]);

      yield* email([second, first]);
      expect(sent).toHaveLength(1);
      for (const no of [first, second]) {
        const { emails } = yield* rpc.getDocumentEmailing({ document: "invoice", numbers: [no] });
        expect(emails.map((e) => [e.number, e.outcome])).toEqual([[no, "sent"]]);
      }
    });

    it.within(reset)("sends what is too big to attach as a link, open for 30 days", function* () {
      const sql = yield* SqlClient.SqlClient;
      const supplierCode = yield* fixtures.supplier();
      const poNos = yield* Effect.forEach([1, 2], (quantity) =>
        rpc
          .createPurchaseOrder({
            type: "sundry",
            supplierCode,
            lines: [{ description: "ZZ tape", quantity }],
          })
          .pipe(Effect.map((po) => po.poNo)),
      );
      const ours = yield* attach({ poNo: poNos[1]! }, "zz-ours.txt");
      const big = new Uint8Array(EMAIL_ATTACHED_MAX_BYTES + 1);
      big.set(PDF);
      const email = rpc.emailPurchaseOrders({
        poNos,
        ...message,
        pdf: big,
        attachmentIds: [ours],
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
      const filesOf = (poNo: number) =>
        Effect.map(rpc.getPurchaseOrder({ poNo }), (po) =>
          po.sends.map((send) => send.files.map((f) => f.fileName)),
        );
      expect(yield* filesOf(poNos[0]!)).toEqual([[]]);
      expect(yield* filesOf(poNos[1]!)).toEqual([["zz-ours.txt"]]);

      yield* sql`
        UPDATE email_links SET expires_at = now() - interval '1 second'
        WHERE email_send_id = ${recorded.id}
      `;
      expect(yield* files.open(token)).toBeUndefined();
    });

    it.within(reset)(
      "emails a supplier quote request and marks it sent once it has gone",
      function* () {
        const supplierCode = yield* fixtures.supplier();
        const request = (description: string) =>
          rpc
            .createSupplierRequest({
              supplierCode,
              description,
              breaks: [{ quantity: 20, unitCode: "MSF" }],
            })
            .pipe(Effect.map((made) => made.requestNo));
        const requestNo = yield* request("ZZ odd board");
        const otherNo = yield* request("ZZ other board");
        yield* rpc.createSupplierContact({
          supplierCode,
          surname: "ZZ Quotes",
          email: "zz.quotes@example.com",
          getsQuoteRequests: true,
        });
        const { recipients } = yield* rpc.getDocumentEmailing({
          document: "supplier_request",
          numbers: [requestNo],
        });
        expect(recipients.map((r) => [r.email, r.source])).toEqual([
          ["zz.quotes@example.com", "marked"],
        ]);
        const drawing = yield* attach({ supplierRequestNo: requestNo }, "zz-insert.txt");
        const stray = yield* attach({ supplierRequestNo: otherNo }, "zz-other.txt");
        const emailWith = (attachmentIds: ReadonlyArray<number>) =>
          rpc.emailSupplierRequest({ requestNo, ...message, attachmentIds, site: SITE });
        const email = emailWith([drawing]);
        // A file of another request is refused.
        yield* emailWith([drawing, stray]).pipe(refusedAs("ValidationFailed"));
        const status = rpc
          .getSupplierRequest({ requestNo })
          .pipe(Effect.map((r) => [r.status, r.sentMethod, r.sentTo]));

        yield* email;
        expect((yield* status)[0]).toBe("draft");
        const mails = capturing();
        yield* email;
        expect(yield* status).toEqual(["sent", "email", "zz.buyer@example.com"]);
        expect(mails.map((m) => m.attachments?.map((a) => a.name))).toEqual([["zz-insert.txt"]]);
      },
    );

    it.within(reset)(
      "emails a customer their price letter only once the increase is approved",
      function* () {
        const [customerCode, other, uncovered] = (yield* Effect.forEach(["A", "B", "D"], (c) =>
          fixtures.customer(zz(c)),
        )) as [CustomerCode, CustomerCode, CustomerCode];
        const id = yield* insert("price_increases", {
          kind: "customer",
          name: "ZZ spring",
          status: "draft",
          effectiveDate: "2040-03-01",
          defaultPct: 5,
        });
        for (const code of [customerCode, other]) {
          yield* insert("price_increase_customers", { increaseId: id, customerCode: code, pct: 5 });
        }
        const sent = capturing();
        const email = (code: CustomerCode) =>
          rpc.emailPriceIncreaseLetter({
            id,
            customerCode: code,
            ...message,
            pdf: PDF,
            site: SITE,
          });
        // A draft; then approved, for a customer it does not cover.
        yield* email(customerCode).pipe(refusedAs("InvalidState"));
        yield* update("price_increases", { id }, { status: "applied" });
        yield* email(uncovered).pipe(refusedAs("InvalidState"));
        expect(sent).toEqual([]);

        yield* email(customerCode);
        const emailsOf = (code: CustomerCode) =>
          rpc
            .getDocumentEmailing({ document: "price_increase", numbers: [id], customerCode: code })
            .pipe(Effect.map((e) => e.emails.length));
        // Each customer's own: the other's letter hasn't gone.
        expect([yield* emailsOf(customerCode), yield* emailsOf(other)]).toEqual([1, 0]);
      },
    );

    it.within(reset)(
      "tells a customer of a pickup only while it is ready and waiting",
      function* () {
        const { despatchNo } = yield* shipped;
        const sent = capturing();
        const email = rpc.emailPickupReady({ despatchNo, ...message });
        yield* email.pipe(refusedAs("InvalidState"));
        yield* rpc.setReadyForPickup({ despatchNo, ready: true });
        // Marking it emails nobody: that takes a person.
        expect(sent).toEqual([]);
        yield* email;
        expect(sent).toHaveLength(1);

        yield* rpc.recordDeliveryWithoutTrip(handedOver(despatchNo));
        yield* email.pipe(refusedAs("InvalidState"));
        expect(sent).toHaveLength(1);
      },
    );
  },
);
