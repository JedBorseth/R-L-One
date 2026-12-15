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
      expect(line.partNo).toBe(`${specNo}.001`);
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
      // The job starts unplanned, in the planning board's drawer.
      expect(ops).toEqual([
        { seq: 20, machineCode: m1, plannedOn: null, plannedQty: 1000 },
        { seq: 30, machineCode: m2, plannedOn: null, plannedQty: 1000 },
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
      const noPrice = yield* client
        .createOrderFromSpec({
          specNo: other.specNo,
          orderNo: order.orderNo,
          quantity: 750,
          dueOn: day("2033-03-10"),
        })
        .pipe(Effect.flip);
      expect(noPrice._tag).toBe("ValidationFailed");
      const second = yield* client.createOrderFromSpec({
        specNo: other.specNo,
        orderNo: order.orderNo,
        quantity: 750,
        price: 1.8,
        dueOn: day("2033-03-10"),
      });
      expect(second.line.lineNo).toBe(2);
      expect(second.line.worksOrderNo).toBeGreaterThan(line.worksOrderNo!);
      // Cost from the nearest lower break (500 at 1300 per 1000).
      expect(second.line.costPrice).toBe(1.3);
      expect(second.order.lines).toHaveLength(2);
    }),
  );

  it.effect("refuses specs and customers that cannot order", () =>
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

      const prospect = yield* setup();
      yield* sql`UPDATE customers SET account_type = 'prospect' WHERE code = ${prospect.customerCode}`;
      const e3 = yield* client
        .createOrderFromSpec({ specNo: prospect.specNo, quantity: 500, dueOn })
        .pipe(Effect.flip);
      expect(e3).toMatchObject({ _tag: "InvalidState", entity: "Customer" });

      const e4 = yield* client
        .createOrderFromSpec({ specNo: 1, quantity: 500, dueOn })
        .pipe(Effect.flip);
      expect(e4._tag).toBe("NotFound");

      // Nothing was written for the refused orders.
      const orders = yield* rows(sql<{ n: number }>`
        SELECT count(*)::int AS n FROM sales_orders
        WHERE customer_code IN (${pending.customerCode}, ${onStop.customerCode},
                                ${prospect.customerCode})
      `);
      expect(orders[0]!.n).toBe(0);
    }),
  );

  it.effect("orders a bought-in spec without a works order", () =>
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
        dueOn: day("2033-03-15"),
        createWorksOrder: true,
      });
      expect(later.line).toMatchObject({ partId, quantity: 600, dueOn: "2033-03-15", lineNo: 3 });
      expect(later.line.worksOrderNo).toBeGreaterThan(repeat.line.worksOrderNo!);

      // A part without customer prices needs a typed price; another customer's part is refused.
      const unpriced = yield* fixtures.spec(customerCode);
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
      expect(order.lines[1]!.createdAt).toBeInstanceOf(Date);
    }),
  );

  it.effect("updates lines and lets quantity and due date flow to an unstarted job", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup();
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });

      const updated = yield* client.updateOrderLine({
        lineId: line.id,
        quantity: 1200,
        dueOn: day("2033-03-11"),
        price: 1.45,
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

      // Once a booking exists the job keeps its quantity.
      const operator = yield* fixtures.referenceCode("operator", "ZZOP1");
      yield* sql`
        INSERT INTO production_bookings (job_operation_id, good_qty, operator_code)
        SELECT id, 10, ${operator} FROM job_operations
        WHERE wo_no = ${line.worksOrderNo} AND seq = 20
      `;
      yield* client.updateOrderLine({ lineId: line.id, quantity: 1300 });
      const after = yield* rows(sql<{ quantity: number }>`
        SELECT quantity::float8 AS quantity FROM works_orders WHERE wo_no = ${line.worksOrderNo}
      `);
      expect(after[0]!.quantity).toBe(1200);

      yield* sql`UPDATE sales_order_lines SET despatched_qty = 100 WHERE id = ${line.id}`;
      const below = yield* client
        .updateOrderLine({ lineId: line.id, quantity: 50 })
        .pipe(Effect.flip);
      expect(below._tag).toBe("ValidationFailed");

      // Cancelling is refused once something is despatched or booked.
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
      const fetched = yield* client.getSalesOrder({ orderNo: order.orderNo });
      expect(fetched.charges).toHaveLength(2);
      expect(fetched.customerCode).toBe(customerCode);

      const missing = yield* client.getSalesOrder({ orderNo: 1 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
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
});
