import { expect } from "@effect/vitest";
import {
  businessDate,
  CustomerRequest,
  type IsoDate,
  MAX_OPEN_PORTAL_REQUESTS,
  StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CustomerRequestHandlers, PortalRequestHandlers } from "../src/portal-requests/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { OrderStatusHandlers, StatusLinkHandlers } from "../src/status-links/handlers.ts";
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

const day = (s: string) => s as IsoDate;
const WANTED = day("2034-05-02");

/**
 * A customer with an approved item ordered once before, and a customer-wide link that takes
 * requests.
 */
const customerWithLink = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [machine] });
  yield* rpc.createOrderFromSpec({ specNo, quantity: 1000, dueOn: day("2034-01-10") });
  const { token, link } = yield* rpc.createStatusLink({ customerCode, allowRequests: true });
  return { customerCode, specNo, token, linkId: link.id };
});

const quoteRequest = (token: string) => ({
  token,
  contactName: "ZZ Buyer",
  contactEmail: "buyer@example.com",
  contactPhone: "604-555-0100",
  description: "ZZ shipper for six bottles",
  dimensions: "12 x 8 x 10 in",
  quantities: [500, 1000],
});

const orderRequest = (token: string, specNo: string) => ({
  token,
  contactName: "ZZ Buyer",
  specNo,
  quantity: 1000,
  customerPo: "ZZ-PO-REQ",
  wantedOn: WANTED,
});

