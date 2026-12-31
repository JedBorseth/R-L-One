import { expect, layer } from "@effect/vitest";
import { type IsoDate, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { asRoles, fixtures, testLayer, testUser } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** A customer with two machines and an approved spec routed over them. */
const setup = (options: { status?: string; boughtIn?: boolean } = {}) =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2], ...options });
    return { customerCode, m1, m2, ...spec };
  });

const rows = <A extends object>(query: Effect.Effect<ReadonlyArray<A>, unknown, unknown>) =>
  query as Effect.Effect<ReadonlyArray<A>>;

layer(testLayer(SalesOrderHandlers))("sales order RPCs", (it) => {
  it.effect("converts a quote into an order with part, customer price and works order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, m1, m2, specNo, specVersionId } = yield* setup();

      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
        customerPo: "PO-ZZ1",
        orderDate: day("2033-02-01"),
      });
      expect(order.customerCode).toBe(customerCode);
      expect(order.customerPo).toBe("PO-ZZ1");
      expect(line.lineNo).toBe(1);
      expect(line.price).toBe(1.5);
      expect(line.costPrice).toBe(1);
      expect(line.lineValue).toBe(1500);
      expect(line.partNo).toBe(specNo);
      expect(line.orderType).toBe("sales_and_works");
      expect(line.planOn).toBe("2033-03-04");
      // Every job is order x 100 + line, line 1 included.
      expect(line.worksOrderNo).toBeGreaterThanOrEqual(10_001);

      const ops = yield* rows(sql<{
        seq: number;
        machineCode: string;
        plannedOn: string | null;
        plannedQty: number;
      }>`
        SELECT seq, machine_code AS "machineCode", planned_on::text AS "plannedOn",
               planned_qty::float8 AS "plannedQty"
        FROM job_operations WHERE wo_no = ${line.worksOrderNo!} ORDER BY seq
      `);
      // The job is planned on its suggested days: the last step the working day before the
      // line is due (Friday 2033-03-04), each earlier one the working day before the next.
      expect(ops).toEqual([
        { seq: 20, machineCode: m1, plannedOn: "2033-03-02", plannedQty: 1000 },
        { seq: 30, machineCode: m2, plannedOn: "2033-03-03", plannedQty: 1000 },
      ]);

      const spec = yield* rows(sql<{ status: string }>`
        SELECT status FROM spec_versions WHERE id = ${specVersionId}
      `);
      expect(spec[0]!.status).toBe("live");
      const bands = yield* rows(sql<{
        fromQty: number;
        price: number;
        reason: string;
        createdBy: string;
      }>`
        SELECT b.from_qty AS "fromQty", b.price_each::float8 AS price, h.reason,
               h.created_by AS "createdBy"
        FROM customer_prices cp
        JOIN customer_price_bands b ON b.customer_price_id = cp.id
        JOIN customer_price_history h ON h.customer_price_id = cp.id
        WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${line.partId}
      `);
      expect(bands).toEqual([
        { fromQty: 0, price: 1.5, reason: "first order", createdBy: testUser.id },
      ]);
      const stamps = yield* rows(sql<{ orderBy: string; lineBy: string; jobBy: string }>`
        SELECT so.created_by AS "orderBy", l.created_by AS "lineBy", w.created_by AS "jobBy"
        FROM sales_orders so
        JOIN sales_order_lines l ON l.order_no = so.order_no
        JOIN works_orders w ON w.sales_order_line_id = l.id
        WHERE l.id = ${line.id}
      `);
      expect(stamps).toEqual([{ orderBy: testUser.id, lineBy: testUser.id, jobBy: testUser.id }]);

      // A second spec of the same customer onto the same order, at an unquoted quantity.
      const other = yield* fixtures.spec(customerCode, { machines: [m1] });
      const second = yield* client.createOrderFromSpec({
        specNo: other.specNo,
        orderNo: order.orderNo,
        quantity: 750,
        price: 1.8,
        priceReason: "ZZ agreed",
        dueOn: day("2033-03-10"),
      });
      expect(second.line.lineNo).toBe(2);
      expect(second.line.worksOrderNo).toBeGreaterThan(line.worksOrderNo!);
      // Cost from the nearest lower break (500 at 1300 per 1000).
      expect(second.line.costPrice).toBe(1.3);
      expect(second.order.lines).toHaveLength(2);
    }),
  );

  it.effect("refuses items and customers that cannot order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const dueOn = day("2033-03-04");

      const pending = yield* setup({ status: "pending" });
      const e1 = yield* client
        .createOrderFromSpec({ specNo: pending.specNo, quantity: 500, dueOn })
        .pipe(Effect.flip);
      expect(e1._tag).toBe("InvalidState");

      const onStop = yield* setup();
      yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${onStop.customerCode}`;
      const e2 = yield* client
        .createOrderFromSpec({ specNo: onStop.specNo, quantity: 500, dueOn })
        .pipe(Effect.flip);
      expect(e2).toMatchObject({ _tag: "InvalidState", entity: "Customer" });

      const e4 = yield* client
        .createOrderFromSpec({ specNo: "ZZNONE1", quantity: 500, dueOn })
        .pipe(Effect.flip);
      expect(e4._tag).toBe("NotFound");

      // Nothing was written for the refused orders.
      const orders = yield* rows(sql<{ n: number }>`
        SELECT count(*)::int AS n FROM sales_orders
        WHERE customer_code IN (${pending.customerCode}, ${onStop.customerCode})
      `);
      expect(orders[0]!.n).toBe(0);
    }),
  );

  it.effect("orders a bought-in item without a works order", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup({ boughtIn: true });
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: day("2033-03-04"),
      });
      expect(line.orderType).toBe("bought_in");
      expect(line.worksOrderNo).toBeNull();
      expect(line.price).toBe(2);
    }),
  );

  it.effect("adds a repeat line priced from the customer's price bands", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, m1, specNo } = yield* setup();
      const first = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      const partId = first.line.partId;
      const other = yield* fixtures.spec(customerCode, { machines: [m1] });
      const second = yield* client.createOrderFromSpec({
        specNo: other.specNo,
        quantity: 500,
        dueOn: day("2033-03-08"),
      });

      const repeat = yield* client.addOrderLine({
        orderNo: second.order.orderNo,
        partId,
        quantity: 2000,
        dueOn: day("2033-03-08"),
        createWorksOrder: true,
      });
      expect(repeat.line.price).toBe(1.5);
      expect(repeat.line.lineNo).toBe(2);
      expect(repeat.line.orderType).toBe("sales_and_works");
      expect(repeat.line.worksOrderNo).toBeGreaterThan(second.line.worksOrderNo!);

      // The same item again on another date is another line with a job of its own.
      const later = yield* client.addOrderLine({
        orderNo: second.order.orderNo,
        partId,
        quantity: 600,
        price: 2,
        priceReason: "ZZ agreed",
        dueOn: day("2033-03-15"),
        createWorksOrder: true,
      });
      expect(later.line).toMatchObject({ partId, quantity: 600, dueOn: "2033-03-15", lineNo: 3 });
      expect(later.line.worksOrderNo).toBeGreaterThan(repeat.line.worksOrderNo!);

      // A part with no price at any quantity needs a typed one; another customer's part is refused.
      const unpriced = yield* fixtures.spec(customerCode);
      yield* sql`
        UPDATE spec_qty_breaks SET price_each = 0 WHERE spec_version_id = ${unpriced.specVersionId}
      `;
      const unpricedPart = yield* fixtures.finishedPart(unpriced.specVersionId, customerCode);
      const noPrice = yield* client
        .addOrderLine({
          orderNo: second.order.orderNo,
          partId: unpricedPart,
          quantity: 10,
          dueOn: day("2033-03-08"),
        })
        .pipe(Effect.flip);
      expect(noPrice._tag).toBe("ValidationFailed");
      const stockLine = yield* client.addOrderLine({
        orderNo: second.order.orderNo,
        partId: unpricedPart,
        quantity: 10,
        price: 3,
        priceReason: "ZZ agreed",
        dueOn: day("2033-03-08"),
      });
      expect(stockLine.line.orderType).toBe("sales_only");
      expect(stockLine.line.worksOrderNo).toBeNull();
      expect(stockLine.line.planOn).toBeNull();

      const stranger = yield* setup();
      const strangerPart = yield* fixtures.finishedPart(
        stranger.specVersionId,
        stranger.customerCode,
      );
      const wrongCustomer = yield* client
        .addOrderLine({
          orderNo: second.order.orderNo,
          partId: strangerPart,
          quantity: 10,
          price: 1,
          dueOn: day("2033-03-08"),
        })
        .pipe(Effect.flip);
      expect(wrongCustomer._tag).toBe("ValidationFailed");

      const lines = yield* client.listOrderLines({ customerCode, outstandingOnly: true });
      expect(lines.map((l) => l.id).sort()).toEqual(
        [first.line.id, second.line.id, repeat.line.id, later.line.id, stockLine.line.id].sort(),
      );
      const bySpec = yield* client.listOrderLines({ specNo });
      expect(bySpec.map((l) => l.id).sort()).toEqual(
        [first.line.id, repeat.line.id, later.line.id].sort(),
      );
      const orders = yield* client.listSalesOrders({ customerCode });
      expect(orders).toHaveLength(2);
      const summary = orders.find((o) => o.orderNo === second.order.orderNo)!;
      expect(summary.lineCount).toBe(4);
      expect(summary.orderValue).toBe(1000 + 3000 + 1200 + 30);
      expect(summary.outstandingValue).toBe(1000 + 3000 + 1200 + 30);
      expect(summary.nextDueOn).toBe("2033-03-08");

      // A cancelled line still counts as a line but adds no value.
      yield* client.cancelOrderLine({ lineId: stockLine.line.id });
      const [after] = yield* client.listSalesOrders({ customerCode, limit: 1 });
      expect(after).toMatchObject({
        orderNo: second.order.orderNo,
        lineCount: 4,
        orderValue: 5200,
        outstandingValue: 5200,
        nextDueOn: "2033-03-08",
      });
      const order = yield* client.getSalesOrder({ orderNo: second.order.orderNo });
      expect(order.lines.map((l) => [l.lineNo, l.id, l.status])).toEqual([
        [1, second.line.id, "open"],
        [2, repeat.line.id, "open"],
        [3, later.line.id, "open"],
        [4, stockLine.line.id, "cancelled"],
      ]);
    }),
  );

  it.effect("updates lines and lets quantity and due date flow to an unstarted job", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });

      const updated = yield* client.updateOrderLine({
        lineId: line.id,
        quantity: 1200,
        dueOn: day("2033-03-11"),
        price: 1.45,
        priceReason: "ZZ agreed",
      });
      expect(updated.quantity).toBe(1200);
      expect(updated.price).toBe(1.45);
      expect(updated.costPrice).toBe(1);
      const job = yield* rows(sql<{ quantity: number; dueOn: string; planned: number }>`
        SELECT w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
               (SELECT min(planned_qty)::float8 FROM job_operations WHERE wo_no = w.wo_no) AS planned
        FROM works_orders w WHERE w.wo_no = ${line.worksOrderNo}
      `);
      expect(job[0]).toEqual({ quantity: 1200, dueOn: "2033-03-11", planned: 1200 });

      yield* sql`UPDATE sales_order_lines SET despatched_qty = 100 WHERE id = ${line.id}`;
      const below = yield* client
        .updateOrderLine({ lineId: line.id, quantity: 50 })
        .pipe(Effect.flip);
      expect(below._tag).toBe("ValidationFailed");

      // Cancelling is refused once something is despatched.
      const cancel = yield* client.cancelOrderLine({ lineId: line.id }).pipe(Effect.flip);
      expect(cancel._tag).toBe("InvalidState");

      yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE id = ${line.id}`;
      const closed = yield* client.updateOrderLine({ lineId: line.id, price: 1 }).pipe(Effect.flip);
      expect(closed._tag).toBe("InvalidState");
    }),
  );

  it.effect("cancels a line with its works order and closes the order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: day("2033-03-04"),
      });
      const cancelled = yield* client.cancelOrderLine({ lineId: line.id });
      expect(cancelled.status).toBe("cancelled");
      const job = yield* rows(sql<{ status: string }>`
        SELECT status FROM works_orders WHERE wo_no = ${line.worksOrderNo}
      `);
      expect(job[0]!.status).toBe("cancelled");
      const fetched = yield* client.getSalesOrder({ orderNo: order.orderNo });
      expect(fetched.status).toBe("cancelled");
      const again = yield* client.cancelOrderLine({ lineId: line.id }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("edits the header and the order's charges", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, specNo } = yield* setup();
      const { order } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: day("2033-03-04"),
      });
      const updated = yield* client.updateSalesOrder({
        orderNo: order.orderNo,
        customerPo: "PO-ZZ2",
        specialInstructions: "Call before delivery",
      });
      expect(updated.customerPo).toBe("PO-ZZ2");
      expect(updated.lines[0]!.customerPo).toBe("PO-ZZ2");

      const other = yield* fixtures.customer();
      const addressId = yield* rows(sql<{ id: number }>`
        INSERT INTO delivery_addresses (customer_code, number, name)
        VALUES (${other}, 1, 'Elsewhere') RETURNING id
      `);
      const wrongAddress = yield* client
        .updateSalesOrder({ orderNo: order.orderNo, deliveryAddressId: addressId[0]!.id })
        .pipe(Effect.flip);
      expect(wrongAddress._tag).toBe("ValidationFailed");

      // Who ordered: one of the customer's own contacts, printed on the acknowledgement.
      const contactOf = (code: string, surname: string) =>
        rows(sql<{ id: number }>`
          INSERT INTO contacts (customer_code, forename, surname)
          VALUES (${code}, 'Pat', ${surname}) RETURNING id
        `).pipe(Effect.map((r) => r[0]!.id));
      const buyer = yield* contactOf(customerCode, "ZZ Buyer");
      const stranger = yield* contactOf(other, "ZZ Stranger");
      const { orderNo } = order;
      yield* client.markOrderAcknowledgementSent({ orderNo });
      const ordered = yield* client.updateSalesOrder({ orderNo, contactId: buyer });
      expect(ordered).toMatchObject({
        contactId: buyer,
        contactName: "Pat ZZ Buyer",
        ackChangedSinceSent: true,
      });
      expect((yield* client.getOrderAcknowledgement({ orderNo })).orderedBy).toBe("Pat ZZ Buyer");
      const floor = yield* client.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]));
      expect(floor).toMatchObject({ contactId: null, contactName: "" });
      const notTheirs = yield* client
        .updateSalesOrder({ orderNo, contactId: stranger })
        .pipe(Effect.flip);
      expect(notTheirs._tag).toBe("ValidationFailed");

      const charges = yield* client.setOrderCharges({
        orderNo: order.orderNo,
        charges: [
          { description: "STEEL DIE", value: 250 },
          { description: "PALLETS", value: 12, recurring: true },
        ],
      });
      expect(charges.map((c) => [c.description, c.value, c.recurring])).toEqual([
        ["STEEL DIE", 250, false],
        ["PALLETS", 12, true],
      ]);
      yield* sql`
        UPDATE sales_order_charges SET invoiced = true
        WHERE order_no = ${order.orderNo} AND description = 'STEEL DIE'
      `;
      const replaced = yield* client.setOrderCharges({
        orderNo: order.orderNo,
        charges: [{ description: "CARRIAGE", value: 40 }],
      });
      expect(replaced.map((c) => c.description)).toEqual(["STEEL DIE", "CARRIAGE"]);
    }),
  );

  it.effect("values a lot price as a fixed sum, whatever the quantity", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        price: 250,
        priceReason: "ZZ agreed",
        priceUnitCode: "LOT",
        dueOn: day("2033-03-04"),
      });
      expect(line.lineValue).toBe(250);
      const [summary] = yield* client.listSalesOrders({ customerCode });
      expect(summary).toMatchObject({ orderNo: order.orderNo, orderValue: 250 });
    }),
  );

  it.effect("blanks prices without prices.view and costs without costs.view", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      yield* client.setOrderCharges({
        orderNo: order.orderNo,
        charges: [{ description: "Tooling", value: 120 }],
      });
      const { orderNo } = order;

      // Shop floor sees the order without money.
      const floor = yield* client.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]));
      expect(floor.lines[0]).toMatchObject({
        quantity: 1000,
        price: null,
        lineValue: null,
        costPrice: null,
      });
      expect(floor.charges[0]).toMatchObject({ description: "Tooling", value: null });
      const [summary] = yield* client.listSalesOrders({ customerCode }).pipe(asRoles(["readonly"]));
      expect(summary).toMatchObject({ orderNo, orderValue: null, outstandingValue: null });
      const [listed] = yield* client.listOrderLines({ customerCode }).pipe(asRoles(["readonly"]));
      expect(listed).toMatchObject({ id: line.id, price: null, costPrice: null });
      const ack = yield* client.getOrderAcknowledgement({ orderNo }).pipe(asRoles(["readonly"]));
      expect(ack.total).toBeNull();
      expect(ack.lines[0]).toMatchObject({ price: null, lineValue: null });
      expect(ack.charges[0]?.value).toBeNull();

      // Sales see selling prices but not costs; purchasing the reverse.
      const sales = yield* client.getSalesOrder({ orderNo }).pipe(asRoles(["sales"]));
      expect(sales.lines[0]).toMatchObject({ price: 1.5, lineValue: 1500, costPrice: null });
      expect(sales.charges[0]?.value).toBe(120);
      expect(
        (yield* client.getOrderAcknowledgement({ orderNo }).pipe(asRoles(["sales"]))).total,
      ).toBe(1620);
      const buyer = yield* client.getSalesOrder({ orderNo }).pipe(asRoles(["purchasing"]));
      expect(buyer.lines[0]).toMatchObject({ price: null, costPrice: 1 });
    }),
  );

  it.effect("says on a revised acknowledgement what changed since the one sent", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
        price: 1.5,
      });
      const { orderNo } = order;
      const ack = client.getOrderAcknowledgement({ orderNo });
      expect(yield* ack).toMatchObject({ revision: 0, changes: [] });
      yield* client.markOrderAcknowledgementSent({ orderNo });
      expect(yield* ack).toMatchObject({ revision: 0, changes: [] });

      yield* client.updateOrderLine({ lineId: line.id, price: 1.75 });
      const revised = yield* ack;
      expect(revised.revision).toBe(1);
      expect(revised.changes).toMatchObject([{ lineNo: 1, field: "price", from: 1.5, to: 1.75 }]);
      expect((yield* ack.pipe(asRoles(["readonly"]))).changes).toMatchObject([
        { field: "price", from: null, to: null },
      ]);

      // Sent again, it stays the revised one, still saying what it changed, until the next change.
      yield* client.markOrderAcknowledgementSent({ orderNo });
      expect(yield* ack).toMatchObject({ revision: 1, changes: [{ from: 1.5, to: 1.75 }] });
      yield* client.updateOrderLine({ lineId: line.id, price: 2 });
      expect(yield* ack).toMatchObject({ revision: 2, changes: [{ from: 1.75, to: 2 }] });
    }),
  );

  it.effect("keeps customer contact details, terms and credit from the shop floor", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, specNo } = yield* setup();
      yield* sql`
        UPDATE customers
        SET address_lines = ${["9 ZZ Account St"]}, city = 'Zedton', postcode = 'Z9Z 9Z9',
            phone = '604-555-0100', payment_terms = 'ZZ net 30', cash_account = true
        WHERE code = ${customerCode}
      `;
      const { order } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      const { orderNo } = order;
      yield* client.updateSalesOrder({
        orderNo,
        specialInstructions: "Tape the top. Questions to (604) 555-0142.",
      });

      const floorOrder = yield* client.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]));
      expect(floorOrder).toMatchObject({
        customerName: "Test Customer",
        customerCashAccount: false,
        specialInstructions: "Tape the top. Questions to [contact hidden].",
      });
      const ack = yield* client.getOrderAcknowledgement({ orderNo }).pipe(asRoles(["shopfloor"]));
      expect(ack).toMatchObject({
        customerName: "Test Customer",
        paymentTerms: "",
        specialInstructions: "Tape the top. Questions to [contact hidden].",
      });
      expect(ack.invoiceAddress).toMatchObject({
        name: "Test Customer",
        lines: [],
        city: "",
        postcode: "",
        phone: "",
      });

      // Read-only staff and sales still see them.
      for (const role of ["readonly", "sales"] as const) {
        const office = yield* client.getOrderAcknowledgement({ orderNo }).pipe(asRoles([role]));
        expect(office).toMatchObject({ paymentTerms: "ZZ net 30" });
        expect(office.invoiceAddress).toMatchObject({
          lines: ["9 ZZ Account St"],
          city: "Zedton",
          phone: "604-555-0100",
        });
        const officeOrder = yield* client.getSalesOrder({ orderNo }).pipe(asRoles([role]));
        expect(officeOrder.customerCashAccount).toBe(true);
        expect(officeOrder.specialInstructions).toContain("555-0142");
      }
    }),
  );

  it.effect("refuses order changes to view-only staff", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: day("2033-03-04"),
      });
      const error = yield* client
        .updateOrderLine({ lineId: line.id, quantity: 600 })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(error).toMatchObject({ _tag: "Forbidden", permission: "orders.edit" });
      const charges = yield* client
        .setOrderCharges({ orderNo: order.orderNo, charges: [] })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(charges).toMatchObject({ _tag: "Forbidden", permission: "orders.edit" });
    }),
  );

  it.effect("needs prices.edit to change a line's price per pallet, not its price", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      // Sales / CSR price the lines they enter; the pallet price comes from Setup.
      const refused = yield* client
        .updateOrderLine({ lineId: line.id, price: 0.5, palletPrice: 12 })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "prices.edit" });
      const described = yield* client
        .updateOrderLine({ lineId: line.id, description: "ZZ relabelled" })
        .pipe(asRoles(["sales"]));
      expect(described.price).toBe(1.5);
      const priced = yield* client
        .updateOrderLine({ lineId: line.id, price: 1.6 })
        .pipe(asRoles(["sales"]));
      expect(priced.price).toBe(1.6);
    }),
  );

  it.effect("refuses a charge that no despatch could bill, and a save from stale charges", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      const { orderNo } = order;
      const [die] = yield* client.setOrderCharges({
        orderNo,
        charges: [{ description: "ZZ DIE", value: 450 }],
        basedOn: [],
      });

      // A form opened before a despatch invoiced the die must not put it back to bill again.
      yield* sql`UPDATE sales_order_charges SET invoiced = true WHERE id = ${die!.id}`;
      const stale = yield* client
        .setOrderCharges({
          orderNo,
          charges: [{ description: "ZZ DIE", value: 450 }],
          basedOn: [die!.id],
        })
        .pipe(Effect.flip);
      expect(stale._tag).toBe("InvalidState");
      const kept = yield* client.getSalesOrder({ orderNo });
      expect(kept.charges.map((c) => [c.description, c.invoiced])).toEqual([["ZZ DIE", true]]);

      // Nor may one drop a charge someone else added meanwhile.
      const [, plates] = yield* client.setOrderCharges({
        orderNo,
        charges: [{ description: "ZZ PLATES", value: 120 }],
      });
      const lost = yield* client
        .setOrderCharges({ orderNo, charges: [], basedOn: [] })
        .pipe(Effect.flip);
      expect(lost._tag).toBe("InvalidState");

      // Once nothing is left to despatch, a new or changed charge would never be invoiced.
      yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE id = ${line.id}`;
      yield* sql`UPDATE sales_orders SET status = 'complete' WHERE order_no = ${orderNo}`;
      const added = yield* client
        .setOrderCharges({
          orderNo,
          charges: [
            { description: "ZZ PLATES", value: 120 },
            { description: "ZZ FREIGHT", value: 80 },
          ],
          basedOn: [plates!.id],
        })
        .pipe(Effect.flip);
      expect(added).toMatchObject({ _tag: "InvalidState" });
      expect((added as { message: string }).message).toContain("manual invoice");
      const changed = yield* client
        .setOrderCharges({ orderNo, charges: [{ description: "ZZ PLATES", value: 99 }] })
        .pipe(Effect.flip);
      expect(changed._tag).toBe("InvalidState");
      // Keeping a waiting charge as it is, or dropping it, is still allowed.
      const same = yield* client.setOrderCharges({
        orderNo,
        charges: [{ description: "ZZ PLATES", value: 120 }],
        basedOn: [plates!.id],
      });
      expect(same.map((c) => c.description)).toEqual(["ZZ DIE", "ZZ PLATES"]);
      const dropped = yield* client.setOrderCharges({ orderNo, charges: [] });
      expect(dropped.map((c) => c.description)).toEqual(["ZZ DIE"]);
    }),
  );

  it.effect("never proposes a $0 price on file, nor starts a price list at $0", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, specNo, specVersionId } = yield* setup();
      // Every break was left at $0 (a kit piece, or prices nobody filled in).
      yield* sql`
        UPDATE spec_qty_breaks SET price_each = 0 WHERE spec_version_id = ${specVersionId}
      `;
      const refused = yield* client
        .createOrderFromSpec({ specNo, quantity: 1000, dueOn: day("2033-03-04") })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");

      // Typed at $0 (a free sample), the order goes in but the customer's list is not started.
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        price: 0,
        priceReason: "ZZ agreed",
        dueOn: day("2033-03-04"),
      });
      expect(line.price).toBe(0);
      const lists = yield* rows(sql<{ id: number }>`
        SELECT cp.id FROM customer_prices cp
        WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${line.partId}
      `);
      expect(lists).toEqual([]);
    }),
  );
  it.effect("lists only lines placed by converted quotes (orders by date)", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const withOrder = yield* setup();
      const customerCode = withOrder.customerCode;
      const withoutOrder = yield* fixtures.spec(customerCode);
      const neverQuoted = yield* fixtures.spec(customerCode);
      const orderedOn = day("2033-04-02");
      const place = (specNo: string, orderNo?: number) =>
        client.createOrderFromSpec({
          specNo,
          quantity: 500,
          dueOn: day("2033-05-01"),
          orderDate: orderedOn,
          ...(orderNo === undefined ? {} : { orderNo }),
        });
      const converted = yield* place(withOrder.specNo);
      const firstOrder = yield* place(withoutOrder.specNo);
      yield* place(withoutOrder.specNo, firstOrder.order.orderNo);
      yield* place(neverQuoted.specNo);
      const quote = (specId: number, orderNo: number | null) =>
        sql`
          INSERT INTO quotes (quote_no, quote_type, customer_code, status, spec_id, sales_order_no)
          VALUES (900000 + nextval(pg_get_serial_sequence('quotes', 'id')), 'custom',
                  ${customerCode}, 'won', ${specId}, ${orderNo})
        `.pipe(Effect.orDie);
      yield* quote(withOrder.specId, converted.order.orderNo);
      yield* quote(withoutOrder.specId, null);

      const all = yield* client.listOrderLines({ customerCode, orderedFrom: orderedOn });
      expect(all).toHaveLength(4);
      const quoted = yield* client.listOrderLines({
        customerCode,
        orderedFrom: orderedOn,
        orderedTo: orderedOn,
        convertedQuotesOnly: true,
      });
      expect(quoted.map((l) => l.id).sort()).toEqual(
        [converted.line.id, firstOrder.line.id].sort(),
      );
    }),
  );
  it.effect("keeps the exact quantity, disposable pallets and V on flats flags on a line", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 500,
        dueOn: day("2033-03-04"),
        exactQty: true,
        disposablePallets: true,
      });
      expect(line).toMatchObject({ exactQty: true, disposablePallets: true, vOnFlats: false });
      const changed = yield* client.updateOrderLine({
        lineId: line.id,
        vOnFlats: true,
        exactQty: false,
      });
      expect(changed).toMatchObject({ exactQty: false, disposablePallets: true, vOnFlats: true });
    }),
  );

  it.effect("cancelling a line deals with board on order for its job", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const supplier = yield* fixtures.supplier();
      const board = yield* fixtures.boardPart();
      /** A line with a job, and a board PO line for that job with `received` already in. */
      const lineWithBoard = (received: number) =>
        Effect.gen(function* () {
          const { specNo } = yield* setup();
          const { line } = yield* client.createOrderFromSpec({
            specNo,
            quantity: 500,
            dueOn: day("2033-03-04"),
          });
          const [po] = yield* rows(sql<{ poNo: number }>`
            INSERT INTO purchase_orders (po_no, type, category, supplier_code)
            VALUES (next_number('purchase'), 'board', 'raw_material', ${supplier})
            RETURNING po_no AS "poNo"
          `);
          const [poLine] = yield* rows(sql<{ id: number }>`
            INSERT INTO purchase_order_lines (po_no, line_no, part_id, description, quantity,
                                              works_order_no, received_qty, status)
            VALUES (${po!.poNo}, 1, ${board.partId}, 'Board', 300, ${line.worksOrderNo!},
                    ${received}, ${received > 0 ? "part_received" : "open"})
            RETURNING id
          `);
          return { line, poNo: po!.poNo, poLineId: poLine!.id };
        });
      const poLine = (id: number) =>
        rows(sql<{ status: string; woNo: number | null }>`
          SELECT status, works_order_no AS "woNo" FROM purchase_order_lines WHERE id = ${id}
        `).pipe(Effect.map((r) => r[0]!));
      const poStatus = (poNo: number) =>
        rows(
          sql<{ status: string }>`SELECT status FROM purchase_orders WHERE po_no = ${poNo}`,
        ).pipe(Effect.map((r) => r[0]!.status));

      // Without a decision the line stays: the board on order is named.
      const first = yield* lineWithBoard(0);
      const refused = yield* client.cancelOrderLine({ lineId: first.line.id }).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "BoardOnOrder",
        worksOrderNo: first.line.worksOrderNo,
        lines: [{ poNo: first.poNo, lineNo: 1, quantity: 300, receivedQty: 0 }],
      });
      // Cancelling the board needs purchasing.edit.
      const forbidden = yield* client
        .cancelOrderLine({ lineId: first.line.id, boardPo: "cancel" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
      const order = yield* client.getSalesOrder({ orderNo: first.line.orderNo });
      expect(order.lines[0]!.status).toBe("open");

      // Cancel: the board line goes, and its PO with it.
      const cancelled = yield* client.cancelOrderLine({ lineId: first.line.id, boardPo: "cancel" });
      expect(cancelled.status).toBe("cancelled");
      expect((yield* poLine(first.poLineId)).status).toBe("cancelled");
      expect(yield* poStatus(first.poNo)).toBe("cancelled");

      // Keep: the board still comes, as free stock; board already received is freed.
      const second = yield* lineWithBoard(0);
      const [pallet] = yield* rows(sql<{ id: number }>`
        INSERT INTO pallets (part_id, quantity, works_order_no)
        VALUES (${board.partId}, 40, ${second.line.worksOrderNo!}) RETURNING id
      `);
      yield* client.cancelOrderLine({ lineId: second.line.id, boardPo: "keep" });
      expect(yield* poLine(second.poLineId)).toEqual({ status: "open", woNo: null });
      expect(yield* poStatus(second.poNo)).toBe("open");
      const [freed] = yield* rows(sql<{ woNo: number | null }>`
        SELECT works_order_no AS "woNo" FROM pallets WHERE id = ${pallet!.id}
      `);
      expect(freed!.woNo).toBeNull();

      // A line part received cannot be cancelled: it is unlinked and left to purchasing.
      const third = yield* lineWithBoard(100);
      yield* client.cancelOrderLine({ lineId: third.line.id, boardPo: "cancel" });
      expect(yield* poLine(third.poLineId)).toEqual({ status: "part_received", woNo: null });
    }),
  );
  it.effect("counts no money for a line made without invoicing", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, specNo } = yield* setup();
      const line = { specNo, quantity: 500, dueOn: day("2033-03-04") };
      const { order } = yield* client.createOrderFromSpec(line);
      yield* client.createOrderFromSpec({
        ...line,
        orderNo: order.orderNo,
        orderType: "works_only",
      });
      // Two lines of 500 at 2.00: one is invoiced when it ships, the other never is.
      const ack = yield* client.getOrderAcknowledgement({ orderNo: order.orderNo });
      expect(ack.lines).toHaveLength(2);
      expect(ack.total).toBe(1000);
      const [listed] = yield* client.listSalesOrders({ customerCode });
      expect(listed!.outstandingValue).toBe(1000);
    }),
  );

  it.effect("prints and marks acknowledgements for a range of orders", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const place = () =>
        client.createOrderFromSpec({ specNo, quantity: 500, dueOn: day("2033-03-04") });
      const first = yield* place();
      const second = yield* place();
      const third = yield* place();
      yield* client.cancelOrderLine({ lineId: second.line.id });
      const range = { fromOrderNo: first.order.orderNo, toOrderNo: third.order.orderNo };

      // Cancelled orders are left out; lowest number first.
      const batch = yield* client.listOrderAcknowledgements(range);
      const ours = batch.filter((a) =>
        [first.order.orderNo, third.order.orderNo].includes(a.orderNo),
      );
      expect(ours.map((a) => a.orderNo)).toEqual([first.order.orderNo, third.order.orderNo]);
      expect(batch.map((a) => a.orderNo)).not.toContain(second.order.orderNo);
      expect(ours[0]!.lines).toHaveLength(1);

      // Mark them sent in one go: none awaits any more.
      const marked = yield* client.markOrderAcknowledgementsSent({
        orderNos: [third.order.orderNo, first.order.orderNo],
      });
      expect(marked.map((a) => [a.orderNo, a.ackSentAt !== null])).toEqual([
        [first.order.orderNo, true],
        [third.order.orderNo, true],
      ]);
      const awaiting = yield* client.listOrderAcknowledgements({ ...range, awaitingOnly: true });
      expect(awaiting.map((a) => a.orderNo)).not.toContain(first.order.orderNo);
      expect(awaiting.map((a) => a.orderNo)).not.toContain(third.order.orderNo);

      // One that doesn't exist refuses, and nothing in the batch is marked.
      const fourth = yield* place();
      const refused = yield* client
        .markOrderAcknowledgementsSent({ orderNos: [fourth.order.orderNo, 2_000_000_000] })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("NotFound");
      const [stillUnsent] = yield* client.listOrderAcknowledgements({
        fromOrderNo: fourth.order.orderNo,
        toOrderNo: fourth.order.orderNo,
      });
      expect(stillUnsent!.ackSentAt).toBeNull();

      const noRange = yield* client.listOrderAcknowledgements({}).pipe(Effect.flip);
      expect(noRange._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("lists the spec documents to send with the acknowledgement", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specId, specNo } = yield* setup();
      yield* sql`
        INSERT INTO spec_documents (spec_id, reference, url, notes, remind_on_acknowledgement)
        VALUES (${specId}, 'ZZ artwork proof', 'https://example.com/zz.pdf', 'Sign and return',
                true),
               (${specId}, 'ZZ quote sheet', '', '', false)
      `;
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      yield* client.addOrderLine({
        orderNo: order.orderNo,
        partId: line.partId,
        quantity: 500,
        dueOn: day("2033-03-11"),
      });
      const ack = yield* client.getOrderAcknowledgement({ orderNo: order.orderNo });
      // Once, with both lines it is for; the one not marked for it is left off.
      expect(ack.documents).toEqual([
        {
          lineNos: [1, 2],
          reference: "ZZ artwork proof",
          url: "https://example.com/zz.pdf",
          notes: "Sign and return",
        },
      ]);
    }),
  );
});
