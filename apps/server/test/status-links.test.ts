import { describe, expect, it, layer } from "@effect/vitest";
import {
  businessDate,
  type IsoDate,
  OrderStatusRpcs,
  SalesOrderRpcs,
  StatusLinkRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays } from "../src/production/Calendar.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { OrderStatusHandlers, StatusLinkHandlers } from "../src/status-links/handlers.ts";
import {
  addWorkingDays,
  type LineFacts,
  lineEta,
  lineProgress,
} from "../src/status-links/progress.ts";
import { hashToken } from "../src/status-links/token.ts";
import { fixtures, testLayer, testUser } from "./support.ts";

const day = (s: string) => s as IsoDate;

const rows = <A extends object>(query: Effect.Effect<ReadonlyArray<A>, unknown, unknown>) =>
  query as Effect.Effect<ReadonlyArray<A>>;

/** A customer with an approved spec routed over two machines, and an order of it. */
const orderFor = (customerCode?: string) =>
  Effect.gen(function* () {
    const code = customerCode ?? (yield* fixtures.customer());
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const { specNo } = yield* fixtures.spec(code, { machines: [m1, m2] });
    const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
    const { order, line } = yield* orders.createOrderFromSpec({
      specNo,
      quantity: 1000,
      dueOn: day("2033-03-04"),
      customerPo: "PO-ZZ-STATUS",
    });
    return { customerCode: code, orderNo: order.orderNo, line };
  });

