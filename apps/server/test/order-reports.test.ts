import { expect } from "@effect/vitest";
import { summariseOrdersDue } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { callOff, newItem, salesOrder } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, suite, update, zz } from "./support.ts";

/** An open order of that day with these lines, each of 1,000 at 2.00 unless it says otherwise. */
const orderOf = (
  customerCode: string,
  orderDate: string,
  lines: Parameters<typeof salesOrder>[1],
  more: object = {},
) =>
  salesOrder(
    customerCode,
    lines.map((line) => ({ quantity: 1000, price: 2, ...line })),
    { orderDate, customerPo: "ZZPO1", ...more },
  );

/** A customer of this code and name, and an item of theirs over `machines`. */
const itemOf = (code: string, name: string, machines: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    yield* fixtures.customer(code, { name });
    return yield* newItem({ customerCode: code, machines });
  });

/** A sundry PO for one thing. */
const sundryPo = (
  supplierCode: string,
  orderDate: string,
  { dueOn, ...line }: { description: string; quantity: number; price: number; dueOn: string },
  more: { currencyCode?: string; exchangeRate?: number } = {},
) =>
  rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode,
    orderDate: day(orderDate),
    lines: [{ ...line, dueOn: day(dueOn) }],
    ...more,
  });

suite("order reports", (it) => {
  it("lists outstanding order lines by customer range, with free stock and routing", function* () {
    // Three customers next to each other in code order; the range takes the first two.
    const stem = zz("R").slice(0, 9);
    const [a, b, c] = [`${stem}A`, `${stem}B`, `${stem}C`];
    const machine = yield* fixtures.machine();
    const { partId, specNo } = yield* itemOf(a, "ZZ Alpha Boxes", [machine]);
    const { partId: partB } = yield* itemOf(b, "ZZ Beta Boxes");
    const { partId: partC } = yield* itemOf(c, "ZZ Gamma Boxes");

    // 300 of part A made on a stock job is free stock.
    const stockJob = { partId, quantity: 300, dueOn: day("2033-03-01") };
    const { woNo } = yield* rpc.createStockWorksOrder(stockJob);
    yield* rpc.bookToStock({ woNo, quantity: 300 });

    // Order A1 (ordered later, due earlier), order B1 (part despatched), order C1.
    const { orderNo: orderA, woNo: woA } = yield* orderOf(a, "2033-02-10", [
      { partId, dueOn: "2033-04-01", job: [machine, machine] },
    ]);
    yield* update("job_operations", { woNo: woA, seq: 20 }, { plannedOn: "2033-03-20" });
    const { orderNo: orderB } = yield* orderOf(b, "2033-02-01", [
      { partId: partB, dueOn: "2033-05-01", despatchedQty: 400 },
      // A complete line is not outstanding.
      { partId: partB, dueOn: "2033-05-01", despatchedQty: 1000 },
      // Goods made without invoicing are still to ship, and are worth nothing when they do.
      { partId: partB, dueOn: "2033-05-02", orderType: "works_only" },
    ]);
    const { orderNo: orderC } = yield* orderOf(c, "2033-01-15", [
      { partId: partC, dueOn: "2033-03-15" },
    ]);

    const range = { customerFrom: a, customerTo: b };
    const byDue = yield* rpc.outstandingOrdersReport({ ...range, includeRouting: true });
    expect(byDue).toMatchObject([
      {
        orderNo: orderA,
        lineNo: 1,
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
          { seq: 20, machineCode: machine, plannedOn: "2033-03-20", complete: false },
          { seq: 30, machineCode: machine, plannedOn: null, complete: false },
        ],
      },
      {
        orderNo: orderB,
        lineNo: 1,
        customerName: "ZZ Beta Boxes",
        despatchedQty: 400,
        outstandingQty: 600,
        outstandingValue: 1200,
        freeStock: 0,
        routing: [],
      },
      { orderNo: orderB, lineNo: 3, outstandingQty: 1000, outstandingValue: 0 },
    ]);

    const byOrdered = yield* rpc.outstandingOrdersReport({ ...range, sortBy: "ordered" });
    expect(byOrdered.map((l) => l.orderNo)).toEqual([orderB, orderB, orderA]);
    // Routing comes only when asked.
    expect(byOrdered.every((l) => l.routing.length === 0)).toBe(true);

    const partDespatched = { ...range, partDespatchedOnly: true };
    expect(yield* rpc.outstandingOrdersReport(partDespatched)).toMatchObject([{ orderNo: orderB }]);

    const due = { dueFrom: day("2033-03-01"), dueTo: day("2033-04-30") };
    expect(
      yield* rpc.outstandingOrdersReport({ customerFrom: a, customerTo: c, ...due }),
    ).toMatchObject([{ orderNo: orderC }, { orderNo: orderA }]);

    // Staff without prices.view see quantities, not values.
    const [hidden] = yield* rpc
      .outstandingOrdersReport({ customerFrom: a, customerTo: a })
      .pipe(asRoles(["production"]));
    expect(hidden).toMatchObject({ price: null, outstandingValue: null, outstandingQty: 1000 });

    yield* rpc
      .outstandingOrdersReport({ customerFrom: b, customerTo: a })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("dates a line in call-offs by its next release still to ship", function* () {
    const { customerCode, partId } = yield* newItem();
    const order = (dueOn: string) => orderOf(customerCode, "2033-02-01", [{ partId, dueOn }]);
    const plain = yield* order("2033-05-10");
    // Entered for March; its releases are for June and July.
    const calledOff = yield* order("2033-03-01");
    yield* callOff(calledOff.lineId, 1, "2033-06-01", 400);
    yield* callOff(calledOff.lineId, 2, "2033-07-01", 300);
    const mine = { customerFrom: customerCode, customerTo: customerCode };
    expect(yield* rpc.outstandingOrdersReport({ ...mine, sortBy: "due" })).toMatchObject([
      { orderNo: plain.orderNo, dueOn: "2033-05-10" },
      { orderNo: calledOff.orderNo, dueOn: "2033-06-01" },
    ]);
    const march = { ...mine, dueTo: day("2033-03-31") };
    expect(yield* rpc.outstandingOrdersReport(march)).toEqual([]);
  });

  it("counts US dollar orders in Canadian dollars at their own rate", function* () {
    const { customerCode, partId } = yield* newItem();
    // 1,000 at 2.00, C$2,000 and US$2,000, with 400 of each gone.
    const lines = [{ partId, dueOn: "2033-03-01", despatchedQty: 400 }];
    const { orderNo: cad } = yield* orderOf(customerCode, "2033-02-01", lines);
    const dollars = { currencyCode: "USD", exchangeRate: 1.25 };
    const { orderNo: usd } = yield* orderOf(customerCode, "2033-02-01", lines, dollars);

    const outstanding = yield* rpc.outstandingOrdersReport({
      customerFrom: customerCode,
      customerTo: customerCode,
    });
    expect(outstanding).toMatchObject([
      { orderNo: cad, price: 2, outstandingValue: 1200 },
      { orderNo: usd, price: 2, outstandingValue: 1500 },
    ]);
    const due = yield* rpc.ordersDueAnalysis({ asOf: day("2033-02-15"), customerCode });
    expect(due.rows).toMatchObject([
      { orderNo: cad, value: 1200 },
      { orderNo: usd, value: 1500 },
    ]);
  });

  it("keeps the PO order book's acknowledgements, expected and received values", function* () {
    const supplierCode = yield* fixtures.supplier();
    const { customerCode, specNo, partId } = yield* newItem({
      customer: { name: "ZZ Order Book" },
      boughtIn: true,
    });
    const { lineId: salesOrderLineId } = yield* orderOf(customerCode, "2033-05-01", [
      { partId, orderType: "bought_in", quantity: 500, dueOn: "2033-06-01" },
    ]);

    const backToBack = yield* rpc.createPurchaseOrder({
      type: "back_to_back",
      supplierCode,
      orderDate: day("2033-05-02"),
      lines: [{ salesOrderLineId, quantity: 500, price: 1.2, dueOn: day("2033-05-20") }],
    });
    const tape = { description: "Tape", quantity: 10, price: 4, dueOn: "2033-05-25" };
    const sundry = yield* sundryPo(supplierCode, "2033-05-01", tape);
    const b2bLine = backToBack.lines[0]!;
    const sundryLine = sundry.lines[0]!;

    const [linked] = yield* rpc.listPurchaseOrderLines({ poNo: backToBack.poNo });
    expect(linked).toMatchObject({
      customerCode,
      customerName: "ZZ Order Book",
      specNo,
      specVersionNo: 1,
      acknowledgedAt: null,
      expectedValue: null,
      receivedValue: 0,
    });
    const [plain] = yield* rpc.listPurchaseOrderLines({ poNo: sundry.poNo });
    expect(plain).toMatchObject({ customerCode: null, specNo: null });

    // Sorting: by due date the back-to-back line is first, by order date the sundry one.
    const list = (more: { sortBy?: "ordered"; unacknowledgedOnly?: boolean } = {}) =>
      Effect.map(rpc.listPurchaseOrderLines({ supplierCode, ...more }), (lines) =>
        lines.map((l) => l.id),
      );
    expect(yield* list()).toEqual([b2bLine.id, sundryLine.id]);
    expect(yield* list({ sortBy: "ordered" })).toEqual([sundryLine.id, b2bLine.id]);

    // Acknowledge one line: the unacknowledged filter leaves the other.
    const acknowledge = (acknowledged: boolean) =>
      rpc.setPurchaseOrderLineAcknowledged({ id: b2bLine.id, acknowledged });
    const acked = yield* acknowledge(true);
    expect(acked.acknowledgedAt).not.toBeNull();
    expect(acked.acknowledgedBy).toBe("ZZ Test");
    expect(yield* list({ unacknowledgedOnly: true })).toEqual([sundryLine.id]);
    expect(yield* acknowledge(false)).toMatchObject({
      acknowledgedAt: null,
      acknowledgedBy: null,
    });

    // Expected value: set, then cleared back to the line's own value.
    const setExpected = (expectedValue: number | null) =>
      rpc.setPurchaseOrderLineExpectedValue({ id: sundryLine.id, expectedValue });
    expect(yield* setExpected(42.5)).toMatchObject({ expectedValue: 42.5, value: 40 });
    expect((yield* setExpected(null)).expectedValue).toBeNull();

    // Received value follows what came in at the line's price.
    yield* rpc.receiveGoods({
      poNo: backToBack.poNo,
      lines: [{ poLineId: b2bLine.id, quantity: 200 }],
    });
    const [received] = yield* rpc.listPurchaseOrderLines({ poNo: backToBack.poNo });
    expect(received).toMatchObject({ value: 600, receivedQty: 200, receivedValue: 240 });

    // Without costs.view the values are blank; without purchasing.edit nothing changes.
    const [blank] = yield* rpc
      .listPurchaseOrderLines({ poNo: backToBack.poNo })
      .pipe(asRoles(["readonly"]));
    expect(blank).toMatchObject({ value: null, expectedValue: null, receivedValue: null });
    yield* acknowledge(true).pipe(
      asRoles(["readonly"]),
      refusedAs("Forbidden", { permission: "purchasing.edit" }),
    );
    yield* rpc
      .setPurchaseOrderLineAcknowledged({ id: 2_000_000_000, acknowledged: true })
      .pipe(refusedAs("NotFound"));
  });

  it("reports purchase order lines over an order or due date range", function* () {
    const supplierCode = yield* fixtures.supplier();
    const glue = { description: "Glue", quantity: 5, price: 10, dueOn: "2034-02-20" };
    const early = yield* sundryPo(supplierCode, "2034-01-05", glue);
    const ink = { description: "Ink", quantity: 2, price: 30, dueOn: "2034-02-01" };
    const dollars = { currencyCode: "USD", exchangeRate: 1.5 };
    const late = yield* sundryPo(supplierCode, "2034-01-20", ink, dollars);
    yield* rpc.completePurchaseOrderLine({ id: early.lines[0]!.id });

    // A cancelled line is no money spent: neither in the range nor in the total.
    const tape = { description: "Tape", quantity: 1, price: 999, dueOn: "2034-02-10" };
    const dropped = yield* sundryPo(supplierCode, "2034-01-10", tape);
    yield* rpc.cancelPurchaseOrder({ poNo: dropped.poNo });

    const placed = yield* rpc.purchaseOrderReport({
      dateBasis: "ordered",
      from: day("2034-01-01"),
      to: day("2034-01-31"),
      supplierCode,
    });
    expect(placed).toMatchObject([
      { poNo: early.poNo, currencyCode: "CAD", value: 50, localValue: null },
      { poNo: late.poNo, currencyCode: "USD", value: 60, localValue: 90 },
    ]);

    const outstanding = { dateBasis: "due", supplierCode, outstandingOnly: true } as const;
    expect(yield* rpc.purchaseOrderReport(outstanding)).toMatchObject([{ poNo: late.poNo }]);

    const byDue = yield* rpc.purchaseOrderReport({
      dateBasis: "due",
      from: day("2034-02-01"),
      to: day("2034-02-28"),
      supplierCode,
    });
    expect(byDue).toMatchObject([{ poNo: late.poNo }, { poNo: early.poNo }]);

    const [blank] = yield* rpc.purchaseOrderReport(outstanding).pipe(asRoles(["readonly"]));
    expect(blank).toMatchObject({ value: null, receivedValue: null, quantity: 2 });

    // The shop floor sees no purchasing.
    yield* rpc
      .purchaseOrderReport({ dateBasis: "due", outstandingOnly: true })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "purchasing.view" }));

    yield* rpc
      .purchaseOrderReport({ dateBasis: "ordered", supplierCode })
      .pipe(refusedAs("ValidationFailed"));
    const tooLong = { from: day("2033-01-01"), to: day("2034-06-30") };
    yield* rpc
      .purchaseOrderReport({ dateBasis: "ordered", ...tooLong })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("analyses orders due by week, customer, part and machine (SOPe016)", function* () {
    const a = zz("DA");
    const b = zz("DB");
    const machine = yield* fixtures.machine();
    const { partId } = yield* itemOf(a, "ZZ Due Alpha", [machine]);
    const { partId: partB } = yield* itemOf(b, "ZZ Due Beta");

    // asOf is a Wednesday: this week runs to Sunday 2033-03-13.
    const asOf = day("2033-03-09");
    const { woNo: woA, lines } = yield* orderOf(a, "2033-02-01", [
      // Late, with a job whose first step is done and second is on the machine.
      { partId, dueOn: "2033-03-01", despatchedQty: 250, job: [machine, machine] },
      // Called off in two instalments: one this week, one in the week of 2033-03-21.
      { partId, dueOn: "2033-03-11" },
    ]);
    yield* update("job_operations", { woNo: woA, seq: 20 }, { completedAt: new Date() });
    yield* callOff(lines[1]!.lineId, 1, "2033-03-11", 400, "ZZ-CO1");
    yield* callOff(lines[1]!.lineId, 2, "2033-03-22", 600, "ZZ-CO2");
    yield* orderOf(b, "2033-02-01", [
      // Next week, and well after the four weeks.
      { partId: partB, dueOn: "2033-03-14" },
      { partId: partB, dueOn: "2033-06-01" },
      // Shipped in full: not due.
      { partId: partB, dueOn: "2033-03-10", despatchedQty: 1000 },
    ]);

    const analysis = yield* rpc.ordersDueAnalysis({ asOf, customerCode: a });
    expect(analysis.buckets.map((x) => [x.label, x.from, x.to])).toEqual([
      ["Late", null, "2033-03-08"],
      ["This week", "2033-03-09", "2033-03-13"],
      ["Week of 03/14/33", "2033-03-14", "2033-03-20"],
      ["Week of 03/21/33", "2033-03-21", "2033-03-27"],
      ["Week of 03/28/33", "2033-03-28", "2033-04-03"],
      ["Week of 04/04/33", "2033-04-04", "2033-04-10"],
      ["Later", "2033-04-11", null],
    ]);
    expect(analysis.rows).toMatchObject([
      { lineNo: 1, callOffSeq: null, dueOn: "2033-03-01", quantity: 750, bucket: 0 },
      { lineNo: 2, callOffSeq: 1, dueOn: "2033-03-11", quantity: 400, bucket: 1 },
      { lineNo: 2, callOffSeq: 2, dueOn: "2033-03-22", quantity: 600, bucket: 3 },
    ]);
    expect(analysis.rows[0]).toMatchObject({
      customerName: "ZZ Due Alpha",
      customerPo: "ZZPO1",
      value: 1500,
      worksOrderNo: woA,
      machineCode: machine,
    });
    expect(analysis.rows[1]).toMatchObject({ callOffReference: "ZZ-CO1", machineCode: null });

    const both = yield* rpc.ordersDueAnalysis({ asOf });
    const mine = {
      ...both,
      rows: both.rows.filter((r) => r.customerCode === a || r.customerCode === b),
    };
    expect(mine.rows.filter((r) => r.customerCode === b)).toMatchObject([
      { bucket: 2 },
      { bucket: 6 },
    ]);
    const byCustomer = summariseOrdersDue(mine, "customer", "value");
    expect(byCustomer).toMatchObject([
      { key: b, due: [0, 0, 2000, 0, 0, 0, 2000], total: 4000 },
      { key: a, due: [1500, 800, 0, 1200, 0, 0, 0], total: 3500 },
    ]);
    const byMachine = summariseOrdersDue(mine, "machine", "quantity");
    expect(byMachine).toMatchObject([
      { label: "No machine", total: 3000 },
      { label: expect.stringContaining(machine), total: 750 },
    ]);

    // Staff without prices.view get quantities only.
    const blank = yield* rpc
      .ordersDueAnalysis({ asOf, customerCode: a })
      .pipe(asRoles(["readonly"]));
    expect(blank.rows.every((r) => r.value === null)).toBe(true);
    yield* rpc
      .ordersDueAnalysis({ asOf })
      .pipe(asRoles(["driver"]), refusedAs("Forbidden", { permission: "orders.view" }));
  });
});