layer(
  testLayer(
    Layer.mergeAll(
      StatusLinkHandlers,
      OrderStatusHandlers,
      PortalRequestHandlers,
      CustomerRequestHandlers,
      SalesOrderHandlers,
      QueueHandlers,
    ),
  ),
)("customer portal requests", (it) => {
  it("only a customer-wide link with requests allowed opens the requests", function* () {
    const { customerCode, specNo, token } = yield* customerWithLink;

    const view = yield* rpc.getOrderStatus({ token });
    expect(view.requests).toBe(true);
    const page = yield* rpc.getPortalRequests({ token });
    expect(page.items.map((i) => i.specNo)).toEqual([specNo]);
    expect(JSON.stringify(page.items).toLowerCase()).not.toContain("price");

    // A plain customer link, and an order link, offer no requests.
    const plain = yield* rpc.createStatusLink({ customerCode });
    expect((yield* rpc.getOrderStatus({ token: plain.token })).requests).toBe(false);
    yield* rpc.getPortalRequests({ token: plain.token }).pipe(refusedAs("StatusLinkInvalid"));
    const { order } = yield* rpc.createOrderFromSpec({
      specNo,
      quantity: 500,
      dueOn: day("2034-02-01"),
    });
    yield* rpc
      .createStatusLink({ orderNo: order.orderNo, allowRequests: true })
      .pipe(refusedAs("ValidationFailed"));

    // Revoked: refused like an unknown token.
    const { token: other, link } = yield* rpc.createStatusLink({
      customerCode,
      allowRequests: true,
    });
    yield* rpc.revokeStatusLink({ id: link.id });
    yield* rpc.requestQuote(quoteRequest(other)).pipe(refusedAs("StatusLinkInvalid"));
    yield* rpc.getPortalRequests({ token: "A".repeat(43) }).pipe(refusedAs("StatusLinkInvalid"));
  });

  it("one customer can't read or create anything for another", function* () {
    const a = yield* customerWithLink;
    const b = yield* customerWithLink;

    yield* rpc.requestQuote(quoteRequest(a.token));
    // B's item through A's link is refused, and nothing is written.
    yield* rpc.requestOrder(orderRequest(a.token, b.specNo)).pipe(refusedAs("ValidationFailed"));

    const pageA = yield* rpc.getPortalRequests({ token: a.token });
    const pageB = yield* rpc.getPortalRequests({ token: b.token });
    expect(pageA.requests).toHaveLength(1);
    expect(pageB.requests).toHaveLength(0);
    expect(pageA.items.map((i) => i.specNo)).toEqual([a.specNo]);
    expect(pageB.items.map((i) => i.specNo)).toEqual([b.specNo]);

    expect(yield* rpc.listCustomerRequests({ customerCode: b.customerCode })).toHaveLength(0);
  });

  it("caps what a customer sends", function* () {
    const { token, specNo, customerCode } = yield* customerWithLink;

    const huge = yield* Effect.exit(
      rpc.requestOrder({ ...orderRequest(token, specNo), quantity: 100_000_000 }),
    );
    expect(Exit.isFailure(huge)).toBe(true);
    yield* rpc
      .requestOrder({ ...orderRequest(token, specNo), wantedOn: day("2020-01-01") })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .requestQuote({ ...quoteRequest(token), contactName: "   " })
      .pipe(refusedAs("ValidationFailed"));

    // At most so many waiting at once.
    yield* sql`
        INSERT INTO portal_requests (kind, customer_code, status_link_id, contact_name,
                                     description, quantities)
        SELECT 'quote', ${customerCode}, sl.id, 'ZZ', 'ZZ filler', '{100}'
        FROM status_links sl, generate_series(1, ${MAX_OPEN_PORTAL_REQUESTS})
        WHERE sl.customer_code = ${customerCode} AND sl.allow_requests LIMIT ${MAX_OPEN_PORTAL_REQUESTS}
      `;
    yield* rpc.requestQuote(quoteRequest(token)).pipe(refusedAs("ValidationFailed"));
  });

  it("staff turn a quote request into a quote, and the customer sees it", function* () {
    const { token, customerCode } = yield* customerWithLink;
    const sent = yield* rpc.requestQuote(quoteRequest(token));
    expect(sent.status).toBe("new");

    const waiting = yield* rpc.workQueues({ asOf: businessDate() });
    expect(waiting.customerRequests).toBeGreaterThan(0);

    const [listed] = yield* rpc.listCustomerRequests({ customerCode, status: "new" });
    expect(listed!.id).toBe(sent.id);
    expect(listed!.contactEmail).toBe("buyer@example.com");
    // The shop floor can't read requests at all.
    yield* rpc
      .getCustomerRequest({ id: sent.id })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));

    const accepted = yield* rpc.acceptQuoteRequest({
      id: sent.id,
      quoteType: "slotted",
      reply: "We'll send the quote this week.",
    });
    expect(accepted.status).toBe("accepted");
    expect(accepted.quoteNo).not.toBeNull();
    // Priced at what they asked for, not at the type's usual size and quantities.
    const [quote] = yield* sql<{
      inputs: { L: number; W: number; D: number; columns: { values: ReadonlyArray<number> } };
      quantities: ReadonlyArray<number>;
    }>`
        SELECT q.inputs,
               (SELECT array_agg(b.quantity::float8 ORDER BY b.quantity) FROM quote_breaks b
                WHERE b.quote_id = q.id) AS quantities
        FROM quotes q WHERE q.quote_no = ${accepted.quoteNo}
      `;
    expect(quote!.inputs).toMatchObject({ L: 12, W: 8, D: 10 });
    expect(quote!.inputs.columns.values).toEqual([500, 1000]);
    expect(quote!.quantities).toEqual([500, 1000]);

    yield* rpc.declineCustomerRequest({ id: sent.id, reply: "No" }).pipe(refusedAs("InvalidState"));

    const page = yield* rpc.getPortalRequests({ token });
    expect(page.requests[0]).toMatchObject({
      id: sent.id,
      status: "accepted",
      reply: "We'll send the quote this week.",
      quoteNo: accepted.quoteNo,
    });
  });

  it("tells the account's rep and the order desk of a request, until it is decided", function* () {
    const { customerCode, token } = yield* customerWithLink;
    const person = (name: string, role: string, rep: string | null, orderDesk = false) =>
      Effect.gen(function* () {
        const id = `zz-${zz("Q").toLowerCase()}`;
        yield* sql`
            INSERT INTO auth_user (id, name, email, email_verified)
            VALUES (${id}, ${name}, ${`${id}@rlpackaging.ca`}, true)
          `;
        yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
        if (rep !== null || orderDesk) {
          yield* sql`
              INSERT INTO staff_preferences (user_id, rep_code, order_desk)
              VALUES (${id}, ${rep}, ${orderDesk})
            `;
        }
        return id;
      });
    const rep = yield* fixtures.referenceCode("rep", zz("R"));
    const otherRep = yield* fixtures.referenceCode("rep", zz("R"));
    yield* sql`UPDATE customers SET rep_code = ${rep} WHERE code = ${customerCode}`;
    const theirs = yield* person("ZZ Their rep", "sales", rep);
    const another = yield* person("ZZ Other rep", "sales", otherRep);
    const desk = yield* person("ZZ Order desk", "sales", null);
    const floor = yield* person("ZZ Operator", "production", null);
    // Put on the order desk: told whatever their role, but not of what they can't answer.
    const runsOffice = yield* person("ZZ Office", "estimating", null, true);
    const mechanic = yield* person("ZZ Mechanic", "production", null, true);

    const request = yield* rpc.requestQuote(quoteRequest(token));
    const told = sql<{ id: string; excerpt: string; path: string }>`
        SELECT user_id AS id, excerpt, path FROM notifications
        WHERE kind = 'request' AND record_key = ${customerCode}
          AND user_id IN (${theirs}, ${another}, ${desk}, ${floor}, ${runsOffice}, ${mechanic})
      `;
    const notices = yield* told;
    expect(notices.map((n) => n.id).sort()).toEqual([theirs, desk, runsOffice].sort());
    expect(notices[0]!.excerpt).toContain("Asks for a quote");
    expect(notices[0]!.path).toBe(`/customer-requests/${request.id}`);

    // Someone declines it: whoever hasn't looked yet has nothing left to do.
    yield* rpc.declineCustomerRequest({ id: request.id, reply: "ZZ too small" });
    expect(yield* told).toEqual([]);
  });

  it("staff who can't see contact details read a request without them", function* () {
    const { token, customerCode } = yield* customerWithLink;
    const sent = yield* rpc.requestQuote(quoteRequest(token));
    // No built-in role reads requests without `contacts.view` today; a role could.
    const reader = as(
      new StaffUser({ ...testUser, roles: ["readonly"], permissions: ["sales.view"] }),
    );

    const one = yield* rpc.getCustomerRequest({ id: sent.id }).pipe(reader);
    expect(one).toMatchObject({ id: sent.id, contactEmail: "", contactPhone: "" });
    const listed = yield* rpc.listCustomerRequests({ customerCode, status: "new" }).pipe(reader);
    expect(listed[0]).toMatchObject({ id: sent.id, contactEmail: "", contactPhone: "" });
    // `RpcTest` hands answers over as they are; the browser gets them encoded, which a
    // copy that is not a `CustomerRequest` fails.
    yield* Schema.encodeUnknownEffect(CustomerRequest)(one);
    yield* Schema.encodeUnknownEffect(Schema.Array(CustomerRequest))(listed);
  });

  it("staff turn an order request into an order under the normal rules", function* () {
    const { token, specNo, customerCode } = yield* customerWithLink;
    const sent = yield* rpc.requestOrder(orderRequest(token, specNo));
    expect(sent.quantities).toEqual([1000]);

    // An account on stop can't take the order, and the request stays new.
    yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
    yield* rpc.acceptOrderRequest({ id: sent.id }).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getCustomerRequest({ id: sent.id })).status).toBe("new");
    yield* sql`UPDATE customers SET credit_status = 'clear' WHERE code = ${customerCode}`;

    // Someone who can't enter orders can't accept or decline it.
    yield* rpc
      .declineCustomerRequest({ id: sent.id, reply: "No" })
      .pipe(asRoles(["estimating"]), refusedAs("Forbidden"));

    const accepted = yield* rpc.acceptOrderRequest({ id: sent.id, quantity: 1200 });
    expect(accepted.orderNo).not.toBeNull();
    const order = yield* rpc.getSalesOrder({ orderNo: accepted.orderNo! });
    expect(order.customerCode).toBe(customerCode);
    expect(order.customerPo).toBe("ZZ-PO-REQ");
    expect(order.lines[0]!.quantity).toBe(1200);
    expect(order.lines[0]!.dueOn).toBe(WANTED);

    const page = yield* rpc.getPortalRequests({ token });
    expect(page.requests[0]).toMatchObject({ status: "accepted", orderNo: accepted.orderNo });
  });

  it("staff decline a request with a reply the customer reads", function* () {
    const { token } = yield* customerWithLink;
    const sent = yield* rpc.requestQuote(quoteRequest(token));
    const declined = yield* rpc.declineCustomerRequest({
      id: sent.id,
      reply: "We don't make this size.",
    });
    expect(declined.status).toBe("declined");
    expect(declined.decidedBy).not.toBeNull();
    const page = yield* rpc.getPortalRequests({ token });
    expect(page.requests[0]).toMatchObject({
      status: "declined",
      reply: "We don't make this size.",
    });
  });
});
