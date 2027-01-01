import { describe, expect, it, layer } from "@effect/vitest";
import {
  businessDate,
  CallOffRpcs,
  type IsoDate,
  OrderStatusRpcs,
  OutworkRpcs,
  SalesOrderRpcs,
  StatusLinkRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { addDays, type CalendarView, isoWeekday } from "../src/production/Calendar.ts";
import { CallOffHandlers } from "../src/sales/call-off-handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { OrderStatusHandlers, StatusLinkHandlers } from "../src/status-links/handlers.ts";
import { describeLine, type LineFacts, plannedReadyOn } from "../src/status-links/progress.ts";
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

layer(
  testLayer(
    Layer.mergeAll(
      StatusLinkHandlers,
      OrderStatusHandlers,
      SalesOrderHandlers,
      CallOffHandlers,
      OutworkHandlers,
    ),
  ),
)("order-status links", (it) => {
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
      // Its job is planned as it is made, and nobody has started it.
      expect(line!.progress).toBe("scheduled");
      // Planned in good time: the line's due date.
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
      yield* orderFor(a.customerCode);
      const b = yield* orderFor();

      const forA = yield* links.createStatusLink({ orderNo: a.orderNo });
      const forB = yield* links.createStatusLink({ orderNo: b.orderNo });

      const viewA = yield* status.getOrderStatus({ token: forA.token });
      expect(viewA.orders.map((o) => o.orderNo)).toEqual([a.orderNo]);
      const viewB = yield* status.getOrderStatus({ token: forB.token });
      expect(viewB.orders.map((o) => o.orderNo)).toEqual([b.orderNo]);

      // A token one character off, a short one, and the hint alone open nothing.
      const flipped = `${forA.token.slice(0, -1)}${forA.token.endsWith("A") ? "B" : "A"}`;
      for (const token of [flipped, forA.token.slice(0, 20), forA.link.tokenHint, "", "../1"]) {
        const error = yield* status.getOrderStatus({ token }).pipe(Effect.flip);
        expect(error._tag).toBe("StatusLinkInvalid");
      }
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
      yield* orderFor();
      yield* sql`UPDATE sales_orders SET status = 'complete' WHERE order_no = ${closed.orderNo}`;

      const { link, token } = yield* links.createStatusLink({ customerCode: a.customerCode });
      expect(link.orderNo).toBeNull();
      const view = yield* status.getOrderStatus({ token });
      expect(view.scope).toBe("customer");
      expect(view.orders.map((o) => o.orderNo)).toEqual([a2.orderNo, a.orderNo]);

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
      yield* status.countOrderStatusView({ token });

      const revoked = yield* links.revokeStatusLink({ id: link.id });
      expect(revoked.state).toBe("revoked");
      expect(revoked.revokedBy).toBe(testUser.name);
      expect(revoked.revokedAt).not.toBeNull();
      expect(revoked.viewCount).toBe(1);
      expect(revoked.lastViewedAt).not.toBeNull();

      const error = yield* status.getOrderStatus({ token }).pipe(Effect.flip);
      expect(error._tag).toBe("StatusLinkInvalid");
      yield* status.countOrderStatusView({ token });
      // Revoking again changes nothing; the refused view is not counted.
      const again = yield* links.revokeStatusLink({ id: link.id });
      expect(again.revokedAt).toEqual(revoked.revokedAt);
      expect(again.viewCount).toBe(1);

      const missing = yield* links.revokeStatusLink({ id: 2_000_000_000 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("counts a view only when the browser says it shows the page", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const { orderNo } = yield* orderFor();
      const { link, token } = yield* links.createStatusLink({ orderNo });
      const other = yield* links.createStatusLink({ orderNo });
      const seen = Effect.map(links.listStatusLinks({ orderNo }), (all) => {
        const found = all.find((l) => l.id === link.id)!;
        return [found.viewCount, found.lastViewedAt !== null];
      });

      // Reading it for the page's HTML is not a view: email scanners fetch that too.
      yield* status.getOrderStatus({ token });
      expect(yield* seen).toEqual([0, false]);
      yield* status.countOrderStatusView({ token });
      yield* status.countOrderStatusView({ token });
      expect(yield* seen).toEqual([2, true]);

      // A token that opens nothing answers the same and counts nothing.
      for (const wrong of ["", "../1", "x".repeat(43)]) {
        yield* status.countOrderStatusView({ token: wrong });
      }
      yield* sql`
          UPDATE status_links SET expires_on = ${addDays(businessDate(), -1)}::date
          WHERE id = ${link.id}
        `;
      yield* status.countOrderStatusView({ token });
      expect(yield* seen).toEqual([2, true]);
      const all = yield* links.listStatusLinks({ orderNo });
      expect(all.find((l) => l.id === other.link.id)!.viewCount).toBe(0);
    }),
  );

  it.effect("replacing a link revokes it and makes a new one in one step", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const customerCode = yield* fixtures.customer();
      const lastDay = addDays(businessDate(), 30);
      const { link, token } = yield* links.createStatusLink({
        customerCode,
        expiresOn: lastDay,
        allowRequests: true,
      });

      const replaced = yield* links.replaceStatusLink({ id: link.id });
      expect(replaced.token).not.toBe(token);
      expect(replaced.link.id).not.toBe(link.id);
      expect(replaced.link.state).toBe("active");
      expect(replaced.link.customerCode).toBe(customerCode);
      expect(replaced.link.orderNo).toBeNull();
      expect(replaced.link.expiresOn).toBe(lastDay);
      expect(replaced.link.allowRequests).toBe(true);
      expect(replaced.link.createdBy).toBe(testUser.name);

      // The old link no longer opens the page; the new one does.
      const error = yield* status.getOrderStatus({ token }).pipe(Effect.flip);
      expect(error._tag).toBe("StatusLinkInvalid");
      const view = yield* status.getOrderStatus({ token: replaced.token });
      expect(view.scope).toBe("customer");
      const listed = yield* links.listStatusLinks({ customerCode });
      expect(listed.map((l) => [l.id, l.state])).toEqual([
        [replaced.link.id, "active"],
        [link.id, "revoked"],
      ]);
      expect(listed[1]!.revokedBy).toBe(testUser.name);

      // A link that is no longer active can't be replaced, and nothing new is made.
      const again = yield* links.replaceStatusLink({ id: link.id }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
      expect(yield* links.listStatusLinks({ customerCode })).toHaveLength(2);
      const missing = yield* links.replaceStatusLink({ id: 2_000_000_000 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");

      // An order's link is not replaced once the order is cancelled; the old one stays.
      const { orderNo } = yield* orderFor(customerCode);
      const orderLink = yield* links.createStatusLink({ orderNo });
      yield* sql`UPDATE sales_orders SET status = 'cancelled' WHERE order_no = ${orderNo}`;
      const cancelled = yield* links.replaceStatusLink({ id: orderLink.link.id }).pipe(Effect.flip);
      expect(cancelled._tag).toBe("InvalidState");
      const kept = yield* links.listStatusLinks({ orderNo });
      expect(kept.map((l) => l.state)).toEqual(["active"]);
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

      // Plan the job's last operation on Friday 2033-03-04: ready after the planning buffer's
      // working day, which is neither the weekend nor the catch-up Monday.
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
          VALUES (next_number('bol'), ${customerCode}, '2033-02-20')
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
      expect(part.shipments.map((s) => ({ ...s }))).toEqual([
        {
          despatchNo: note!.despatchNo,
          date: "2033-02-20",
          quantity: 400,
          deliveredOn: null,
          receivedBy: null,
          hasProof: false,
          carrier: "",
          proNumber: "",
        },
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

  it.effect("shows who signed for a BOL and opens the proof, on that order's link only", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const { orderNo, customerCode, line } = yield* orderFor();
      const { token } = yield* links.createStatusLink({ orderNo });
      const [note] = yield* rows(sql<{ despatchNo: number }>`
        INSERT INTO despatch_notes (despatch_no, customer_code, despatch_date)
        VALUES (next_number('bol'), ${customerCode}, '2033-02-20')
        RETURNING despatch_no AS "despatchNo"
      `);
      const despatchNo = note!.despatchNo;
      yield* sql`
        INSERT INTO despatch_lines (despatch_no, sales_order_line_id, part_id, quantity)
        VALUES (${despatchNo}, ${line.id}, ${line.partId}, 400)
      `;
      yield* sql`
        INSERT INTO stop_deliveries (despatch_no, outcome, receiver_name, note, captured_at,
                                     idempotency_key)
        VALUES (${despatchNo}, 'short', 'ZZ Receiver', 'ZZ private remark',
                '2033-02-21T18:00:00Z', ${`zz-proof-${despatchNo}`})
      `;
      const shipment = Effect.map(
        status.getOrderStatus({ token }),
        (view) => view.orders[0]!.lines[0]!.shipments[0]!,
      );
      expect(yield* shipment).toMatchObject({
        deliveredOn: "2033-02-21",
        receivedBy: "ZZ Receiver",
        hasProof: false,
      });
      expect(JSON.stringify(yield* status.getOrderStatus({ token }))).not.toContain("remark");
      // No customer's copy: nothing to open.
      const none = yield* status.getOrderStatusProof({ token, despatchNo }).pipe(Effect.flip);
      expect(none._tag).toBe("StatusLinkInvalid");

      const picture = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
      yield* sql`
        INSERT INTO delivery_customer_copies (despatch_no, size_bytes, content)
        VALUES (${despatchNo}, 4, ${picture})
      `;
      expect((yield* shipment).hasProof).toBe(true);
      const proof = yield* status.getOrderStatusProof({ token, despatchNo });
      expect([...proof.data]).toEqual([...picture]);

      // Another order's link, of the same customer, doesn't open it; nor does a refused delivery.
      const other = yield* orderFor(customerCode);
      const forOther = yield* links.createStatusLink({ orderNo: other.orderNo });
      const refused = yield* status
        .getOrderStatusProof({ token: forOther.token, despatchNo })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("StatusLinkInvalid");
      yield* sql`UPDATE stop_deliveries SET outcome = 'refused' WHERE despatch_no = ${despatchNo}`;
      expect(yield* shipment).toMatchObject({ deliveredOn: null, receivedBy: null });
      expect(
        (yield* status.getOrderStatusProof({ token, despatchNo }).pipe(Effect.flip))._tag,
      ).toBe("StatusLinkInvalid");
    }),
  );

  it.effect("says goods we buy in are on order, with the customer's part number", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const { orderNo, line } = yield* orderFor();
      const { token } = yield* links.createStatusLink({ orderNo });
      yield* sql`
        UPDATE spec_versions SET bought_in = true, customer_ref = 'ZZ-PART-9'
        WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${line.partId})
      `;
      expect((yield* status.getOrderStatus({ token })).orders[0]!.lines[0]).toMatchObject({
        progress: "on_order",
        customerPartNo: "ZZ-PART-9",
      });
    }),
  );

  it.effect("waits for a supplier's work that is due back after the due date", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const supplierCode = yield* fixtures.supplier();
      const etaOf = (orderNo: number) =>
        Effect.gen(function* () {
          const { token } = yield* links.createStatusLink({ orderNo });
          return (yield* status.getOrderStatus({ token })).orders[0]!.lines[0]!.eta;
        });

      // The job's last step goes out and is due back after the order's 2033-03-04.
      const step = yield* orderFor();
      const [last] = yield* rows(sql<{ id: number }>`
          SELECT id FROM job_operations WHERE wo_no = ${step.line.worksOrderNo!}
          ORDER BY seq DESC LIMIT 1
        `);
      yield* outwork.raiseOutworkOrder({
        operationId: last!.id,
        outsideProcessCode: "PRINT",
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-17"),
      });
      expect(yield* etaOf(step.orderNo)).toBe("2033-03-17");

      // The whole item is bought; due back early, it still ships on the due date.
      const bought = yield* orderFor();
      const po = yield* outwork.raiseLineOrder({
        salesOrderLineId: bought.line.id,
        supplierCode,
        quantity: 1000,
        price: 1,
        dueOn: day("2033-02-10"),
      });
      expect(yield* etaOf(bought.orderNo)).toBe("2033-03-04");
      yield* sql`UPDATE purchase_order_lines SET due_on = '2033-03-22' WHERE po_no = ${po.poNo}`;
      expect(yield* etaOf(bought.orderNo)).toBe("2033-03-22");
    }),
  );

  it.effect("a finished job waiting to ship keeps its due date", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const { orderNo, line } = yield* orderFor();
      const { token } = yield* links.createStatusLink({ orderNo });
      yield* sql`
          UPDATE job_operations SET planned_on = ${addDays(businessDate(), -20)}::date
          WHERE wo_no = ${line.worksOrderNo!}
        `;
      yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${line.worksOrderNo!}`;
      const [shown] = (yield* status.getOrderStatus({ token })).orders[0]!.lines;
      expect([shown!.progress, shown!.eta]).toEqual(["ready", "2033-03-04"]);
    }),
  );

  it.effect("says in production only once work has started", () =>
    Effect.gen(function* () {
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const sql = yield* SqlClient.SqlClient;
      const { orderNo, line } = yield* orderFor();
      const { token } = yield* links.createStatusLink({ orderNo });
      const progress = Effect.map(
        status.getOrderStatus({ token }),
        (view) => view.orders[0]!.lines[0]!.progress,
      );
      // Its item is cut from a stock sheet there are none of.
      const board = yield* fixtures.boardPart();
      yield* sql`
        UPDATE spec_versions v SET stock_board_part_id = ${board.partId}
        FROM works_orders w JOIN parts p ON p.id = w.part_id
        WHERE v.id = p.spec_version_id AND w.wo_no = ${line.worksOrderNo!}`;
      expect(yield* progress).toBe("waiting_materials");
      yield* sql`
        INSERT INTO pallets (part_id, quantity) VALUES (${board.partId}, 5000)`;
      expect(yield* progress).toBe("scheduled");
      yield* sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${line.worksOrderNo!}`;
      expect(yield* progress).toBe("in_production");
    }),
  );

  it.effect("says what is sold from stock is ready once its share of the stock is there", () =>
    Effect.gen(function* () {
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const sql = yield* SqlClient.SqlClient;
      const { customerCode, orderNo, line } = yield* orderFor();
      const { token } = yield* links.createStatusLink({ orderNo });
      const shown = status
        .getOrderStatus({ token })
        .pipe(Effect.map((page) => page.orders[0]!.lines[0]!));
      yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${line.worksOrderNo!}`;
      yield* sql`UPDATE sales_order_lines SET quantity = 100 WHERE id = ${line.id}`;

      // Its job was cancelled to ship it from stock, or it never had one: the same line.
      yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${line.worksOrderNo!}`;
      expect((yield* shown).progress).toBe("received");
      yield* sql`INSERT INTO pallets (part_id, quantity) VALUES (${line.partId}, 50)`;
      expect((yield* shown).progress).toBe("received");

      // Two instalments of 50, with another customer order's 50 due between them. The 50 in
      // stock go to the first: it is ready, and neither the second nor the line is.
      yield* sql`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity, reference)
        VALUES (${line.id}, 1, '2033-02-01', 50, 'ZZ-1'), (${line.id}, 2, '2033-05-03', 50, 'ZZ-2')
      `;
      const [other] = yield* rows(sql<{ orderNo: number }>`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        VALUES (next_number('sales_order'), ${customerCode}, 'PO-ZZ-OTHER')
        RETURNING order_no AS "orderNo"
      `);
      yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${other!.orderNo}, 1, ${line.partId}, 'sales_only', 50, 2, 'EAC', 1, '2033-03-01')
      `;
      const split = yield* shown;
      expect(split.callOffs.map((c) => c.progress)).toEqual(["ready", "received"]);
      expect([split.progress, split.eta]).toEqual(["received", "2033-02-01"]);

      // Enough for all three.
      yield* sql`INSERT INTO pallets (part_id, quantity) VALUES (${line.partId}, 100)`;
      const all = yield* shown;
      expect(all.callOffs.map((c) => c.progress)).toEqual(["ready", "ready"]);
      expect(all.progress).toBe("ready");
    }).pipe(Effect.orDie),
  );

  it.effect("shows each call-off with its own progress and date", () =>
    Effect.gen(function* () {
      const links = yield* RpcTest.makeClient(StatusLinkRpcs);
      const status = yield* RpcTest.makeClient(OrderStatusRpcs);
      const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
      const sql = yield* SqlClient.SqlClient;
      const { orderNo, line } = yield* orderFor();
      const { token } = yield* links.createStatusLink({ orderNo });
      // Not planned yet: no plan holds the goods back past a call-off's date.
      yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${line.worksOrderNo!}`;
      yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: day("2033-02-01"), quantity: 400, reference: "ZZREL-1" },
          { dueOn: day("2033-05-03"), quantity: 400, reference: "ZZREL-2" },
        ],
      });
      const [shown] = (yield* status.getOrderStatus({ token })).orders[0]!.lines;
      // The next call-off's date, not the line's 2033-03-04.
      expect(shown!.eta).toBe("2033-02-01");
      expect(shown!.callOffs.map((c) => ({ ...c }))).toEqual([
        {
          seq: 1,
          dueOn: "2033-02-01",
          quantity: 400,
          reference: "ZZREL-1",
          despatchedQty: 0,
          progress: "received",
          eta: "2033-02-01",
        },
        {
          seq: 2,
          dueOn: "2033-05-03",
          quantity: 400,
          reference: "ZZREL-2",
          despatchedQty: 0,
          progress: "received",
          eta: "2033-05-03",
        },
      ]);
    }),
  );
});

