import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  OrderReportRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  summariseOrdersDue,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { OrderReportHandlers } from "../src/reports/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** An open sales order for `customerCode` dated `orderDate`; returns its number. */
const salesOrder = (customerCode: string, orderDate: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ orderNo: number }>`
      INSERT INTO sales_orders (order_no, customer_code, order_date, customer_po)
      VALUES (next_number('sales_order'), ${customerCode}, ${orderDate}::date, 'ZZPO1')
      RETURNING order_no AS "orderNo"
    `.pipe(Effect.orDie);
    return rows[0]!.orderNo;
  });

/** A line of `orderNo` for `partId`: 1,000 at 2.00 each, `despatched` already gone. */
const orderLine = (
  orderNo: number,
  lineNo: number,
  partId: number,
  dueOn: string,
  despatched = 0,
  orderType = "sales_and_works",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, due_on, despatched_qty)
      VALUES (${orderNo}, ${lineNo}, ${partId}, ${orderType}, 1000, 2, 'EAC',
              ${dueOn}::date, ${despatched})
      RETURNING id
    `.pipe(Effect.orDie);
    return rows[0]!.id;
  });

const TestLive = testLayer(
  Layer.mergeAll(OrderReportHandlers, PurchasingHandlers, ProductionHandlers, StockHandlers),
);

layer(TestLive)("order reports", (it) => {
  it.effect("lists outstanding order lines by customer range, with free stock and routing", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(OrderReportRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      // Three customers next to each other in code order; the range takes the first two.
      const stem = zz("R").slice(0, 9);
      const [a, b, c] = ["A", "B", "C"].map((x) => `${stem}${x}`);
      yield* fixtures.customer(a!, { name: "ZZ Alpha Boxes" });
      yield* fixtures.customer(b!, { name: "ZZ Beta Boxes" });
      yield* fixtures.customer(c!, { name: "ZZ Gamma Boxes" });
      const machine = yield* fixtures.machine();
      const { specVersionId, specNo } = yield* fixtures.spec(a!, { machines: [machine] });
      const partA = yield* fixtures.finishedPart(specVersionId, a!);
      const specB = yield* fixtures.spec(b!);
      const partB = yield* fixtures.finishedPart(specB.specVersionId, b!);
      const specC = yield* fixtures.spec(c!);
      const partC = yield* fixtures.finishedPart(specC.specVersionId, c!);

      // 300 of part A made on a stock job is free stock.
      const stockJob = yield* production.createStockWorksOrder({
        partId: partA,
        quantity: 300,
        dueOn: "2033-03-01" as IsoDate,
      });
      yield* production.bookToStock({ woNo: stockJob.woNo, quantity: 300 });

      // Order A1 (ordered later, due earlier), order B1 (part despatched), order C1.
      const orderA = yield* salesOrder(a!, "2033-02-10");
      const lineA = yield* orderLine(orderA, 1, partA, "2033-04-01");
      const woA = orderA * 100 + 1;
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${woA}, ${lineA}, ${partA}, 1000, '2033-04-01')
      `.pipe(Effect.orDie);
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_on)
        VALUES (${woA}, 10, ${machine}, '2033-03-20'), (${woA}, 20, ${machine}, NULL)
      `.pipe(Effect.orDie);
      const orderB = yield* salesOrder(b!, "2033-02-01");
      yield* orderLine(orderB, 1, partB, "2033-05-01", 400);
      // A complete line is not outstanding.
      yield* orderLine(orderB, 2, partB, "2033-05-01", 1000);
      // Goods made without invoicing are still to ship, and are worth nothing when they do.
      yield* orderLine(orderB, 3, partB, "2033-05-02", 0, "works_only");
      const orderC = yield* salesOrder(c!, "2033-01-15");
      yield* orderLine(orderC, 1, partC, "2033-03-15");

      const range = { customerFrom: a!, customerTo: b! };
      const byDue = yield* reports.outstandingOrdersReport({ ...range, includeRouting: true });
      expect(byDue.map((l) => [l.orderNo, l.lineNo])).toEqual([
        [orderA, 1],
        [orderB, 1],
        [orderB, 3],
      ]);
      expect(byDue[2]).toMatchObject({ outstandingQty: 1000, outstandingValue: 0 });
      expect(byDue[0]).toMatchObject({
        customerCode: a,
        customerName: "ZZ Alpha Boxes",
        customerPo: "ZZPO1",
        specNo,
        outstandingQty: 1000,
        price: 2,
        outstandingValue: 2000,
        freeStock: 300,
        worksOrderNo: woA,
        routing: [
          { seq: 10, machineCode: machine, plannedOn: "2033-03-20", complete: false },
          { seq: 20, machineCode: machine, plannedOn: null, complete: false },
        ],
      });
      expect(byDue[1]).toMatchObject({
        customerName: "ZZ Beta Boxes",
        despatchedQty: 400,
        outstandingQty: 600,
        outstandingValue: 1200,
        freeStock: 0,
        routing: [],
      });

      const byOrdered = yield* reports.outstandingOrdersReport({ ...range, sortBy: "ordered" });
      expect(byOrdered.map((l) => l.orderNo)).toEqual([orderB, orderB, orderA]);
      // Routing comes only when asked.
      expect(byOrdered.every((l) => l.routing.length === 0)).toBe(true);

      const partDespatched = yield* reports.outstandingOrdersReport({
        ...range,
        partDespatchedOnly: true,
      });
      expect(partDespatched.map((l) => l.orderNo)).toEqual([orderB]);

      const dueRange = yield* reports.outstandingOrdersReport({
        customerFrom: a!,
        customerTo: c!,
        dueFrom: "2033-03-01" as IsoDate,
        dueTo: "2033-04-30" as IsoDate,
      });
      expect(dueRange.map((l) => l.orderNo)).toEqual([orderC, orderA]);

      // Staff without prices.view see quantities, not values.
      const [hidden] = yield* reports
        .outstandingOrdersReport({ customerFrom: a!, customerTo: a! })
        .pipe(asRoles(["production"]));
      expect(hidden).toMatchObject({ price: null, outstandingValue: null, outstandingQty: 1000 });

      const backwards = yield* reports
        .outstandingOrdersReport({ customerFrom: b!, customerTo: a! })
        .pipe(Effect.flip);
      expect(backwards._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("dates a line in call-offs by its next release still to ship", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(OrderReportRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const plain = yield* salesOrder(customerCode, "2033-02-01");
      yield* orderLine(plain, 1, partId, "2033-05-10");
      // Entered for March; its releases are for June and July.
      const calledOff = yield* salesOrder(customerCode, "2033-02-01");
      const lineId = yield* orderLine(calledOff, 1, partId, "2033-03-01");
      yield* sql`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
        VALUES (${lineId}, 1, '2033-06-01', 400), (${lineId}, 2, '2033-07-01', 300)
      `.pipe(Effect.orDie);
      const mine = { customerFrom: customerCode, customerTo: customerCode };
      const rows = yield* reports.outstandingOrdersReport({ ...mine, sortBy: "due" });
      expect(rows.map((l) => [l.orderNo, l.dueOn])).toEqual([
        [plain, "2033-05-10"],
        [calledOff, "2033-06-01"],
      ]);
      const march = yield* reports.outstandingOrdersReport({
        ...mine,
        dueTo: "2033-03-31" as IsoDate,
      });
      expect(march).toEqual([]);
    }),
  );

  it.effect("counts US dollar orders in Canadian dollars at their own rate", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(OrderReportRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const cad = yield* salesOrder(customerCode, "2033-02-01");
      const usd = yield* salesOrder(customerCode, "2033-02-01");
      yield* sql`UPDATE sales_orders SET currency_code = 'USD', exchange_rate = 1.25
                 WHERE order_no = ${usd}`;
      // 1,000 at 2.00, C$2,000 and US$2,000, with 400 of each gone.
      for (const orderNo of [cad, usd]) yield* orderLine(orderNo, 1, partId, "2033-03-01", 400);

      const outstanding = yield* reports.outstandingOrdersReport({
        customerFrom: customerCode,
        customerTo: customerCode,
      });
      expect(outstanding.map((l) => [l.orderNo, l.price, l.outstandingValue])).toEqual([
        [cad, 2, 1200],
        [usd, 2, 1500],
      ]);
      const due = yield* reports.ordersDueAnalysis({ asOf: "2033-02-15" as IsoDate, customerCode });
      expect(due.rows.map((r) => [r.orderNo, r.value])).toEqual([
        [cad, 1200],
        [usd, 1500],
      ]);
    }),
  );

  it.effect("keeps the PO order book's acknowledgements, expected and received values", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Order Book" });
      const { specVersionId, specNo } = yield* fixtures.spec(customerCode, { boughtIn: true });
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const orderNo = yield* salesOrder(customerCode, "2033-05-01");
      const rows = yield* sql<{ id: number }>`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
        VALUES (${orderNo}, 1, ${partId}, 'bought_in', 500, 2, '2033-06-01')
        RETURNING id
      `.pipe(Effect.orDie);
      const salesOrderLineId = rows[0]!.id;

      const backToBack = yield* purchasing.createPurchaseOrder({
        type: "back_to_back",
        supplierCode,
        orderDate: "2033-05-02" as IsoDate,
        lines: [{ salesOrderLineId, quantity: 500, price: 1.2, dueOn: "2033-05-20" as IsoDate }],
      });
      const sundry = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        orderDate: "2033-05-01" as IsoDate,
        lines: [{ description: "Tape", quantity: 10, price: 4, dueOn: "2033-05-25" as IsoDate }],
      });
      const b2bLine = backToBack.lines[0]!;
      const sundryLine = sundry.lines[0]!;

      const [linked] = yield* purchasing.listPurchaseOrderLines({ poNo: backToBack.poNo });
      expect(linked).toMatchObject({
        customerCode,
        customerName: "ZZ Order Book",
        specNo,
        specVersionNo: 1,
        acknowledgedAt: null,
        expectedValue: null,
        receivedValue: 0,
      });
      const [plain] = yield* purchasing.listPurchaseOrderLines({ poNo: sundry.poNo });
      expect(plain).toMatchObject({ customerCode: null, specNo: null });

      // Sorting: by due date the back-to-back line is first, by order date the sundry one.
      const byDue = yield* purchasing.listPurchaseOrderLines({ supplierCode });
      expect(byDue.map((l) => l.id)).toEqual([b2bLine.id, sundryLine.id]);
      const byOrdered = yield* purchasing.listPurchaseOrderLines({
        supplierCode,
        sortBy: "ordered",
      });
      expect(byOrdered.map((l) => l.id)).toEqual([sundryLine.id, b2bLine.id]);

      // Acknowledge one line: the unacknowledged filter leaves the other.
      const acked = yield* purchasing.setPurchaseOrderLineAcknowledged({
        id: b2bLine.id,
        acknowledged: true,
      });
      expect(acked.acknowledgedAt).not.toBeNull();
      expect(acked.acknowledgedBy).toBe("ZZ Test");
      const unacked = yield* purchasing.listPurchaseOrderLines({
        supplierCode,
        unacknowledgedOnly: true,
      });
      expect(unacked.map((l) => l.id)).toEqual([sundryLine.id]);
      const cleared = yield* purchasing.setPurchaseOrderLineAcknowledged({
        id: b2bLine.id,
        acknowledged: false,
      });
      expect(cleared).toMatchObject({ acknowledgedAt: null, acknowledgedBy: null });

      // Expected value: set, then cleared back to the line's own value.
      const expected = yield* purchasing.setPurchaseOrderLineExpectedValue({
        id: sundryLine.id,
        expectedValue: 42.5,
      });
      expect(expected).toMatchObject({ expectedValue: 42.5, value: 40 });
      const reset = yield* purchasing.setPurchaseOrderLineExpectedValue({
        id: sundryLine.id,
        expectedValue: null,
      });
      expect(reset.expectedValue).toBeNull();

      // Received value follows what came in at the line's price.
      yield* purchasing.receiveGoods({
        poNo: backToBack.poNo,
        lines: [{ poLineId: b2bLine.id, quantity: 200 }],
      });
      const [received] = yield* purchasing.listPurchaseOrderLines({ poNo: backToBack.poNo });
      expect(received).toMatchObject({ value: 600, receivedQty: 200, receivedValue: 240 });

      // Without costs.view the values are blank; without purchasing.edit nothing changes.
      const [blank] = yield* purchasing
        .listPurchaseOrderLines({ poNo: backToBack.poNo })
        .pipe(asRoles(["readonly"]));
      expect(blank).toMatchObject({ value: null, expectedValue: null, receivedValue: null });
      const refused = yield* purchasing
        .setPurchaseOrderLineAcknowledged({ id: b2bLine.id, acknowledged: true })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
      const missing = yield* purchasing
        .setPurchaseOrderLineAcknowledged({ id: 2_000_000_000, acknowledged: true })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("reports purchase order lines over an order or due date range", () =>
    Effect.gen(function* () {
      const reports = yield* RpcTest.makeClient(OrderReportRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const early = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        orderDate: "2034-01-05" as IsoDate,
        lines: [{ description: "Glue", quantity: 5, price: 10, dueOn: "2034-02-20" as IsoDate }],
      });
      const late = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        orderDate: "2034-01-20" as IsoDate,
        currencyCode: "USD",
        exchangeRate: 1.5,
        lines: [{ description: "Ink", quantity: 2, price: 30, dueOn: "2034-02-01" as IsoDate }],
      });
      yield* purchasing.completePurchaseOrderLine({ id: early.lines[0]!.id });

      // A cancelled line is no money spent: neither in the range nor in the total.
      const dropped = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        orderDate: "2034-01-10" as IsoDate,
        lines: [{ description: "Tape", quantity: 1, price: 999, dueOn: "2034-02-10" as IsoDate }],
      });
      yield* purchasing.cancelPurchaseOrder({ poNo: dropped.poNo });

      const placed = yield* reports.purchaseOrderReport({
        dateBasis: "ordered",
        from: "2034-01-01" as IsoDate,
        to: "2034-01-31" as IsoDate,
        supplierCode,
      });
      expect(placed.map((l) => l.poNo)).toEqual([early.poNo, late.poNo]);
      expect(placed.map((l) => [l.currencyCode, l.value, l.localValue])).toEqual([
        ["CAD", 50, null],
        ["USD", 60, 90],
      ]);

      const outstanding = yield* reports.purchaseOrderReport({
        dateBasis: "due",
        supplierCode,
        outstandingOnly: true,
      });
      expect(outstanding.map((l) => l.poNo)).toEqual([late.poNo]);

      const byDue = yield* reports.purchaseOrderReport({
        dateBasis: "due",
        from: "2034-02-01" as IsoDate,
        to: "2034-02-28" as IsoDate,
        supplierCode,
      });
      expect(byDue.map((l) => l.poNo)).toEqual([late.poNo, early.poNo]);

      const [blank] = yield* reports
        .purchaseOrderReport({ dateBasis: "due", supplierCode, outstandingOnly: true })
        .pipe(asRoles(["readonly"]));
      expect(blank).toMatchObject({ value: null, receivedValue: null, quantity: 2 });

      // The shop floor sees no purchasing.
      const refused = yield* reports
        .purchaseOrderReport({ dateBasis: "due", outstandingOnly: true })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "purchasing.view" });

      const unbounded = yield* reports
        .purchaseOrderReport({ dateBasis: "ordered", supplierCode })
        .pipe(Effect.flip);
      expect(unbounded._tag).toBe("ValidationFailed");
      const tooLong = yield* reports
        .purchaseOrderReport({
          dateBasis: "ordered",
          from: "2033-01-01" as IsoDate,
          to: "2034-06-30" as IsoDate,
        })
        .pipe(Effect.flip);
      expect(tooLong._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("analyses orders due by week, customer, part and machine (SOPe016)", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const reports = yield* RpcTest.makeClient(OrderReportRpcs);
      const a = zz("DA");
      const b = zz("DB");
      yield* fixtures.customer(a, { name: "ZZ Due Alpha" });
      yield* fixtures.customer(b, { name: "ZZ Due Beta" });
      const machine = yield* fixtures.machine();
      const specA = yield* fixtures.spec(a, { machines: [machine] });
      const partA = yield* fixtures.finishedPart(specA.specVersionId, a);
      const specB = yield* fixtures.spec(b);
      const partB = yield* fixtures.finishedPart(specB.specVersionId, b);

      // asOf is a Wednesday: this week runs to Sunday 2033-03-13.
      const asOf = "2033-03-09" as IsoDate;
      const orderA = yield* salesOrder(a, "2033-02-01");
      // Late, with a job whose first step is done and second is on the machine.
      const lateLine = yield* orderLine(orderA, 1, partA, "2033-03-01", 250);
      const woA = orderA * 100 + 1;
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${woA}, ${lateLine}, ${partA}, 1000, '2033-03-01')
      `.pipe(Effect.orDie);
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, completed_at)
        VALUES (${woA}, 10, ${machine}, now()), (${woA}, 20, ${machine}, NULL)
      `.pipe(Effect.orDie);
      // Called off in two instalments: one this week, one in the week of 2033-03-21.
      const calledOff = yield* orderLine(orderA, 2, partA, "2033-03-11");
      yield* sql`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity, reference)
        VALUES (${calledOff}, 1, '2033-03-11', 400, 'ZZ-CO1'), (${calledOff}, 2, '2033-03-22', 600, 'ZZ-CO2')
      `.pipe(Effect.orDie);
      const orderB = yield* salesOrder(b, "2033-02-01");
      // Next week, and well after the four weeks.
      yield* orderLine(orderB, 1, partB, "2033-03-14");
      yield* orderLine(orderB, 2, partB, "2033-06-01");
      // Shipped in full: not due.
      yield* orderLine(orderB, 3, partB, "2033-03-10", 1000);

      const analysis = yield* reports.ordersDueAnalysis({ asOf, customerCode: a });
      expect(analysis.buckets.map((x) => [x.label, x.from, x.to])).toEqual([
        ["Late", null, "2033-03-08"],
        ["This week", "2033-03-09", "2033-03-13"],
        ["Week of 03/14/33", "2033-03-14", "2033-03-20"],
        ["Week of 03/21/33", "2033-03-21", "2033-03-27"],
        ["Week of 03/28/33", "2033-03-28", "2033-04-03"],
        ["Week of 04/04/33", "2033-04-04", "2033-04-10"],
        ["Later", "2033-04-11", null],
      ]);
      expect(
        analysis.rows.map((r) => [r.lineNo, r.callOffSeq, r.dueOn, r.quantity, r.bucket]),
      ).toEqual([
        [1, null, "2033-03-01", 750, 0],
        [2, 1, "2033-03-11", 400, 1],
        [2, 2, "2033-03-22", 600, 3],
      ]);
      expect(analysis.rows[0]).toMatchObject({
        customerName: "ZZ Due Alpha",
        customerPo: "ZZPO1",
        value: 1500,
        worksOrderNo: woA,
        machineCode: machine,
      });
      expect(analysis.rows[1]).toMatchObject({ callOffReference: "ZZ-CO1", machineCode: null });

      const both = yield* reports.ordersDueAnalysis({ asOf });
      const mine = {
        ...both,
        rows: both.rows.filter((r) => r.customerCode === a || r.customerCode === b),
      };
      expect(mine.rows.filter((r) => r.customerCode === b).map((r) => r.bucket)).toEqual([2, 6]);
      const byCustomer = summariseOrdersDue(mine, "customer", "value");
      expect(byCustomer.map((g) => [g.key, g.due, g.total])).toEqual([
        [b, [0, 0, 2000, 0, 0, 0, 2000], 4000],
        [a, [1500, 800, 0, 1200, 0, 0, 0], 3500],
      ]);
      const byMachine = summariseOrdersDue(mine, "machine", "quantity");
      expect(byMachine.map((g) => [g.label, g.total])).toEqual([
        ["No machine", 3000],
        [expect.stringContaining(machine), 750],
      ]);

      // Staff without prices.view get quantities only.
      const blank = yield* reports
        .ordersDueAnalysis({ asOf, customerCode: a })
        .pipe(asRoles(["readonly"]));
      expect(blank.rows.every((r) => r.value === null)).toBe(true);
      const refused = yield* reports
        .ordersDueAnalysis({ asOf })
        .pipe(asRoles(["driver"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "orders.view" });
    }),
  );
});
