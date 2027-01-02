import { expect } from "@effect/vitest";
import { StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { newOrder, purchaseOrder } from "./records.ts";
import {
  as,
  asRoles,
  type Columns,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  suite,
  testUser,
  update,
} from "./support.ts";

/** Someone who may see sales orders and nothing else: no production permission at all. */
const ordersOnly = as(new StaffUser({ ...testUser, roles: [], permissions: ["orders.view"] }));

/** An order for 500 of a spec routed over two fresh machines, so the line has a job. */
const orderWithJob = Effect.gen(function* () {
  const made = yield* newOrder({ quantity: 500, dueOn: day("2033-12-24") });
  yield* update("machines", { code: made.m1 }, { description: "ZZ Jumbo" });
  yield* update("machines", { code: made.m2 }, { description: "ZZ Gluer" });
  return made;
});

const jobsOf = (orderNo: number, asOf = day("2033-12-01")) =>
  rpc.listOrderLineJobs({ orderNo, asOf });
const setStep = (woNo: number, machineCode: string, columns: Columns) =>
  update("job_operations", { woNo, machineCode }, columns);

suite("jobs seen from a sales order", (it) => {
  it("lists each line's job with where it is, what is made and its sheet", function* () {
    const { orderNo, lineId, woNo, m1, m2 } = yield* orderWithJob;
    const [job] = yield* jobsOf(orderNo);
    expect(job).toMatchObject({
      woNo,
      salesOrderLineId: lineId,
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
    yield* setStep(woNo, m1, { completedAt: new Date(), bookedQty: 500 });
    yield* setStep(woNo, m2, { bookedQty: 200 });
    yield* rpc.markJobSheetPrinted({ woNo });
    const [moved] = yield* jobsOf(orderNo);
    expect(moved).toMatchObject({ nextMachineCode: m2, nextStarted: true, madeQty: 200 });
    expect(moved!.jobSheetPrintedAt).not.toBeNull();

    // Another order's lines have none of these jobs.
    const other = yield* orderWithJob;
    expect(yield* jobsOf(other.orderNo)).toMatchObject([{ woNo: other.woNo }]);
  });

  it("shows the job sheet to anyone who can see the order, and records nothing", function* () {
    const { orderNo, woNo } = yield* orderWithJob;

    expect(yield* jobsOf(orderNo).pipe(ordersOnly)).toMatchObject([{ woNo }]);
    const sheet = yield* rpc.getOrderJobSheet({ orderNo, woNo }).pipe(ordersOnly);
    expect(sheet).toMatchObject({ woNo, orderNo });
    expect((yield* rpc.getWorksOrder({ woNo })).jobSheetPrintedAt).toBeNull();

    // The plain job sheet and marking it printed stay with production.
    yield* rpc
      .getJobSheet({ woNo })
      .pipe(ordersOnly, refusedAs("Forbidden", { permission: "production.view" }));
    yield* rpc
      .markJobSheetPrinted({ woNo })
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "production.edit" }));

    // A job that isn't the order's reads as not found.
    const other = yield* orderWithJob;
    yield* rpc
      .getOrderJobSheet({ orderNo, woNo: other.woNo })
      .pipe(ordersOnly, refusedAs("NotFound"));
  });

  it("says when a job's board is expected after its order line is due", function* () {
    const { orderNo, woNo: worksOrderNo } = yield* orderWithJob;
    const { partId } = yield* fixtures.boardPart();
    const board = { partId, quantity: 100, worksOrderNo };
    const { lineIds } = yield* purchaseOrder(yield* fixtures.supplier(), [
      { ...board, dueOn: "2033-12-01" },
      board,
    ]);
    const boardAfterLineDue = (dueOn: string) =>
      Effect.gen(function* () {
        yield* update("purchase_order_lines", { id: lineIds[1] }, { dueOn });
        const [job] = yield* jobsOf(orderNo, day("2033-11-01"));
        return job!.boardAfterLineDue;
      });
    // The line is due 12/24/33: the last of the board counts, not the first.
    expect(yield* boardAfterLineDue("2033-12-24")).toBeNull();
    expect(yield* boardAfterLineDue("2033-12-28")).toBe("2033-12-28");
  });

  it("says when a job is planned past its due date, on the order, the job and At risk", function* () {
    const { orderNo, woNo, m1, m2 } = yield* orderWithJob;
    const asOf = day("2033-12-01");
    const seen = Effect.gen(function* () {
      const [job] = yield* jobsOf(orderNo, asOf);
      const { willBeLate } = yield* rpc.jobsAtRisk({ asOf });
      return {
        order: job!.lateFinish,
        job: (yield* rpc.getWorksOrder({ woNo })).lateFinish,
        atRisk: willBeLate.rows.some((r) => r.woNo === woNo),
      };
    });
    yield* setStep(woNo, m1, { plannedOn: "2033-12-22" });
    yield* setStep(woNo, m2, { plannedOn: "2033-12-24" });
    // Finishing on the day it is due is in time.
    expect(yield* seen).toEqual({ order: null, job: null, atRisk: false });

    yield* setStep(woNo, m1, { plannedOn: "2033-12-27" });
    yield* setStep(woNo, m2, { plannedOn: "2033-12-28" });
    const late = { on: "2033-12-28", machineCode: m2, machineName: "ZZ Gluer" };
    expect(yield* seen).toEqual({ order: late, job: late, atRisk: true });

    yield* update("job_operations", { woNo }, { completedAt: new Date() });
    expect(yield* seen).toEqual({ order: null, job: null, atRisk: false });
  });

  it("says when a job is due on a day it can't be planned to finish on", function* () {
    const { orderNo, woNo, m1, m2 } = yield* orderWithJob;
    const { operations } = yield* rpc.getWorksOrder({ woNo });
    const last = operations.find((o) => o.machineCode === m2)!;
    /** What the order says of a due date, and whether planning takes the last step on it. */
    const due = (dueOn: string) =>
      Effect.gen(function* () {
        yield* update("works_orders", { woNo }, { dueOn });
        const [job] = yield* jobsOf(orderNo, day("2033-11-01"));
        const planned = yield* rpc.planOperation({ operationId: last.id, plannedOn: day(dueOn) });
        return {
          closed: job!.dueClosed,
          machine: job!.dueClosedMachine ?? null,
          planned: planned.find((o) => o.id === last.id)!.plannedOn === dueOn,
        };
      });
    const open = { closed: null, machine: null, planned: true };
    const mark = (machineCode: string, on: string, hours: number, dayClass: string) => {
      const catchUp = dayClass === "catch_up";
      return insert("calendar_days", { machineCode, day: on, hours, catchUp, dayClass });
    };

    // A Tuesday, then a Saturday: nobody marked it closed, the working week has no hours.
    expect(yield* due("2033-12-20")).toEqual(open);
    expect(yield* due("2033-12-24")).toEqual({ closed: "closed", machine: null, planned: false });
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
  });

  it("marks a stack of job sheets printed in one go, and says which it could not", function* () {
    const { woNo } = yield* orderWithJob;
    const other = yield* orderWithJob;
    const cancelled = yield* orderWithJob;
    yield* update("works_orders", { woNo: cancelled.woNo }, { status: "cancelled" });
    const { refused } = yield* rpc.markJobSheetsPrinted({
      woNos: [woNo, cancelled.woNo, other.woNo],
    });
    expect(refused).toEqual([{ woNo: cancelled.woNo, message: "it is cancelled" }]);
    for (const printed of [woNo, other.woNo]) {
      const job = yield* rpc.getWorksOrder({ woNo: printed });
      expect(job.jobSheetPrintedAt).not.toBeNull();
    }
  });

  it("says when a job's order line has shipped in full, a split job's too", function* () {
    const { orderNo, lineId, woNo } = yield* orderWithJob;
    const split = yield* rpc.splitWorksOrder({ woNo, quantity: 200 });
    const shipped = Effect.map(jobsOf(orderNo), (jobs) => jobs.map((j) => j.orderShipped));
    expect(split).toBeDefined();
    expect(yield* shipped).toEqual([false, false]);
    const planned = Effect.map(rpc.unplannedOperations(), (steps) =>
      steps.filter((s) => s.woNo === woNo).map((s) => s.orderShipped),
    );
    yield* update("job_operations", { woNo }, { plannedOn: null });
    expect(yield* planned).toEqual([false, false]);
    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 500 });
    expect(yield* shipped).toEqual([true, true]);
    // Nothing left to make: the planning board has no place for them.
    expect(yield* planned).toEqual([]);
  });

  it("needs orders.view", function* () {
    const { orderNo, woNo } = yield* orderWithJob;
    yield* rpc
      .getOrderJobSheet({ orderNo, woNo })
      .pipe(asRoles(["driver"]), refusedAs("Forbidden", { permission: "orders.view" }));
  });
});
