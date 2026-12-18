import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs, SalesOrderRpcs, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { as, asRoles, fixtures, testLayer, testUser } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** Someone who may see sales orders and nothing else: no production permission at all. */
const ordersOnly = as(
  new StaffUser({
    id: testUser.id,
    email: testUser.email,
    name: testUser.name,
    roles: [],
    permissions: ["orders.view"],
  }),
);

/** An order for 500 of a spec routed over two fresh machines, so the line has a job. */
const orderWithJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const production = yield* RpcTest.makeClient(ProductionRpcs);
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  yield* sql`UPDATE machines SET description = 'ZZ Jumbo' WHERE code = ${m1}`;
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  const { order, line } = yield* orders.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 500,
    dueOn: day("2033-12-24"),
  });
  return { sql, orders, production, order, line, woNo: line.worksOrderNo!, m1, m2 };
});

layer(testLayer(Layer.mergeAll(SalesOrderHandlers, ProductionHandlers)))(
  "jobs seen from a sales order",
  (it) => {
    it.effect("lists each line's job with where it is, what is made and its sheet", () =>
      Effect.gen(function* () {
        const { sql, production, order, line, woNo, m1, m2 } = yield* orderWithJob;
        const [job] = yield* production.listOrderLineJobs({
          orderNo: order.orderNo,
          asOf: day("2033-12-01"),
        });
        expect(job).toMatchObject({
          woNo,
          salesOrderLineId: line.id,
          kitWoNo: null,
          status: "open",
          quantity: 500,
          dueOn: "2033-12-24",
          jobSheetPrintedAt: null,
          nextMachineCode: m1,
          nextMachineName: "ZZ Jumbo",
          hasRoute: true,
          madeQty: 0,
          bookedToStockQty: 0,
        });

        // The first step done: the job moves on to the second machine; the last step's
        // bookings are what it has made.
        yield* sql`
          UPDATE job_operations SET completed_at = now(), booked_qty = 500
          WHERE wo_no = ${woNo} AND machine_code = ${m1}`;
        yield* sql`
          UPDATE job_operations SET booked_qty = 200
          WHERE wo_no = ${woNo} AND machine_code = ${m2}`;
        yield* production.markJobSheetPrinted({ woNo });
        const [moved] = yield* production.listOrderLineJobs({
          orderNo: order.orderNo,
          asOf: day("2033-12-01"),
        });
        expect(moved).toMatchObject({ nextMachineCode: m2, madeQty: 200 });
        expect(moved!.jobSheetPrintedAt).not.toBeNull();

        // Another order's lines have none of these jobs.
        const other = yield* orderWithJob;
        const theirs = yield* production.listOrderLineJobs({
          orderNo: other.order.orderNo,
          asOf: day("2033-12-01"),
        });
        expect(theirs.map((j) => j.woNo)).toEqual([other.woNo]);
      }),
    );

    it.effect("shows the job sheet to anyone who can see the order, and records nothing", () =>
      Effect.gen(function* () {
        const { sql, production, order, woNo } = yield* orderWithJob;

        const jobs = yield* production
          .listOrderLineJobs({ orderNo: order.orderNo, asOf: day("2033-12-01") })
          .pipe(ordersOnly);
        expect(jobs.map((j) => j.woNo)).toEqual([woNo]);
        const sheet = yield* production
          .getOrderJobSheet({ orderNo: order.orderNo, woNo })
          .pipe(ordersOnly);
        expect(sheet.woNo).toBe(woNo);
        expect(sheet.orderNo).toBe(order.orderNo);
        const [row] = yield* sql<{ printed: Date | null }>`
          SELECT job_sheet_printed_at AS printed FROM works_orders WHERE wo_no = ${woNo}`;
        expect(row!.printed).toBeNull();

        // The plain job sheet and marking it printed stay with production.
        const plain = yield* production.getJobSheet({ woNo }).pipe(ordersOnly, Effect.flip);
        expect(plain).toMatchObject({ _tag: "Forbidden", permission: "production.view" });
        const mark = yield* production.markJobSheetPrinted({ woNo }).pipe(ordersOnly, Effect.flip);
        expect(mark).toMatchObject({ _tag: "Forbidden", permission: "production.edit" });
        const sales = yield* production
          .markJobSheetPrinted({ woNo })
          .pipe(asRoles(["sales"]), Effect.flip);
        expect(sales).toMatchObject({ _tag: "Forbidden", permission: "production.edit" });

        // A job that isn't the order's reads as not found, as no job at all does.
        const other = yield* orderWithJob;
        const notOurs = yield* production
          .getOrderJobSheet({ orderNo: order.orderNo, woNo: other.woNo })
          .pipe(ordersOnly, Effect.flip);
        expect(notOurs._tag).toBe("NotFound");
        const missing = yield* production
          .getOrderJobSheet({ orderNo: order.orderNo, woNo: 999_999_998 })
          .pipe(Effect.flip);
        expect(missing._tag).toBe("NotFound");
      }),
    );

    it.effect("needs orders.view", () =>
      Effect.gen(function* () {
        const { production, order, woNo } = yield* orderWithJob;
        const driver = yield* production
          .getOrderJobSheet({ orderNo: order.orderNo, woNo })
          .pipe(asRoles(["driver"]), Effect.flip);
        expect(driver).toMatchObject({ _tag: "Forbidden", permission: "orders.view" });
      }),
    );
  },
);
