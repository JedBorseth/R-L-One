import { expect, layer } from "@effect/vitest";
import { BriefRpcs, type IsoDate, ProductionRpcs, SalesOrderRpcs, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { BriefHandlers } from "../src/brief/handlers.ts";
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

layer(testLayer(Layer.mergeAll(SalesOrderHandlers, ProductionHandlers, BriefHandlers)))(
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
          nextStarted: false,
          hasRoute: true,
          boughtToSize: false,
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
        expect(moved).toMatchObject({ nextMachineCode: m2, nextStarted: true, madeQty: 200 });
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
        const sales = yield* production
          .markJobSheetPrinted({ woNo })
          .pipe(asRoles(["sales"]), Effect.flip);
        expect(sales).toMatchObject({ _tag: "Forbidden", permission: "production.edit" });

        // A job that isn't the order's reads as not found.
        const other = yield* orderWithJob;
        const notOurs = yield* production
          .getOrderJobSheet({ orderNo: order.orderNo, woNo: other.woNo })
          .pipe(ordersOnly, Effect.flip);
        expect(notOurs._tag).toBe("NotFound");
      }),
    );

    it.effect("says when a job's board is expected after its order line is due", () =>
      Effect.gen(function* () {
        const { sql, production, order, woNo } = yield* orderWithJob;
        const supplierCode = yield* fixtures.supplier();
        const { partId } = yield* fixtures.boardPart();
        const [po] = yield* sql<{ poNo: number }>`
          INSERT INTO purchase_orders (po_no, type, category, supplier_code)
          VALUES (next_number('purchase'), 'board', 'raw_material', ${supplierCode})
          RETURNING po_no AS "poNo"`;
        const boardAfterLineDue = (dueOn: string) =>
          Effect.gen(function* () {
            yield* sql`DELETE FROM purchase_order_lines WHERE po_no = ${po!.poNo}`;
            yield* sql`
              INSERT INTO purchase_order_lines (po_no, line_no, part_id, description, quantity,
                                                works_order_no, due_on)
              VALUES (${po!.poNo}, 1, ${partId}, 'ZZ board', 100, ${woNo}, '2033-12-01'),
                     (${po!.poNo}, 2, ${partId}, 'ZZ board', 50, ${woNo}, ${dueOn})`;
            const [job] = yield* production.listOrderLineJobs({
              orderNo: order.orderNo,
              asOf: day("2033-11-01"),
            });
            return job!.boardAfterLineDue;
          });
        // The line is due 12/24/33: the last of the board counts, not the first.
        expect(yield* boardAfterLineDue("2033-12-24")).toBeNull();
        expect(yield* boardAfterLineDue("2033-12-28")).toBe("2033-12-28");
      }),
    );

    it.effect(
      "says when a job is planned past its due date, on the order, the job and At risk",
      () =>
        Effect.gen(function* () {
          const { sql, production, order, woNo, m1, m2 } = yield* orderWithJob;
          const brief = yield* RpcTest.makeClient(BriefRpcs);
          const asOf = day("2033-12-01");
          const seen = Effect.gen(function* () {
            const [job] = yield* production.listOrderLineJobs({ orderNo: order.orderNo, asOf });
            const { willBeLate } = yield* brief.jobsAtRisk({ asOf });
            return {
              order: job!.lateFinish,
              job: (yield* production.getWorksOrder({ woNo })).lateFinish,
              atRisk: willBeLate.rows.some((r) => r.woNo === woNo),
            };
          });
          const plan = (machine: string, on: string) => sql`
          UPDATE job_operations SET planned_on = ${on}::date
          WHERE wo_no = ${woNo} AND machine_code = ${machine}`;
          yield* plan(m1, "2033-12-22");
          yield* plan(m2, "2033-12-24");
          // Finishing on the day it is due is in time.
          expect(yield* seen).toEqual({ order: null, job: null, atRisk: false });

          yield* plan(m1, "2033-12-27");
          yield* plan(m2, "2033-12-28");
          yield* sql`UPDATE machines SET description = 'ZZ Gluer' WHERE code = ${m2}`;
          const late = { on: "2033-12-28", machineCode: m2, machineName: "ZZ Gluer" };
          expect(yield* seen).toEqual({ order: late, job: late, atRisk: true });

          yield* sql`UPDATE job_operations SET completed_at = now() WHERE wo_no = ${woNo}`;
          expect(yield* seen).toEqual({ order: null, job: null, atRisk: false });
        }),
    );

    it.effect("says when a job is due on a day it can't be planned to finish on", () =>
      Effect.gen(function* () {
        const { sql, production, order, woNo, m1, m2 } = yield* orderWithJob;
        yield* sql`UPDATE machines SET description = 'ZZ Gluer' WHERE code = ${m2}`;
        const { operations } = yield* production.getWorksOrder({ woNo });
        const last = operations.find((o) => o.machineCode === m2)!;
        /** What the order says of a due date, and whether planning takes the last step on it. */
        const due = (dueOn: string) =>
          Effect.gen(function* () {
            yield* sql`UPDATE works_orders SET due_on = ${dueOn}::date WHERE wo_no = ${woNo}`;
            const [job] = yield* production.listOrderLineJobs({
              orderNo: order.orderNo,
              asOf: day("2033-11-01"),
            });
            const planned = yield* production.planOperation({
              operationId: last.id,
              plannedOn: day(dueOn),
            });
            return {
              closed: job!.dueClosed,
              machine: job!.dueClosedMachine ?? null,
              planned: planned.find((o) => o.id === last.id)!.plannedOn === dueOn,
            };
          });
        const open = { closed: null, machine: null, planned: true };
        const mark = (machine: string, on: string, hours: number, dayClass: string) => sql`
          INSERT INTO calendar_days (machine_code, day, hours, catch_up, day_class)
          VALUES (${machine}, ${on}::date, ${hours}, ${dayClass === "catch_up"}, ${dayClass})`;

        // A Tuesday, then a Saturday: nobody marked it closed, the working week has no hours.
        expect(yield* due("2033-12-20")).toEqual(open);
        expect(yield* due("2033-12-24")).toEqual({
          closed: "closed",
          machine: null,
          planned: false,
        });
        // Mondays are for catching up: planned by hand, so not closed.
        expect(yield* due("2033-12-19")).toEqual(open);

        // A holiday kept on the machines, not on the plant: the one the job finishes on counts.
        yield* mark(m1, "2033-12-21", 0, "holiday");
        expect(yield* due("2033-12-21")).toEqual(open);
        yield* mark(m2, "2033-12-21", 0, "holiday");
        expect(yield* due("2033-12-21")).toEqual({
          closed: "holiday",
          machine: "ZZ Gluer",
          planned: false,
        });
        yield* mark(m2, "2033-12-22", 0, "closed");
        expect(yield* due("2033-12-22")).toMatchObject({ closed: "closed", machine: "ZZ Gluer" });
        // Overtime on a Saturday opens it.
        yield* mark(m2, "2033-12-24", 8, "catch_up");
        expect(yield* due("2033-12-24")).toEqual(open);
      }),
    );

    it.effect("marks a stack of job sheets printed in one go, and says which it could not", () =>
      Effect.gen(function* () {
        const { sql, production, woNo } = yield* orderWithJob;
        const other = yield* orderWithJob;
        const cancelled = yield* orderWithJob;
        yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${cancelled.woNo}`;
        const { refused } = yield* production.markJobSheetsPrinted({
          woNos: [woNo, cancelled.woNo, other.woNo],
        });
        expect(refused).toEqual([{ woNo: cancelled.woNo, message: "it is cancelled" }]);
        for (const printed of [woNo, other.woNo]) {
          const job = yield* production.getWorksOrder({ woNo: printed });
          expect(job.jobSheetPrintedAt).not.toBeNull();
        }
      }),
    );

    it.effect("says when a job's order line has shipped in full, a split job's too", () =>
      Effect.gen(function* () {
        const { sql, production, order, line, woNo } = yield* orderWithJob;
        const split = yield* production.splitWorksOrder({ woNo, quantity: 200 });
        const shipped = Effect.map(
          production.listOrderLineJobs({ orderNo: order.orderNo, asOf: day("2033-11-01") }),
          (jobs) => jobs.map((j) => j.orderShipped),
        );
        expect(split).toBeDefined();
        expect(yield* shipped).toEqual([false, false]);
        const planned = Effect.map(production.unplannedOperations(), (steps) =>
          steps.filter((s) => s.woNo === woNo).map((s) => s.orderShipped),
        );
        yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${woNo}`;
        expect(yield* planned).toEqual([false, false]);
        yield* sql`UPDATE sales_order_lines SET despatched_qty = 500 WHERE id = ${line.id}`;
        expect(yield* shipped).toEqual([true, true]);
        // Nothing left to make: the planning board has no place for them.
        expect(yield* planned).toEqual([]);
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
