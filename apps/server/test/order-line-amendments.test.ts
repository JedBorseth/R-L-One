import { expect, layer } from "@effect/vitest";
import { DespatchRpcs, InvoiceRpcs, type IsoDate, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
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

layer(testLayer(Layer.mergeAll(SalesOrderHandlers, DespatchHandlers, InvoiceHandlers)))(
  "order line amendments and multi-line orders",
  (it) => {
    it.effect("amends quantity and due date with the job following and the price re-priced", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SalesOrderRpcs);
        const { specNo } = yield* setup;
        const { order, line } = yield* client.createOrderFromSpec({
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
        expect(amended.amendments[0]!.amendedAt).toBeInstanceOf(Date);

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
        });
        expect(set.lines[0]).toMatchObject({
          price: 1.25,
          priceSource: "manual",
          priceIncreaseId: null,
        });
        expect(set.amendments.map((a) => a.priceOption)).toEqual(["set", "keep", "reprice"]);

        // Below the lowest break: the cost takes the smallest break, the price the customer's list.
        const small = yield* client.previewOrderLineAmendment({ lineId: line.id, quantity: 300 });
        expect(small).toMatchObject({
          repricedPrice: 1.5,
          repriceSource: "customer_price",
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
        expect(preview.jobNotes[0]).toContain(`Works order ${woNo} has started (1 booking)`);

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
        yield* client.updateOrderLine({ lineId: line.id, quantity: 1400, price: 1.4 });
        const order2 = yield* client.getSalesOrder({ orderNo: order.orderNo });
        expect(order2.amendments[0]).toMatchObject({
          oldQuantity: 1500,
          newQuantity: 1400,
          newPrice: 1.4,
          priceOption: "set",
          jobQuantityFrom: null,
        });
        expect((yield* jobOf(woNo)).quantity).toBe(1000);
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
          message: "quantity cannot go below the 800 in its call-off schedule",
        });
        const amended = yield* client.amendOrderLine({ lineId: line.id, quantity: 800 });
        expect(amended.lines[0]!.quantity).toBe(800);
      }),
    );

    it.effect(
      "makes, ships and invoices each line of one order separately, on different days",
      () =>
        Effect.gen(function* () {
          const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
          const despatch = yield* RpcTest.makeClient(DespatchRpcs);
          const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
          const ledger = yield* StockLedger;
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
          const [line1, line2] = added.order.lines;

          // Each line is its own job, due when its line is.
          expect(added.order.lines.map((l) => [l.worksOrderNo, l.dueOn])).toEqual([
            [first.line.worksOrderNo, "2033-03-04"],
            [added.line.worksOrderNo, "2033-04-01"],
          ]);
          expect(added.line.worksOrderNo).not.toBe(first.line.worksOrderNo);
          expect((yield* jobOf(first.line.worksOrderNo!)).dueOn).toBe("2033-03-04");
          expect((yield* jobOf(added.line.worksOrderNo!)).dueOn).toBe("2033-04-01");

          for (const line of [line1!, line2!]) {
            yield* ledger.receive({
              type: "production_receipt",
              partId: line.partId,
              quantity: line.quantity,
              unitCost: 0.4,
              reference: "test stock",
              worksOrderNo: line.worksOrderNo,
            });
          }

          // Part of line 1 first, the rest of it a week later, line 2 when it is due.
          const shipments = [
            { date: "2033-03-03", lines: [{ salesOrderLineId: line1!.id, quantity: 400 }] },
            { date: "2033-03-10", lines: [{ salesOrderLineId: line1!.id, quantity: 600 }] },
            { date: "2033-04-01", lines: [{ salesOrderLineId: line2!.id, quantity: 500 }] },
          ];
          const notes = [];
          for (const shipment of shipments) {
            notes.push(
              yield* despatch.createDespatch({
                customerCode,
                despatchDate: day(shipment.date),
                lines: shipment.lines,
              }),
            );
            const order = yield* orders.getSalesOrder({ orderNo });
            if (notes.length === 1) {
              expect(order.lines.map((l) => [l.despatchedQty, l.status])).toEqual([
                [400, "open"],
                [0, "open"],
              ]);
              expect(order.status).toBe("open");
            }
            if (notes.length === 2) {
              expect(order.lines.map((l) => l.status)).toEqual(["complete", "open"]);
              expect(order.status).toBe("open");
            }
            if (notes.length === 3) expect(order.status).toBe("complete");
          }

          // One invoice per despatch, dated with it, billing only what it shipped.
          const billed = [];
          for (const note of notes) {
            const invoice = yield* invoices.getInvoice({ invoiceNo: note.invoiceNo! });
            billed.push([
              invoice.invoiceDate,
              invoice.lines.filter((l) => !l.isCharge).map((l) => [l.salesOrderLineId, l.quantity]),
            ]);
          }
          expect(billed).toEqual([
            ["2033-03-03", [[line1!.id, 400]]],
            ["2033-03-10", [[line1!.id, 600]]],
            ["2033-04-01", [[line2!.id, 500]]],
          ]);
          expect(new Set(notes.map((n) => n.invoiceNo)).size).toBe(3);
        }),
    );

    it.effect("blanks amendment prices and costs, and keeps re-pricing to prices.edit", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(SalesOrderRpcs);
        const { specNo } = yield* setup;
        const { order, line } = yield* client.createOrderFromSpec({
          specNo,
          quantity: 1000,
          dueOn: day("2033-05-04"),
        });

        // Sales/CSR: sees prices, not costs, and may not change a price.
        const sales = asRoles(["sales"]);
        const preview = yield* client
          .previewOrderLineAmendment({ lineId: line.id, quantity: 500, dueOn: day("2033-05-04") })
          .pipe(sales);
        expect(preview).toMatchObject({ price: 1.5, repricedPrice: 2, costPrice: null });
        expect(preview.newCostPrice).toBeNull();
        const refused = yield* client
          .amendOrderLine({ lineId: line.id, quantity: 500, priceOption: "reprice" })
          .pipe(sales, Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "prices.edit" });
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
  },
);