describe("order-status progress and ETA", () => {
  const facts = (overrides: Partial<LineFacts> = {}): LineFacts => ({
    quantity: 1000,
    despatchedQty: 0,
    status: "open",
    dueOn: day("2033-03-04"),
    jobStatus: "in_progress",
    started: true,
    waitingForMaterials: false,
    planned: true,
    moreComing: true,
    boughtIn: false,
    readyOn: null,
    stockOnHand: 0,
    callOffs: [],
    ...overrides,
  });
  const today = day("2033-03-01");
  const progress = (overrides: Partial<LineFacts> = {}) =>
    describeLine(facts(overrides), today).progress;
  const eta = (overrides: Partial<LineFacts> = {}) => describeLine(facts(overrides), today).eta;

  // The plant's week: Tuesday to Friday 9.5 h, Monday an 8 h catch-up day, weekends closed;
  // and Wednesday 2033-03-09 closed.
  const view: CalendarView = {
    day: (_machine, iso) => {
      const weekday = isoWeekday(iso);
      if (weekday > 5 || iso === "2033-03-09") return { hours: 0, catchUp: false };
      return weekday === 1 ? { hours: 8, catchUp: true } : { hours: 9.5, catchUp: false };
    },
  };
  const readyOn = (plannedOn: string, machineHours: number, buffer: number) =>
    plannedReadyOn(view, { machineCode: "ZZ", plannedOn: day(plannedOn), machineHours }, buffer);

  it("counts the plan's run and the buffer in the plant's normal working days", () => {
    expect(readyOn("2033-03-03", 5, 1)).toBe("2033-03-04"); // Thu -> Fri
    expect(readyOn("2033-03-04", 5, 1)).toBe("2033-03-08"); // Fri -> Tue, not the catch-up Monday
    expect(readyOn("2033-03-08", 5, 1)).toBe("2033-03-10"); // Tue -> Thu, over a closed day
    expect(readyOn("2033-03-03", 25, 0)).toBe("2033-03-08"); // three days' work: Thu, Fri, Tue
    expect(readyOn("2033-03-07", 5, 0)).toBe("2033-03-07"); // planned on a Monday by hand
  });

  it("names the progress", () => {
    expect(progress()).toBe("in_production");
    expect(progress({ jobStatus: "complete" })).toBe("ready");
    expect(progress({ jobStatus: null, stockOnHand: 1000 })).toBe("ready");
    expect(progress({ stockOnHand: 999 })).toBe("in_production");
    // Nothing made yet: said as it is, never "in production".
    const waiting = { jobStatus: "open", started: false };
    expect(progress({ ...waiting, waitingForMaterials: true })).toBe("waiting_materials");
    expect(progress(waiting)).toBe("scheduled");
    expect(progress({ ...waiting, planned: false })).toBe("received");
    expect(progress({ ...waiting, stockOnHand: 1000 })).toBe("ready");
    // Goods we buy in are never "in production": on order until enough of them are here.
    expect(progress({ boughtIn: true, jobStatus: null, stockOnHand: 999 })).toBe("on_order");
    expect(progress({ boughtIn: true, jobStatus: null, stockOnHand: 1000 })).toBe("ready");
    expect(progress({ despatchedQty: 1 })).toBe("part_shipped");
    expect(progress({ despatchedQty: 1000 })).toBe("shipped");
    // Closed short: shipped.
    expect(progress({ despatchedQty: 900, status: "complete" })).toBe("shipped");
  });

  it("dates the ETA on the due date, or later when the plan is, never in the past", () => {
    expect(eta()).toBe("2033-03-04");
    expect(eta({ readyOn: day("2033-03-02") })).toBe("2033-03-04");
    expect(eta({ readyOn: day("2033-03-08") })).toBe("2033-03-08");
    expect(eta({ dueOn: day("2033-02-20") })).toBeNull();
    expect(eta({ dueOn: day("2033-02-20"), readyOn: day("2033-02-22") })).toBeNull();
    expect(eta({ despatchedQty: 1000 })).toBeNull();
    // Finished early but planned late: the plan no longer matters.
    expect(eta({ readyOn: day("2033-03-20"), stockOnHand: 1000 })).toBe("2033-03-04");
  });

  it("promises no day for a rest that nothing is behind", () => {
    const short = { despatchedQty: 980, jobStatus: "complete", moreComing: false };
    expect([progress(short), eta(short)]).toEqual(["part_shipped", null]);
    // In stock, or another job or PO still to bring it: the day stands.
    expect(eta({ ...short, stockOnHand: 20 })).toBe("2033-03-04");
    expect(eta({ ...short, moreComing: true })).toBe("2033-03-04");
  });

  it("takes a line with call-offs by its next unshipped one", () => {
    const callOff = (seq: number, dueOn: string, despatchedQty = 0) => ({
      seq,
      dueOn: day(dueOn),
      quantity: 1000,
      reference: `ZZREL-${seq}`,
      despatchedQty,
    });
    const line = facts({
      quantity: 4000,
      despatchedQty: 1000,
      dueOn: day("2033-01-10"),
      readyOn: day("2033-04-12"),
      stockOnHand: 1000,
      callOffs: [
        callOff(1, "2033-02-01", 1000),
        callOff(2, "2033-03-10"),
        callOff(3, "2033-04-10"),
      ],
    });
    const described = describeLine(line, today);
    expect([described.progress, described.eta]).toEqual(["part_shipped", "2033-03-10"]);
    expect(described.callOffs.map((c) => [c.seq, c.progress, c.eta])).toEqual([
      [1, "shipped", null],
      [2, "ready", "2033-03-10"],
      // The 1,000 in stock go to the one before: this one waits for the plan.
      [3, "in_production", "2033-04-12"],
    ]);
    // Every call-off shipped: the rest follows the last one's date, not the line's.
    const rest = describeLine(
      {
        ...line,
        despatchedQty: 3000,
        jobStatus: "complete",
        callOffs: [1, 2, 3].map((n) => callOff(n, `2033-0${n + 1}-10`, 1000)),
      },
      today,
    );
    expect(rest.eta).toBe("2033-04-10");
    // Closed early: the call-offs that will never ship are not shown.
    const closed = describeLine({ ...line, status: "complete" }, today);
    expect([closed.progress, closed.eta, closed.callOffs.length]).toEqual(["shipped", null, 1]);
  });
});
