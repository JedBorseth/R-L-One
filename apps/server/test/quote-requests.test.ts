import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { as, asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

/** Quote requests: the queue of what people asked us to price, and the quotes that answer them. */

const rpc = RpcTest.makeClient(RlOneRpcs);
const day = (s: string) => s as IsoDate;

/** A member of staff with `roles` and a sign-in row. */
const staff = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

const contactOf = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO contacts (customer_code, surname) VALUES (${customerCode}, 'Buyer') RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("quote requests", (it) => {
  it.effect("takes a request from a customer or a company not on file, and from nobody else", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const customerCode = yield* fixtures.customer();
      const other = yield* contactOf(yield* fixtures.customer());
      const refused = yield* Effect.all([
        client.createQuoteRequest({ title: "ZZ tray" }).pipe(Effect.flip),
        client.createQuoteRequest({ title: "   ", company: "ZZ Co" }).pipe(Effect.flip),
        client.createQuoteRequest({ title: "ZZ tray", customerCode: "ZZNOBODY" }).pipe(Effect.flip),
        client
          .createQuoteRequest({ title: "ZZ tray", customerCode, contactId: other })
          .pipe(Effect.flip),
      ]);
      expect(refused.map((e) => e._tag)).toEqual([
        "ValidationFailed",
        "ValidationFailed",
        "UnknownReference",
        "ValidationFailed",
      ]);

      const made = yield* client.createQuoteRequest({
        title: "ZZ tray",
        company: "ZZ Riverside",
        contactName: "ZZ Robin",
        contactEmail: "robin@zz.example",
        contactPhone: "604 555 0100",
        details: "Call 604 555 0100 about 500 trays",
        dueOn: day("2033-02-01"),
      });
      expect(made).toMatchObject({
        status: "new",
        company: "ZZ Riverside",
        customerCode: null,
        createdByName: testUser.name,
        quotes: [],
        files: 0,
      });
      // It carries a contact's phone and email, which the shop floor never sees.
      const hidden = yield* client
        .getQuoteRequest({ requestNo: made.requestNo })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(hidden._tag).toBe("Forbidden");
    }),
  );

  it.effect("tells whoever a request is given to, once", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const customerCode = yield* fixtures.customer(undefined, { name: "ZZ Asking Co" });
      const estimator = yield* staff(["estimating"], "ZZ Estimator");
      const { requestNo } = yield* client.createQuoteRequest({
        title: "ZZ shipper",
        customerCode,
        assignedTo: estimator.email,
        dueOn: day("2033-02-01"),
      });
      const mine = client.listNotifications({}).pipe(
        as(estimator),
        Effect.map((page) =>
          page.notifications.filter(
            (n) => n.recordKind === "quoteRequest" && n.kind === "assigned",
          ),
        ),
      );
      expect(yield* mine).toMatchObject([
        { recordKey: String(requestNo), path: `/quote-requests/${requestNo}` },
      ]);
      yield* client.updateQuoteRequest({ requestNo, details: "ZZ kraft" });
      expect(yield* mine).toHaveLength(1);

      const queue = yield* client.pageQuoteRequests({
        assignedTo: estimator.email,
        status: "open",
      });
      expect(queue.rows.map((r) => [r.requestNo, r.assignedToName])).toEqual([
        [requestNo, "ZZ Estimator"],
      ]);
      expect((yield* client.pageQuoteRequests({ customerCode, unassigned: true })).rows).toEqual(
        [],
      );
    }),
  );

  it.effect("starts a quote with what was asked for, and follows it until it is sent", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const contactId = yield* contactOf(customerCode);
      const late = yield* client.createQuoteRequest({ title: "ZZ no date", customerCode });
      const { requestNo } = yield* client.createQuoteRequest({
        title: "ZZ shipper for bottles",
        details: "1,000 and 5,000, kraft",
        customerCode,
        contactId,
        dueOn: day("2033-02-01"),
      });
      const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
      yield* sql`
        INSERT INTO attachments (quote_request_id, file_name, content_type, size_bytes, content)
        VALUES (${requestNo}, 'zz-drawing.pdf', 'application/pdf', ${bytes.byteLength}, ${bytes})
      `;
      // Soonest due first.
      const queue = client
        .pageQuoteRequests({ customerCode, status: "open" })
        .pipe(Effect.map(({ rows }) => rows.map((r) => [r.requestNo, r.status])));
      expect(yield* queue).toEqual([
        [requestNo, "new"],
        [late.requestNo, "new"],
      ]);

      const quote = yield* client.createQuote({ quoteType: "slotted", requestNo });
      expect(quote).toMatchObject({
        customerCode,
        contactId,
        title: "ZZ shipper for bottles",
        quoteRequestNo: requestNo,
      });
      expect(quote.internalNotes).toContain("1,000 and 5,000, kraft");
      const files = yield* sql<{ name: string }>`
        SELECT file_name AS name FROM attachments
        WHERE quote_id = (SELECT id FROM quotes WHERE quote_no = ${quote.quoteNo})
      `;
      expect(files).toEqual([{ name: "zz-drawing.pdf" }]);
      expect(yield* client.getQuoteRequest({ requestNo })).toMatchObject({
        status: "quoting",
        files: 1,
        // Who asked is the contact picked, though no name was typed on the request.
        contactName: "Buyer",
        quotes: [{ quoteNo: quote.quoteNo, reference: quote.reference, status: "draft" }],
      });

      yield* sql`UPDATE quotes SET status = 'sent' WHERE quote_no = ${quote.quoteNo}`;
      expect((yield* client.getQuoteRequest({ requestNo })).status).toBe("quoted");
      expect(yield* queue).toEqual([[late.requestNo, "new"]]);

      // Closed, it can't be changed or quoted until it is opened again.
      const closed = yield* client.updateQuoteRequest({
        requestNo: late.requestNo,
        closed: true,
        closeNote: "ZZ priced by phone",
      });
      expect(closed).toMatchObject({ status: "closed", closedByName: testUser.name });
      const change = yield* client
        .updateQuoteRequest({ requestNo: late.requestNo, title: "ZZ other" })
        .pipe(Effect.flip);
      expect(change._tag).toBe("InvalidState");
      const start = { quoteType: "slotted" as const, requestNo: late.requestNo };
      expect((yield* client.createQuote(start).pipe(Effect.flip))._tag).toBe("ValidationFailed");
      const again = yield* client.updateQuoteRequest({ requestNo: late.requestNo, closed: false });
      expect(again).toMatchObject({ status: "new", closedAt: null, closeNote: "" });
    }),
  );

  it.effect("notes who asked on a quote for somebody not on file", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const { requestNo } = yield* client.createQuoteRequest({
        title: "ZZ mailer",
        company: "ZZ Riverside",
        contactName: "ZZ Robin",
      });
      const quote = yield* client.createQuote({ quoteType: "slotted", requestNo });
      expect(quote.customerCode).toBeNull();
      expect(quote.internalNotes).toContain("ZZ Riverside, ZZ Robin");
      // On file since: the quote picks its own customer.
      const customerCode = yield* fixtures.customer();
      const second = yield* client.createQuote({ quoteType: "slotted", requestNo, customerCode });
      expect(second).toMatchObject({ customerCode, contactId: null, quoteRequestNo: requestNo });
    }),
  );

  it.effect("lets the Quoting role ask a supplier for prices for a quote", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const estimator = asRoles(["estimating"]);
      const supplierCode = yield* fixtures.supplier();
      const quote = yield* client.createQuote({ quoteType: "slotted" });
      const input = { supplierCode, description: "ZZ board", breaks: [{ quantity: 1000 }] };
      const unknown = yield* client
        .createSupplierRequest({ ...input, quoteNo: 999_999_999 })
        .pipe(estimator, Effect.flip);
      expect(unknown._tag).toBe("NotFound");
      const asked = yield* client
        .createSupplierRequest({ ...input, quoteNo: quote.quoteNo })
        .pipe(estimator);
      expect(asked).toMatchObject({ quoteNo: quote.quoteNo, quoteReference: quote.reference });
      yield* client.createSupplierRequest(input);
      const { requestNo } = asked;
      yield* client.recordSupplierRequestSent({ requestNo, method: "email" }).pipe(estimator);
      const replied = yield* client
        .recordSupplierRequestReply({ requestNo, prices: [{ seq: 1, price: 0.5 }] })
        .pipe(estimator);
      expect(replied.status).toBe("replied");
      const forQuote = yield* client.listSupplierRequests({
        quoteNo: quote.quoteNo,
        includeClosed: true,
      });
      expect(forQuote.map((r) => r.requestNo)).toEqual([requestNo]);
      // Purchase orders stay with purchasing, and the shop floor asks nobody for prices.
      const po = yield* client
        .createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ", quantity: 1 }],
        })
        .pipe(estimator, Effect.flip);
      expect(po._tag).toBe("Forbidden");
      const floor = yield* client
        .createSupplierRequest(input)
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(floor._tag).toBe("Forbidden");
    }),
  );
});
