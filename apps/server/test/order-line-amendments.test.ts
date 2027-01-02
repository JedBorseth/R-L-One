import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;

const rows = <A extends object>(query: Effect.Effect<ReadonlyArray<A>, unknown, unknown>) =>
  query as Effect.Effect<ReadonlyArray<A>>;

/** A customer with an approved spec routed over two machines (breaks 500 at 2.00, 1000 at 1.50). */
const setup = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  return { customerCode, ...spec };
});

const jobOf = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [job] = yield* rows(sql<{ quantity: number; dueOn: string; planned: Array<number> }>`
      SELECT w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
             (SELECT array_agg(planned_qty::float8 ORDER BY seq) FROM job_operations
              WHERE wo_no = w.wo_no) AS planned
      FROM works_orders w WHERE w.wo_no = ${woNo}
    `);
    return job!;
  });

const handlers = Layer.merge(SalesOrderHandlers, ProductionHandlers);

layer(testLayer(handlers))("order line amendments and multi-line orders", (it) => {
  it.effect("amends quantity and due date with the job following and the price re-priced", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      const woNo = line.worksOrderNo!;
      expect([line.price, line.costPrice]).toEqual([1.5, 1]);

      const preview = yield* client.previewOrderLineAmendment({
        lineId: line.id,
        quantity: 500,
        dueOn: day("2033-03-18"),
      });
      expect(preview).toMatchObject({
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

      const amended = yield* client.amendOrderLine({
        lineId: line.id,
        quantity: 500,
        dueOn: day("2033-03-18"),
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
      expect(yield* jobOf(woNo)).toEqual({
        quantity: 500,
        dueOn: "2033-03-18",
        planned: [500, 500],
      });
      expect(amended.amendments).toHaveLength(1);
      expect(amended.amendments[0]).toMatchObject({
        lineId: line.id,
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
      });

      // Keep the price and leave the job: only the line and its cost price change.
      const kept = yield* client.amendOrderLine({
        lineId: line.id,
        quantity: 1200,
        adjustJobQuantity: false,
      });
      expect(kept.lines[0]).toMatchObject({ quantity: 1200, price: 2, costPrice: 1 });
      expect((yield* jobOf(woNo)).quantity).toBe(500);
      expect(kept.amendments[0]).toMatchObject({
        newQuantity: 1200,
        priceOption: "keep",
        jobQuantityFrom: null,
        jobDueFrom: null,
      });

      // A typed price needs the price.
      const noPrice = yield* client
        .amendOrderLine({ lineId: line.id, priceOption: "set" })
        .pipe(Effect.flip);
      expect(noPrice._tag).toBe("ValidationFailed");
      const set = yield* client.amendOrderLine({
        lineId: line.id,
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
      const small = yield* client.previewOrderLineAmendment({ lineId: line.id, quantity: 300 });
      expect(small).toMatchObject({
        repricedPrice: 2,
        repriceSource: "spec_break",
        newCostPrice: 1.3,
      });
    }),
  );

  it.effect("refuses to resize a started job unless staff leave the job alone", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-05-02"),
      });
      const woNo = line.worksOrderNo!;
      const operator = yield* fixtures.referenceCode("operator", "ZZOP1");
      yield* sql`
          INSERT INTO production_bookings (job_operation_id, good_qty, operator_code)
          SELECT id, 10, ${operator} FROM job_operations WHERE wo_no = ${woNo} AND seq = 20
        `;

      const preview = yield* client.previewOrderLineAmendment({
        lineId: line.id,
        quantity: 1500,
      });
      expect(preview.jobQuantityCanFollow).toBe(false);
      expect(preview.jobDueCanFollow).toBe(true);
      expect(preview.jobNotes[0]).toContain(`Job ${woNo} has started (1 booking)`);

      const refused = yield* client
        .amendOrderLine({ lineId: line.id, quantity: 1500 })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      const amended = yield* client.amendOrderLine({
        lineId: line.id,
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
      yield* client.updateOrderLine({
        lineId: line.id,
        quantity: 1400,
        price: 1.4,
        priceReason: "ZZ agreed",
      });
      const order2 = yield* client.getSalesOrder({ orderNo: order.orderNo });
      expect(order2.amendments[0]).toMatchObject({
        oldQuantity: 1500,
        newQuantity: 1400,
        newPrice: 1.4,
        priceOption: "set",
        jobQuantityFrom: null,
      });
      expect((yield* jobOf(woNo)).quantity).toBe(1000);

      // The job says what the order takes now, until somebody gives it a quantity.
      const jobs = yield* RpcTest.makeClient(ProductionRpcs);
      expect(yield* jobs.getWorksOrder({ woNo })).toMatchObject({ orderLineQtyNow: 1400 });
      expect(yield* jobs.updateWorksOrder({ woNo, quantity: 1450 })).toMatchObject({
        quantity: 1450,
        orderLineQtyNow: null,
      });
    }),
  );

  it.effect("re-prices a line amended below the first break at the first break, and says so", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-06-01"),
      });
      const lineId = line.id;
      expect(yield* client.previewOrderLineAmendment({ lineId, quantity: 132 })).toMatchObject({
        repricedPrice: 2,
        repriceNote: "Below the first break of 500: check the price.",
      });
      const order = yield* client.amendOrderLine({
        lineId,
        quantity: 132,
        priceOption: "reprice",
      });
      expect(order.lines[0]).toMatchObject({ quantity: 132, price: 2, priceSource: "break" });
    }),
  );

  it.effect("closes the line and order when the quantity comes down to what shipped", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        priceUnitCode: "LOT",
        price: 900,
        priceReason: "ZZ agreed",
        dueOn: day("2033-06-01"),
      });
      yield* sql`UPDATE sales_order_lines SET despatched_qty = 800 WHERE id = ${line.id}`;

      // A lot price does not re-price with the quantity.
      const preview = yield* client.previewOrderLineAmendment({ lineId: line.id, quantity: 800 });
      expect(preview.repricedPrice).toBeNull();
      const lot = yield* client
        .amendOrderLine({ lineId: line.id, quantity: 800, priceOption: "reprice" })
        .pipe(Effect.flip);
      expect(lot._tag).toBe("ValidationFailed");
      const below = yield* client
        .amendOrderLine({ lineId: line.id, quantity: 700 })
        .pipe(Effect.flip);
      expect(below._tag).toBe("ValidationFailed");

      const closed = yield* client.amendOrderLine({ lineId: line.id, quantity: 800 });
      expect(closed.lines[0]!.status).toBe("complete");
      expect(closed.status).toBe("complete");
      const again = yield* client
        .amendOrderLine({ lineId: line.id, quantity: 900 })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("closes a part-shipped line short, leaving its quantity, and ends its job", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-06-01"),
      });
      const woNo = line.worksOrderNo!;
      const nothing = yield* client.closeOrderLineShort({ lineId: line.id }).pipe(Effect.flip);
      expect(nothing).toMatchObject({ _tag: "InvalidState" });

      yield* sql`UPDATE sales_order_lines SET despatched_qty = 800 WHERE id = ${line.id}`;
      yield* sql`UPDATE job_operations SET booked_qty = 800 WHERE wo_no = ${woNo}`;
      const closed = yield* client.closeOrderLineShort({ lineId: line.id });
      expect(closed.status).toBe("complete");
      expect(closed.lines[0]).toMatchObject({
        status: "complete",
        quantity: 1000,
        despatchedQty: 800,
      });
      expect(closed.amendments[0]).toMatchObject({
        oldQuantity: 1000,
        newQuantity: 1000,
        note: "Closed 200 short of 1,000",
      });
      // The order book doesn't say it shipped in full.
      const book = yield* client.pageSalesOrders({ search: String(line.orderNo) });
      expect(book.rows.find((o) => o.orderNo === line.orderNo)).toMatchObject({
        status: "complete",
        closedShort: true,
      });
      // No one makes the rest.
      const [job] = yield* rows(sql<{ status: string }>`
        SELECT status FROM works_orders WHERE wo_no = ${woNo}`);
      expect(job!.status).not.toBe("open");
      const twice = yield* client.closeOrderLineShort({ lineId: line.id }).pipe(Effect.flip);
      expect(twice).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("asks where the boxes left over go before it closes a line short", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const { specNo } = yield* setup;
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-06-01"),
      });
      const woNo = line.worksOrderNo!;
      yield* production.bookToStock({ woNo, quantity: 50, reason: "ZZ counted" });
      yield* sql`UPDATE sales_order_lines SET despatched_qty = 800 WHERE id = ${line.id}`;
      const asked = yield* client.closeOrderLineShort({ lineId: line.id }).pipe(Effect.flip);
      expect(asked._tag).toBe("ValidationFailed");
      yield* client.closeOrderLineShort({ lineId: line.id, madeStock: "stock" });
      const [stock] = yield* rows(sql<{ free: number }>`
        SELECT coalesce(sum(pl.quantity), 0)::float8 AS free
        FROM pallets pl JOIN sales_order_lines l ON l.part_id = pl.part_id
        WHERE l.id = ${line.id} AND pl.works_order_no IS NULL`);
      expect(stock!.free).toBe(50);
    }),
  );

  it.effect("does not cut a line below its call-off schedule", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-07-01"),
      });
      yield* sql`
          INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
          VALUES (${line.id}, 1, '2033-07-01', 500), (${line.id}, 2, '2033-08-01', 300)
        `;
      const refused = yield* client
        .amendOrderLine({ lineId: line.id, quantity: 700 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: "The quantity cannot go below the 800 in its call-off schedule",
      });
      const amended = yield* client.amendOrderLine({ lineId: line.id, quantity: 800 });
      expect(amended.lines[0]!.quantity).toBe(800);
    }),
  );

  it.effect(
    "makes a separate job for each line of one order, each due on its own line's date",
    () =>
      Effect.gen(function* () {
        const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
        const { customerCode, specNo } = yield* setup;
        const second = yield* fixtures.spec(customerCode);

        const first = yield* orders.createOrderFromSpec({
          specNo,
          quantity: 1000,
          dueOn: day("2033-03-04"),
        });
        const orderNo = first.order.orderNo;
        const added = yield* orders.createOrderFromSpec({
          specNo: second.specNo,
          orderNo,
          quantity: 500,
          dueOn: day("2033-04-01"),
        });

        // Each line is its own job, due when its line is.
        expect(added.order.lines.map((l) => [l.worksOrderNo, l.dueOn])).toEqual([
          [first.line.worksOrderNo, "2033-03-04"],
          [added.line.worksOrderNo, "2033-04-01"],
        ]);
        expect((yield* jobOf(first.line.worksOrderNo!)).dueOn).toBe("2033-03-04");
        expect((yield* jobOf(added.line.worksOrderNo!)).dueOn).toBe("2033-04-01");
      }),
  );

  it.effect("blanks amendment costs for sales, and prices for read-only staff", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-05-04"),
      });

      // Sales/CSR: sees prices, not costs.
      const sales = asRoles(["sales"]);
      const preview = yield* client
        .previewOrderLineAmendment({ lineId: line.id, quantity: 500, dueOn: day("2033-05-04") })
        .pipe(sales);
      expect(preview).toMatchObject({ price: 1.5, repricedPrice: 2, costPrice: null });
      expect(preview.newCostPrice).toBeNull();
      const amended = yield* client
        .amendOrderLine({ lineId: line.id, quantity: 500, note: "ZZ cut" })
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
      const seen = yield* client
        .getSalesOrder({ orderNo: order.orderNo })
        .pipe(asRoles(["readonly"]));
      expect(seen.amendments[0]).toMatchObject({
        oldPrice: null,
        newPrice: null,
        newCostPrice: null,
      });
    }),
  );

  it.effect("refuses a save over what a colleague changed while the form was open", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { specNo } = yield* setup;
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2033-06-03"),
      });
      const { orderNo } = order;
      // Two people opened the order with no PO on it; the first saves theirs.
      yield* client.updateSalesOrder({
        orderNo,
        customerPo: "ZZ-FIRST",
        opened: { customerPo: order.customerPo },
      });
      const refused = yield* client
        .updateSalesOrder({
          orderNo,
          customerPo: "ZZ-SECOND",
          opened: { customerPo: order.customerPo },
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("Someone else changed the customer PO"),
      });
      // A field nobody else touched goes in beside theirs.
      const both = yield* client.updateSalesOrder({
        orderNo,
        specialInstructions: "ZZ ring first",
        opened: { specialInstructions: order.specialInstructions },
      });
      expect(both).toMatchObject({
        customerPo: "ZZ-FIRST",
        specialInstructions: "ZZ ring first",
      });

      yield* client.updateOrderLine({
        lineId: line.id,
        deliveryRef: "ZZ-DOCK-1",
        opened: { deliveryRef: line.deliveryRef },
      });
      const lineRefused = yield* client
        .updateOrderLine({
          lineId: line.id,
          deliveryRef: "ZZ-DOCK-2",
          opened: { deliveryRef: line.deliveryRef },
        })
        .pipe(Effect.flip);
      expect(lineRefused._tag).toBe("InvalidState");
    }),
  );
});
