import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { callOff, newOrder, orderItem } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, sql, suite, update } from "./support.ts";

// `newOrder` is 1,000 of an item made over two machines, priced at 2.00 from 500 and 1.50 from 1,000.

const jobOf = (woNo: number) =>
  Effect.gen(function* () {
    const [job] = yield* sql<{ quantity: number; dueOn: string; planned: Array<number> }>`
      SELECT w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
      (SELECT array_agg(planned_qty::float8 ORDER BY seq) FROM job_operations
      WHERE wo_no = w.wo_no) AS planned
      FROM works_orders w WHERE w.wo_no = ${woNo}
    `;
    return job!;
  });

const shipped = (lineId: number, despatchedQty: number) =>
  update("sales_order_lines", { id: lineId }, { despatchedQty });

suite("order line amendments and multi-line orders", (it) => {
  it("amends quantity and due date with the job following and the price re-priced", function* () {
    const { line, lineId, woNo } = yield* newOrder({ quantity: 1000, dueOn: day("2033-03-04") });
    expect([line.price, line.costPrice]).toEqual([1.5, 1]);

    const change = { lineId, quantity: 500, dueOn: day("2033-03-18") };
    expect(yield* rpc.previewOrderLineAmendment(change)).toMatchObject({
      quantity: 500,
      dueOn: "2033-03-18",
      price: 1.5,
      repricedPrice: 2,
      repriceSource: "spec_break",
      costPrice: 1,
      newCostPrice: 1.3,
      worksOrderNo: woNo,
      jobQuantity: 1000,
      jobDueOn: "2033-03-04",
      jobQuantityCanFollow: true,
      jobDueCanFollow: true,
      jobNotes: [],
    });

    const amended = yield* rpc.amendOrderLine({
      ...change,
      priceOption: "reprice",
      note: "Customer cut the order",
    });
    expect(amended.lines[0]).toMatchObject({
      quantity: 500,
      dueOn: "2033-03-18",
      price: 2,
      costPrice: 1.3,
      priceSource: "break",
      outstandingValue: 1000,
    });
    expect(yield* jobOf(woNo)).toEqual({ quantity: 500, dueOn: "2033-03-18", planned: [500, 500] });
    expect(amended.amendments).toMatchObject([
      {
        lineId,
        lineNo: 1,
        amendedBy: "ZZ Test",
        oldQuantity: 1000,
        newQuantity: 500,
        oldDueOn: "2033-03-04",
        newDueOn: "2033-03-18",
        oldPrice: 1.5,
        newPrice: 2,
        priceOption: "reprice",
        oldCostPrice: 1,
        newCostPrice: 1.3,
        worksOrderNo: woNo,
        jobQuantityFrom: 1000,
        jobQuantityTo: 500,
        jobDueFrom: "2033-03-04",
        jobDueTo: "2033-03-18",
        note: "Customer cut the order",
      },
    ]);

    // Keep the price and leave the job: only the line and its cost price change.
    const kept = yield* rpc.amendOrderLine({ lineId, quantity: 1200, adjustJobQuantity: false });
    expect(kept.lines[0]).toMatchObject({ quantity: 1200, price: 2, costPrice: 1 });
    expect((yield* jobOf(woNo)).quantity).toBe(500);
    expect(kept.amendments[0]).toMatchObject({
      newQuantity: 1200,
      priceOption: "keep",
      jobQuantityFrom: null,
      jobDueFrom: null,
    });

    // A typed price needs the price.
    yield* rpc.amendOrderLine({ lineId, priceOption: "set" }).pipe(refusedAs("ValidationFailed"));
    const set = yield* rpc.amendOrderLine({
      lineId,
      priceOption: "set",
      price: 1.25,
      note: "ZZ agreed",
    });
    expect(set.lines[0]).toMatchObject({
      price: 1.25,
      priceSource: "manual",
      priceIncreaseId: null,
    });
    expect(set.amendments.map((a) => a.priceOption)).toEqual(["set", "keep", "reprice"]);

    // Below the lowest break, the smallest one gives both the cost and the price: what the
    // first order paid for 1,000 is not the price of 300.
    expect(yield* rpc.previewOrderLineAmendment({ lineId, quantity: 300 })).toMatchObject({
      repricedPrice: 2,
      repriceSource: "spec_break",
      newCostPrice: 1.3,
    });
  });

  it("refuses to resize a started job unless staff leave the job alone", function* () {
    const { orderNo, lineId, woNo } = yield* newOrder({ quantity: 1000, dueOn: day("2033-05-02") });
    const operator = yield* fixtures.referenceCode("operator", "ZZOP1");
    yield* sql`
      INSERT INTO production_bookings (job_operation_id, good_qty, operator_code)
      SELECT id, 10, ${operator} FROM job_operations WHERE wo_no = ${woNo} AND seq = 20
    `;

    const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 1500 });
    expect(preview).toMatchObject({ jobQuantityCanFollow: false, jobDueCanFollow: true });
    expect(preview.jobNotes[0]).toContain(`Job ${woNo} has started (1 booking)`);

    yield* rpc.amendOrderLine({ lineId, quantity: 1500 }).pipe(refusedAs("InvalidState"));

    const amended = yield* rpc.amendOrderLine({
      lineId,
      quantity: 1500,
      dueOn: day("2033-05-09"),
      adjustJobQuantity: false,
    });
    expect(amended.lines[0]!.quantity).toBe(1500);
    // The started job keeps its quantity but its due date moves.
    expect(yield* jobOf(woNo)).toMatchObject({ quantity: 1000, dueOn: "2033-05-09" });
    expect(amended.amendments[0]).toMatchObject({
      jobQuantityFrom: null,
      jobDueFrom: "2033-05-02",
      jobDueTo: "2033-05-09",
    });

    // The plain line edit records its change too, and leaves the started job alone.
    const edit = { quantity: 1400, price: 1.4, priceReason: "ZZ agreed" };
    yield* rpc.updateOrderLine({ lineId, ...edit });
    expect((yield* rpc.getSalesOrder({ orderNo })).amendments[0]).toMatchObject({
      oldQuantity: 1500,
      newQuantity: 1400,
      newPrice: 1.4,
      priceOption: "set",
      jobQuantityFrom: null,
    });
    expect((yield* jobOf(woNo)).quantity).toBe(1000);

    // The job says what the order takes now, until somebody gives it a quantity.
    expect(yield* rpc.getWorksOrder({ woNo })).toMatchObject({ orderLineQtyNow: 1400 });
    expect(yield* rpc.updateWorksOrder({ woNo, quantity: 1450 })).toMatchObject({
      quantity: 1450,
      orderLineQtyNow: null,
    });
  });

  it("re-prices a line amended below the first break at the first break, and says so", function* () {
    const { lineId } = yield* newOrder();
    expect(yield* rpc.previewOrderLineAmendment({ lineId, quantity: 132 })).toMatchObject({
      repricedPrice: 2,
      repriceNote: "Below the first break of 500: check the price.",
    });
    const order = yield* rpc.amendOrderLine({ lineId, quantity: 132, priceOption: "reprice" });
    expect(order.lines[0]).toMatchObject({ quantity: 132, price: 2, priceSource: "break" });
  });

  it("closes the line and order when the quantity comes down to what shipped", function* () {
    const lot = { priceUnitCode: "LOT", price: 900, priceReason: "ZZ agreed" } as const;
    const { lineId } = yield* newOrder({ quantity: 1000, ...lot });
    yield* shipped(lineId, 800);

    // A lot price does not re-price with the quantity.
    const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 800 });
    expect(preview.repricedPrice).toBeNull();
    yield* rpc
      .amendOrderLine({ lineId, quantity: 800, priceOption: "reprice" })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc.amendOrderLine({ lineId, quantity: 700 }).pipe(refusedAs("ValidationFailed"));

    expect(yield* rpc.amendOrderLine({ lineId, quantity: 800 })).toMatchObject({
      status: "complete",
      lines: [{ status: "complete" }],
    });
    yield* rpc.amendOrderLine({ lineId, quantity: 900 }).pipe(refusedAs("InvalidState"));
  });

  it("closes a part-shipped line short, leaving its quantity, and ends its job", function* () {
    const { orderNo, lineId, woNo } = yield* newOrder({ quantity: 1000 });
    yield* rpc.closeOrderLineShort({ lineId }).pipe(refusedAs("InvalidState"));

    yield* shipped(lineId, 800);
    yield* update("job_operations", { woNo }, { bookedQty: 800 });
    const closed = yield* rpc.closeOrderLineShort({ lineId });
    expect(closed).toMatchObject({
      status: "complete",
      lines: [{ status: "complete", quantity: 1000, despatchedQty: 800 }],
    });
    expect(closed.amendments[0]).toMatchObject({
      oldQuantity: 1000,
      newQuantity: 1000,
      note: "Closed 200 short of 1,000",
    });
    // The order book doesn't say it shipped in full.
    const book = yield* rpc.pageSalesOrders({ search: String(orderNo) });
    expect(book.rows.find((o) => o.orderNo === orderNo)).toMatchObject({
      status: "complete",
      closedShort: true,
    });
    // No one makes the rest.
    expect((yield* rpc.getWorksOrder({ woNo })).status).not.toBe("open");
    yield* rpc.closeOrderLineShort({ lineId }).pipe(refusedAs("InvalidState"));
  });

  it("asks where the boxes left over go before it closes a line short", function* () {
    const { lineId, partId, woNo } = yield* newOrder();
    yield* rpc.bookToStock({ woNo, quantity: 50, reason: "ZZ counted" });
    yield* shipped(lineId, 800);
    yield* rpc.closeOrderLineShort({ lineId }).pipe(refusedAs("ValidationFailed"));
    yield* rpc.closeOrderLineShort({ lineId, madeStock: "stock" });
    const free = yield* sql`
      SELECT coalesce(sum(quantity), 0)::float8 AS free FROM pallets
      WHERE part_id = ${partId} AND works_order_no IS NULL
    `;
    expect(free).toEqual([{ free: 50 }]);
  });

  it("does not cut a line below its call-off schedule", function* () {
    const { lineId } = yield* newOrder();
    yield* callOff(lineId, 1, "2033-07-01", 500);
    yield* callOff(lineId, 2, "2033-08-01", 300);
    yield* rpc.amendOrderLine({ lineId, quantity: 700 }).pipe(
      refusedAs("ValidationFailed", {
        message: "The quantity cannot go below the 800 in its call-off schedule",
      }),
    );
    const amended = yield* rpc.amendOrderLine({ lineId, quantity: 800 });
    expect(amended.lines[0]!.quantity).toBe(800);
  });

  it("makes a separate job for each line of one order, each due on its own line's date", function* () {
    const first = yield* newOrder({ dueOn: day("2033-03-04") });
    const { specNo } = yield* fixtures.spec(first.customerCode);
    const added = yield* orderItem(specNo, {
      orderNo: first.orderNo,
      quantity: 500,
      dueOn: day("2033-04-01"),
    });

    // Each line is its own job, due when its line is.
    expect(added.order.lines).toMatchObject([
      { worksOrderNo: first.woNo, dueOn: "2033-03-04" },
      { worksOrderNo: added.woNo, dueOn: "2033-04-01" },
    ]);
    expect((yield* jobOf(first.woNo)).dueOn).toBe("2033-03-04");
    expect((yield* jobOf(added.woNo)).dueOn).toBe("2033-04-01");
  });

  it("blanks amendment costs for sales, and prices for read-only staff", function* () {
    const { orderNo, lineId } = yield* newOrder({ dueOn: day("2033-05-04") });

    // Sales/CSR: sees prices, not costs.
    const sales = asRoles(["sales"]);
    const preview = yield* rpc
      .previewOrderLineAmendment({ lineId, quantity: 500, dueOn: day("2033-05-04") })
      .pipe(sales);
    expect(preview).toMatchObject({
      price: 1.5,
      repricedPrice: 2,
      costPrice: null,
      newCostPrice: null,
    });
    const amended = yield* rpc
      .amendOrderLine({ lineId, quantity: 500, note: "ZZ cut" })
      .pipe(sales);
    expect(amended.amendments[0]).toMatchObject({
      oldQuantity: 1000,
      newQuantity: 500,
      oldPrice: 1.5,
      newPrice: 1.5,
      oldCostPrice: null,
      newCostPrice: null,
    });

    // Read-only staff see the history without prices or costs.
    const seen = yield* rpc.getSalesOrder({ orderNo }).pipe(asRoles(["readonly"]));
    expect(seen.amendments[0]).toMatchObject({
      oldPrice: null,
      newPrice: null,
      newCostPrice: null,
    });
  });

  it("refuses a save over what a colleague changed while the form was open", function* () {
    const { order, orderNo, line, lineId } = yield* newOrder();
    // Two people opened the order with no PO on it; the first saves theirs.
    const savePo = (customerPo: string) =>
      rpc.updateSalesOrder({ orderNo, customerPo, opened: { customerPo: order.customerPo } });
    yield* savePo("ZZ-FIRST");
    yield* savePo("ZZ-SECOND").pipe(
      refusedAs("InvalidState", "Someone else changed the customer PO"),
    );
    // A field nobody else touched goes in beside theirs.
    const both = yield* rpc.updateSalesOrder({
      orderNo,
      specialInstructions: "ZZ ring first",
      opened: { specialInstructions: order.specialInstructions },
    });
    expect(both).toMatchObject({
      customerPo: "ZZ-FIRST",
      specialInstructions: "ZZ ring first",
    });

    const saveDock = (deliveryRef: string) =>
      rpc.updateOrderLine({ lineId, deliveryRef, opened: { deliveryRef: line.deliveryRef } });
    yield* saveDock("ZZ-DOCK-1");
    yield* saveDock("ZZ-DOCK-2").pipe(refusedAs("InvalidState"));
  });
});