layer(testLayer(Layer.mergeAll(StatusLinkHandlers, OrderStatusHandlers, SalesOrderHandlers)))(
  "order-status links",
  (it) => {
    it.effect("creates a link whose token is stored only as a hash", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const { orderNo, customerCode } = yield* orderFor();

        const { link, token } = yield* links.createStatusLink({ orderNo });
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(link.orderNo).toBe(orderNo);
        expect(link.customerCode).toBe(customerCode);
        expect(link.state).toBe("active");
        expect(link.createdBy).toBe(testUser.name);
        expect(link.tokenHint).toBe(token.slice(0, 6));
        expect(link.expiresOn).toBeNull();

        const stored = yield* rows(sql<{ tokenHash: string }>`
          SELECT token_hash AS "tokenHash" FROM status_links WHERE id = ${link.id}
        `);
        expect(stored[0]!.tokenHash).toBe(yield* hashToken(token));
        expect(stored[0]!.tokenHash).not.toContain(token);

        // Two links never share a token.
        const second = yield* links.createStatusLink({ orderNo });
        expect(second.token).not.toBe(token);
        const listed = yield* links.listStatusLinks({ orderNo });
        expect(listed.map((l) => l.id)).toEqual([second.link.id, link.id]);
      }),
    );

    it.effect("shows the order without prices, costs, notes or names", () =>
      Effect.gen(function* () {
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const status = yield* RpcTest.makeClient(OrderStatusRpcs);
        const { orderNo } = yield* orderFor();
        const { token } = yield* links.createStatusLink({ orderNo });

        const view = yield* status.getOrderStatus({ token });
        expect(view.scope).toBe("order");
        expect(view.asOf).toBe(businessDate());
        expect(view.orders.map((o) => o.orderNo)).toEqual([orderNo]);
        const [order] = view.orders;
        expect(order!.customerPo).toBe("PO-ZZ-STATUS");
        expect(order!.lines).toHaveLength(1);
        const [line] = order!.lines;
        expect(line!.description).toBe("Test RSC");
        expect(line!.quantity).toBe(1000);
        expect(line!.despatchedQty).toBe(0);
        expect(line!.progress).toBe("in_production");
        // Not planned yet: the line's due date.
        expect(line!.eta).toBe("2033-03-04");
        expect(line!.shipments).toEqual([]);

        const keys = JSON.stringify(view);
        for (const word of ["price", "cost", "value", "note", "instruction", "createdBy", "name"]) {
          expect(keys.toLowerCase()).not.toContain(word.toLowerCase());
        }
      }),
    );

    it.effect("a link for one order can't read another order", () =>
      Effect.gen(function* () {
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const status = yield* RpcTest.makeClient(OrderStatusRpcs);
        const a = yield* orderFor();
        const a2 = yield* orderFor(a.customerCode);
        const b = yield* orderFor();

        const forA = yield* links.createStatusLink({ orderNo: a.orderNo });
        const forB = yield* links.createStatusLink({ orderNo: b.orderNo });

        const viewA = yield* status.getOrderStatus({ token: forA.token });
        expect(viewA.orders.map((o) => o.orderNo)).toEqual([a.orderNo]);
        const viewB = yield* status.getOrderStatus({ token: forB.token });
        expect(viewB.orders.map((o) => o.orderNo)).toEqual([b.orderNo]);
        expect(viewA.orders.map((o) => o.orderNo)).not.toContain(a2.orderNo);

        // A token one character off, a short one, and the hint alone open nothing.
        const flipped = `${forA.token.slice(0, -1)}${forA.token.endsWith("A") ? "B" : "A"}`;
        for (const token of [flipped, forA.token.slice(0, 20), forA.link.tokenHint, "", "../1"]) {
          const error = yield* status.getOrderStatus({ token }).pipe(Effect.flip);
          expect(error._tag).toBe("StatusLinkInvalid");
        }
        // The stored hash is not a token either.
        const hash = yield* hashToken(forA.token);
        const error = yield* status.getOrderStatus({ token: hash }).pipe(Effect.flip);
        expect(error._tag).toBe("StatusLinkInvalid");
      }),
    );

    it.effect("a customer link lists only that customer's open orders", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const status = yield* RpcTest.makeClient(OrderStatusRpcs);
        const a = yield* orderFor();
        const a2 = yield* orderFor(a.customerCode);
        const closed = yield* orderFor(a.customerCode);
        const b = yield* orderFor();
        yield* sql`UPDATE sales_orders SET status = 'complete' WHERE order_no = ${closed.orderNo}`;

        const { link, token } = yield* links.createStatusLink({ customerCode: a.customerCode });
        expect(link.orderNo).toBeNull();
        const view = yield* status.getOrderStatus({ token });
        expect(view.scope).toBe("customer");
        expect(view.orders.map((o) => o.orderNo)).toEqual([a2.orderNo, a.orderNo]);
        expect(view.orders.map((o) => o.orderNo)).not.toContain(b.orderNo);

        // Customer links are listed by customer, order links by order.
        const byCustomer = yield* links.listStatusLinks({ customerCode: a.customerCode });
        expect(byCustomer.map((l) => l.id)).toEqual([link.id]);
        expect(yield* links.listStatusLinks({ orderNo: a.orderNo })).toEqual([]);
      }),
    );

    it.effect("a revoked link stops working and says who revoked it", () =>
      Effect.gen(function* () {
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const status = yield* RpcTest.makeClient(OrderStatusRpcs);
        const { orderNo } = yield* orderFor();
        const { link, token } = yield* links.createStatusLink({ orderNo });
        yield* status.getOrderStatus({ token });

        const revoked = yield* links.revokeStatusLink({ id: link.id });
        expect(revoked.state).toBe("revoked");
        expect(revoked.revokedBy).toBe(testUser.name);
        expect(revoked.revokedAt).not.toBeNull();
        expect(revoked.viewCount).toBe(1);
        expect(revoked.lastViewedAt).not.toBeNull();

        const error = yield* status.getOrderStatus({ token }).pipe(Effect.flip);
        expect(error._tag).toBe("StatusLinkInvalid");
        // Revoking again changes nothing; the refused view is not counted.
        const again = yield* links.revokeStatusLink({ id: link.id });
        expect(again.revokedAt).toEqual(revoked.revokedAt);
        expect(again.viewCount).toBe(1);

        const missing = yield* links.revokeStatusLink({ id: 2_000_000_000 }).pipe(Effect.flip);
        expect(missing._tag).toBe("NotFound");
      }),
    );

    it.effect("an expired link stops working after its last day", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const status = yield* RpcTest.makeClient(OrderStatusRpcs);
        const { orderNo } = yield* orderFor();
        const today = businessDate();

        const { link, token } = yield* links.createStatusLink({ orderNo, expiresOn: today });
        expect(link.expiresOn).toBe(today);
        yield* status.getOrderStatus({ token });

        yield* sql`
          UPDATE status_links SET expires_on = ${addDays(today, -1)}::date WHERE id = ${link.id}
        `;
        const error = yield* status.getOrderStatus({ token }).pipe(Effect.flip);
        expect(error._tag).toBe("StatusLinkInvalid");
        const [listed] = yield* links.listStatusLinks({ orderNo });
        expect(listed!.state).toBe("expired");

        const past = yield* links
          .createStatusLink({ orderNo, expiresOn: addDays(today, -1) })
          .pipe(Effect.flip);
        expect(past._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("refuses a cancelled order, an unknown order or customer, and a vague scope", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const { orderNo, customerCode } = yield* orderFor();

        const unknownOrder = yield* links
          .createStatusLink({ orderNo: 1_999_999_999 })
          .pipe(Effect.flip);
        expect(unknownOrder._tag).toBe("NotFound");
        const unknownCustomer = yield* links
          .createStatusLink({ customerCode: "ZZNOSUCH" })
          .pipe(Effect.flip);
        expect(unknownCustomer._tag).toBe("NotFound");
        const both = yield* links.createStatusLink({ orderNo, customerCode }).pipe(Effect.flip);
        expect(both._tag).toBe("ValidationFailed");
        const neither = yield* links.listStatusLinks({}).pipe(Effect.flip);
        expect(neither._tag).toBe("ValidationFailed");

        yield* sql`UPDATE sales_orders SET status = 'cancelled' WHERE order_no = ${orderNo}`;
        const cancelled = yield* links.createStatusLink({ orderNo }).pipe(Effect.flip);
        expect(cancelled._tag).toBe("InvalidState");
      }),
    );

    it.effect("reports planned ETAs, finished stock and shipments", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const links = yield* RpcTest.makeClient(StatusLinkRpcs);
        const status = yield* RpcTest.makeClient(OrderStatusRpcs);
        const { orderNo, customerCode, line } = yield* orderFor();
        const { token } = yield* links.createStatusLink({ orderNo });

        // Plan the job's last operation (Friday 2033-03-04): ETA two working days later.
        yield* sql`
          UPDATE job_operations SET planned_on = '2033-03-04'
          WHERE wo_no = ${line.worksOrderNo!}
            AND seq = (SELECT max(seq) FROM job_operations WHERE wo_no = ${line.worksOrderNo!})
        `;
        const planned = yield* status.getOrderStatus({ token });
        expect(planned.orders[0]!.lines[0]!.eta).toBe("2033-03-08");

        // Ship 400 of 1000.
        const [note] = yield* rows(sql<{ despatchNo: number }>`
          INSERT INTO despatch_notes (despatch_no, customer_code, despatch_date)
          VALUES (next_number('despatch'), ${customerCode}, '2033-02-20')
          RETURNING despatch_no AS "despatchNo"
        `);
        yield* sql`
          INSERT INTO despatch_lines (despatch_no, sales_order_line_id, part_id, quantity)
          VALUES (${note!.despatchNo}, ${line.id}, ${line.partId}, 400)
        `;
        yield* sql`UPDATE sales_order_lines SET despatched_qty = 400 WHERE id = ${line.id}`;
        const part = (yield* status.getOrderStatus({ token })).orders[0]!.lines[0]!;
        expect(part.progress).toBe("part_shipped");
        expect(part.despatchedQty).toBe(400);
        expect(part.shipments.map((s) => ({ date: s.date, quantity: s.quantity }))).toEqual([
          { date: "2033-02-20", quantity: 400 },
        ]);
        expect(part.eta).toBe("2033-03-08");

        // The rest ships: no ETA any more.
        yield* sql`
          UPDATE sales_order_lines SET despatched_qty = 1000, status = 'complete'
          WHERE id = ${line.id}
        `;
        const done = (yield* status.getOrderStatus({ token })).orders[0]!.lines[0]!;
        expect(done.progress).toBe("shipped");
        expect(done.eta).toBeNull();
      }),
    );
  },
);

