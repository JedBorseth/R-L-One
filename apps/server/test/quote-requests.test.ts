import { expect } from "@effect/vitest";
import { type IsoDate, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import {
  as,
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

/** Quote requests: the queue of what people asked us to price, and the quotes that answer them. */

const day = (s: string) => s as IsoDate;

/** A member of staff with `roles` and a sign-in row. */
const staff = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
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
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO contacts (customer_code, surname) VALUES (${customerCode}, 'Buyer') RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("quote requests", (it) => {
  it("takes a request from a customer or a company not on file, and from nobody else", function* () {
    const customerCode = yield* fixtures.customer();
    const other = yield* contactOf(yield* fixtures.customer());
    const refused = yield* Effect.all([
      rpc.createQuoteRequest({ title: "ZZ tray" }).pipe(Effect.flip),
      rpc.createQuoteRequest({ title: "   ", company: "ZZ Co" }).pipe(Effect.flip),
      rpc.createQuoteRequest({ title: "ZZ tray", customerCode: "ZZNOBODY" }).pipe(Effect.flip),
      rpc
        .createQuoteRequest({ title: "ZZ tray", customerCode, contactId: other })
        .pipe(Effect.flip),
    ]);
    expect(refused.map((e) => e._tag)).toEqual([
      "ValidationFailed",
      "ValidationFailed",
      "UnknownReference",
      "ValidationFailed",
    ]);

    const made = yield* rpc.createQuoteRequest({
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
    yield* rpc
      .getQuoteRequest({ requestNo: made.requestNo })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
  });

  it("tells whoever a request is given to, once", function* () {
    const customerCode = yield* fixtures.customer(undefined, { name: "ZZ Asking Co" });
    const estimator = yield* staff(["estimating"], "ZZ Estimator");
    const { requestNo } = yield* rpc.createQuoteRequest({
      title: "ZZ shipper",
      customerCode,
      assignedTo: estimator.email,
      dueOn: day("2033-02-01"),
    });
    const mine = rpc.listNotifications({}).pipe(
      as(estimator),
      Effect.map((page) =>
        page.notifications.filter((n) => n.recordKind === "quoteRequest" && n.kind === "assigned"),
      ),
    );
    expect(yield* mine).toMatchObject([
      { recordKey: String(requestNo), path: `/quote-requests/${requestNo}` },
    ]);
    yield* rpc.updateQuoteRequest({ requestNo, details: "ZZ kraft" });
    expect(yield* mine).toHaveLength(1);

    const queue = yield* rpc.pageQuoteRequests({
      assignedTo: estimator.email,
      status: "open",
    });
    expect(queue.rows.map((r) => [r.requestNo, r.assignedToName])).toEqual([
      [requestNo, "ZZ Estimator"],
    ]);
    expect((yield* rpc.pageQuoteRequests({ customerCode, unassigned: true })).rows).toEqual([]);
  });

  it("starts a quote with what was asked for, and follows it until it is sent", function* () {
    const customerCode = yield* fixtures.customer();
    const contactId = yield* contactOf(customerCode);
    const late = yield* rpc.createQuoteRequest({ title: "ZZ no date", customerCode });
    const { requestNo } = yield* rpc.createQuoteRequest({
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
    const queue = rpc
      .pageQuoteRequests({ customerCode, status: "open" })
      .pipe(Effect.map(({ rows }) => rows.map((r) => [r.requestNo, r.status])));
    expect(yield* queue).toEqual([
      [requestNo, "new"],
      [late.requestNo, "new"],
    ]);

    const quote = yield* rpc.createQuote({ quoteType: "slotted", requestNo });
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
    expect(yield* rpc.getQuoteRequest({ requestNo })).toMatchObject({
      status: "quoting",
      files: 1,
      // Who asked is the contact picked, though no name was typed on the request.
      contactName: "Buyer",
      quotes: [{ quoteNo: quote.quoteNo, reference: quote.reference, status: "draft" }],
    });

    yield* sql`UPDATE quotes SET status = 'sent' WHERE quote_no = ${quote.quoteNo}`;
    expect((yield* rpc.getQuoteRequest({ requestNo })).status).toBe("quoted");
    expect(yield* queue).toEqual([[late.requestNo, "new"]]);

    // Closed, it can't be changed or quoted until it is opened again.
    const closed = yield* rpc.updateQuoteRequest({
      requestNo: late.requestNo,
      closed: true,
      closeNote: "ZZ priced by phone",
    });
    expect(closed).toMatchObject({ status: "closed", closedByName: testUser.name });
    yield* rpc
      .updateQuoteRequest({ requestNo: late.requestNo, title: "ZZ other" })
      .pipe(refusedAs("InvalidState"));
    const start = { quoteType: "slotted" as const, requestNo: late.requestNo };
    yield* rpc.createQuote(start).pipe(refusedAs("ValidationFailed"));
    const again = yield* rpc.updateQuoteRequest({ requestNo: late.requestNo, closed: false });
    expect(again).toMatchObject({ status: "new", closedAt: null, closeNote: "" });
  });

  it("notes who asked on a quote for somebody not on file", function* () {
    const { requestNo } = yield* rpc.createQuoteRequest({
      title: "ZZ mailer",
      company: "ZZ Riverside",
      contactName: "ZZ Robin",
    });
    const quote = yield* rpc.createQuote({ quoteType: "slotted", requestNo });
    expect(quote.customerCode).toBeNull();
    expect(quote.internalNotes).toContain("ZZ Riverside, ZZ Robin");
    // On file since: the quote picks its own customer.
    const customerCode = yield* fixtures.customer();
    const second = yield* rpc.createQuote({ quoteType: "slotted", requestNo, customerCode });
    expect(second).toMatchObject({ customerCode, contactId: null, quoteRequestNo: requestNo });
  });

  it("lets the Quoting role ask a supplier for prices for a quote", function* () {
    const estimator = asRoles(["estimating"]);
    const supplierCode = yield* fixtures.supplier();
    const quote = yield* rpc.createQuote({ quoteType: "slotted" });
    const input = { supplierCode, description: "ZZ board", breaks: [{ quantity: 1000 }] };
    yield* rpc
      .createSupplierRequest({ ...input, quoteNo: 999_999_999 })
      .pipe(estimator, refusedAs("NotFound"));
    const asked = yield* rpc
      .createSupplierRequest({ ...input, quoteNo: quote.quoteNo })
      .pipe(estimator);
    expect(asked).toMatchObject({ quoteNo: quote.quoteNo, quoteReference: quote.reference });
    yield* rpc.createSupplierRequest(input);
    const { requestNo } = asked;
    yield* rpc.recordSupplierRequestSent({ requestNo, method: "email" }).pipe(estimator);
    const replied = yield* rpc
      .recordSupplierRequestReply({ requestNo, prices: [{ seq: 1, price: 0.5 }] })
      .pipe(estimator);
    expect(replied.status).toBe("replied");
    const forQuote = yield* rpc.listSupplierRequests({
      quoteNo: quote.quoteNo,
      includeClosed: true,
    });
    expect(forQuote.map((r) => r.requestNo)).toEqual([requestNo]);
    // Purchase orders stay with purchasing, and the shop floor asks nobody for prices.
    yield* rpc
      .createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ", quantity: 1 }],
      })
      .pipe(estimator, refusedAs("Forbidden"));
    yield* rpc.createSupplierRequest(input).pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
  });
});