describe("order-status progress and ETA", () => {
  const facts = (overrides: Partial<LineFacts> = {}): LineFacts => ({
    quantity: 1000,
    despatchedQty: 0,
    status: "open",
    dueOn: day("2033-03-04"),
    jobStatus: "open",
    lastOpPlannedOn: null,
    stockOnHand: 0,
    ...overrides,
  });
  const today = day("2033-03-01");

  it("adds working days over weekends", () => {
    expect(addWorkingDays("2033-03-03", 2)).toBe("2033-03-07"); // Thu -> Mon
    expect(addWorkingDays("2033-03-05", 2)).toBe("2033-03-08"); // Sat -> Tue
    expect(addWorkingDays("2033-03-01", 0)).toBe("2033-03-01");
  });

  it("names the progress", () => {
    expect(lineProgress(facts())).toBe("in_production");
    expect(lineProgress(facts({ jobStatus: "complete" }))).toBe("ready");
    expect(lineProgress(facts({ jobStatus: null, stockOnHand: 1000 }))).toBe("ready");
    expect(lineProgress(facts({ stockOnHand: 999 }))).toBe("in_production");
    expect(lineProgress(facts({ despatchedQty: 1 }))).toBe("part_shipped");
    expect(lineProgress(facts({ despatchedQty: 1000 }))).toBe("shipped");
    // Closed short: shipped.
    expect(lineProgress(facts({ despatchedQty: 900, status: "complete" }))).toBe("shipped");
  });

  it("dates the ETA from the plan, else the due date, never in the past", () => {
    expect(lineEta(facts(), today)).toBe("2033-03-04");
    expect(lineEta(facts({ lastOpPlannedOn: day("2033-03-02") }), today)).toBe("2033-03-04");
    expect(lineEta(facts({ dueOn: day("2033-02-20") }), today)).toBeNull();
    expect(lineEta(facts({ lastOpPlannedOn: day("2033-02-20") }), today)).toBeNull();
    expect(lineEta(facts({ despatchedQty: 1000 }), today)).toBeNull();
  });
});
