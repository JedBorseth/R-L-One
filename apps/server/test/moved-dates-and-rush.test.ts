import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { as, fixtures, testLayer, zz } from "./support.ts";

/**
 * Moving a promised date (docs/sales.md, "Moved dates"), rush jobs, and telling Production of
 * new ones (docs/notifications.md, "New jobs").
 */

const day = (s: string) => s as IsoDate;

/** Made-up staff who can be told things. */
const staff = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** An order for 100 of a made-up item with a job, due `dueOn`. */
const orderDue = (dueOn: string) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(RlOneRpcs);
    const customerCode = yield* fixtures.customer();
    const machine = yield* fixtures.machine();
    const { specNo } = yield* fixtures.spec(customerCode, { machines: [machine] });
    const { line, order } = yield* client.createOrderFromSpec({
      specNo,
      quantity: 100,
      price: 2,
      dueOn: day(dueOn),
    });
    return { client, customerCode, machine, line, order, woNo: line.worksOrderNo! };
  });

layer(testLayer(RpcHandlers), { timeout: 30_000 })("moved dates, rush and new jobs", (it) => {
  it.effect("keeps the day first promised and counts on-time shipping from it", () =>
    Effect.gen(function* () {
      const { client, customerCode, line, order, woNo } = yield* orderDue("2033-05-02");
      const lineNow = () =>
        client
          .getSalesOrder({ orderNo: order.orderNo })
          .pipe(Effect.map((o) => o.lines.find((l) => l.id === line.id)!));

      // Moved for a reason of ours, twice: the promise is still the first day.
      yield* client.amendOrderLine({
        lineId: line.id,
        dueOn: day("2033-05-09"),
        dueReason: "board",
        note: "ZZ mill down",
      });
      yield* client.rescheduleDeliveries({
        targets: [{ salesOrderLineId: line.id }],
        dueOn: day("2033-05-11"),
        reason: "machine",
      });
      const moved = (yield* lineNow()).dateMove!;
      expect(moved).toMatchObject({
        promisedOn: "2033-05-02",
        dueOn: "2033-05-11",
        reason: "machine",
        note: "",
        customerToldOn: null,
      });
      const [last, first] = (yield* client.getSalesOrder({ orderNo: order.orderNo })).amendments;
      expect([first?.note, last?.note]).toEqual(["Board late · ZZ mill down", "Machine down"]);

      // The job says so too, and the At risk panel until it is made.
      const job = yield* client.getWorksOrder({ woNo });
      expect(job).toMatchObject({ dueOn: "2033-05-11", movableLineId: line.id, dateMove: moved });
      const atRisk = (yield* client.jobsAtRisk({ asOf: day("2033-05-01"), limit: 50 })).moved!;
      expect(atRisk.rows.find((r) => r.woNo === woNo)).toMatchObject({ daysPastPromise: 9 });

      // Production may say the customer knows; saying it twice keeps who said it first.
      const planner = yield* staff(["production"], "ZZ Planner");
      yield* client.recordCustomerTold({ changeId: moved.changeId }).pipe(as(planner));
      yield* client.recordCustomerTold({ changeId: moved.changeId });
      expect((yield* lineNow()).dateMove?.customerToldBy).toBe("ZZ Planner");

      // Shipped on the new date, it is still nine days late.
      yield* (yield* StockLedger).receive({
        type: "production_receipt",
        partId: line.partId,
        quantity: 100,
        unitCost: 1,
        reference: "test stock",
      });
      yield* client.createDespatch({
        customerCode,
        despatchDate: day("2033-05-11"),
        lines: [{ salesOrderLineId: line.id, quantity: 100 }],
      });
      const [shipped] = yield* client.listDespatchHistory({ customerCode });
      expect(shipped).toMatchObject({ dueOn: "2033-05-02", timing: "late", daysLate: 9 });
      expect((yield* lineNow()).dateMove).toBeNull();
    }),
  );

  it.effect("lets Production move a promised date, but only with a reason", () =>
    Effect.gen(function* () {
      const { client, line, order } = yield* orderDue("2033-05-16");
      const planner = yield* staff(["production"], "ZZ Planner");
      const move = { targets: [{ salesOrderLineId: line.id }], dueOn: day("2033-05-23") };
      const refused = yield* client.rescheduleDeliveries(move).pipe(as(planner), Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("why"),
      });
      yield* client.rescheduleDeliveries({ ...move, reason: "capacity" }).pipe(as(planner));
      const saved = yield* client.getSalesOrder({ orderNo: order.orderNo });
      expect(saved.lines[0]?.dateMove).toMatchObject({
        promisedOn: "2033-05-16",
        dueOn: "2033-05-23",
        reason: "capacity",
      });
      // Nobody gains the order line itself by it.
      const amend = yield* client
        .amendOrderLine({ lineId: line.id, dueOn: day("2033-05-30"), dueReason: "capacity" })
        .pipe(as(planner), Effect.flip);
      expect(amend._tag).toBe("Forbidden");
    }),
  );

  it.effect("marks a job's CAD ready with who and when, and stops nothing without it", () =>
    Effect.gen(function* () {
      const { client, machine, woNo } = yield* orderDue("2033-05-20");
      const estimator = yield* staff(["estimating"], "ZZ Estimator");
      const loader = yield* staff(["shopfloor"], "ZZ Loader");
      const planner = yield* staff(["production"], "ZZ Planner");
      // Not marked, it plans as any job does.
      const [step] = (yield* client.getWorksOrder({ woNo })).operations;
      yield* client.planOperation({ operationId: step!.id, plannedOn: day("2033-05-18") });
      const planned = client
        .machineSchedule({ from: day("2033-05-18"), to: day("2033-05-18"), machineCode: machine })
        .pipe(Effect.map((s) => s.operations.find((o) => o.woNo === woNo)!));
      expect((yield* planned).cadReady).toBeNull();

      const refused = yield* client
        .setJobCadReady({ woNo, ready: true })
        .pipe(as(loader), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
      const marked = yield* client.setJobCadReady({ woNo, ready: true }).pipe(as(estimator));
      expect(marked.cadReady).toMatchObject({
        readyBy: "ZZ Estimator",
        readyOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
      expect((yield* planned).cadReady).toMatchObject({ readyBy: "ZZ Estimator" });
      // Marked again, it keeps who said so first.
      const again = yield* client.setJobCadReady({ woNo, ready: true }).pipe(as(planner));
      expect(again.cadReady?.readyBy).toBe("ZZ Estimator");
      // The same box is on a job split off it.
      const split = yield* client.splitWorksOrder({ woNo, quantity: 40 });
      expect(split.cadReady?.readyBy).toBe("ZZ Estimator");
      const off = yield* client.setJobCadReady({ woNo, ready: false }).pipe(as(planner));
      expect(off.cadReady).toBeNull();
    }),
  );

  it.effect("takes the customer's own new date as the promise", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, line, order } = yield* orderDue("2033-06-01");
      const promise = Effect.gen(function* () {
        const [row] = yield* sql<{ promised: string | null }>`
          SELECT promised_on::text AS promised FROM sales_order_lines WHERE id = ${line.id}
        `;
        return row!.promised;
      });
      const move = (dueOn: string, reason: "customer" | "capacity") =>
        client.amendOrderLine({ lineId: line.id, dueOn: day(dueOn), dueReason: reason });
      yield* move("2033-06-08", "capacity");
      expect(yield* promise).toBe("2033-06-01");
      // Back on the promise: nothing is moved any more.
      yield* move("2033-06-01", "capacity");
      expect(yield* promise).toBeNull();
      // Sooner than promised is a promise of its own.
      yield* move("2033-05-30", "capacity");
      expect(yield* promise).toBeNull();
      yield* move("2033-06-08", "capacity");
      expect(yield* promise).toBe("2033-05-30");
      yield* move("2033-06-15", "customer");
      expect(yield* promise).toBeNull();
      const { lines } = yield* client.getSalesOrder({ orderNo: order.orderNo });
      expect(lines[0]?.dateMove).toBeNull();
    }),
  );

  it.effect("moves a call-off apart from its line, and a changed schedule is a new promise", () =>
    Effect.gen(function* () {
      const { client, line, order, woNo } = yield* orderDue("2033-07-01");
      const { callOffs } = yield* client.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: day("2033-07-01"), quantity: 40 },
          { dueOn: day("2033-07-20"), quantity: 60 },
        ],
      });
      const [first, second] = callOffs;
      yield* client.rescheduleDeliveries({
        targets: [{ salesOrderLineId: line.id, callOffId: first!.id }],
        dueOn: day("2033-07-05"),
        reason: "tooling",
        note: "ZZ die at the maker",
        customerTold: true,
      });
      const lineNow = client
        .getSalesOrder({ orderNo: order.orderNo })
        .pipe(Effect.map((o) => o.lines[0]!));
      expect((yield* lineNow).dateMove).toMatchObject({
        promisedOn: "2033-07-01",
        dueOn: "2033-07-05",
        reason: "tooling",
        note: "ZZ die at the maker",
        customerToldOn: expect.any(String),
      });
      // One new date can't move a job whose call-offs have dates of their own.
      expect((yield* client.getWorksOrder({ woNo })).movableLineId).toBeNull();

      yield* client.setCallOffs({
        lineId: line.id,
        callOffs: [
          { id: first!.id, dueOn: day("2033-07-08"), quantity: 40 },
          { id: second!.id, dueOn: day("2033-07-20"), quantity: 60 },
        ],
      });
      expect((yield* lineNow).dateMove).toBeNull();
    }),
  );

  it.effect("marks a job rush through its order line, everywhere the job shows", () =>
    Effect.gen(function* () {
      const { client, machine, line, order, woNo } = yield* orderDue("2033-08-01");
      const rushOf = Effect.gen(function* () {
        const { lines } = yield* client.getSalesOrder({ orderNo: order.orderNo });
        const job = yield* client.getWorksOrder({ woNo });
        const sheet = yield* client.getJobSheet({ woNo });
        const floor = yield* client.floorJob({ machineCode: machine, woNo });
        return [lines[0]?.rush, job.rush, sheet.rush, floor.rush];
      });
      expect(yield* rushOf).toEqual([false, false, false, false]);
      yield* client.updateWorksOrder({ woNo, rush: true });
      expect(yield* rushOf).toEqual([true, true, true, true]);
      yield* client.updateOrderLine({ lineId: line.id, rush: false });
      expect(yield* rushOf).toEqual([false, false, false, false]);
    }),
  );

  it.effect("tells Production staff of a new job, but not whoever raised it", () =>
    Effect.gen(function* () {
      const planner = yield* staff(["production"], "ZZ Planner");
      const seller = yield* staff(["sales"], "ZZ Seller");
      const { client, line, woNo } = yield* orderDue("2033-09-01");
      // Other test files raise jobs at the same time, and the planner is told of those too.
      const newJobs = (user: typeof planner) =>
        client.listNotifications({}).pipe(
          as(user),
          Effect.map((page) => page.notifications.filter((n) => n.kind === "newJob")),
        );
      const told = yield* newJobs(planner);
      expect(told.find((n) => n.recordKey === String(woNo))).toMatchObject({
        recordKind: "job",
        recordKey: String(woNo),
        path: `/production/${woNo}`,
        excerpt: expect.stringMatching(/^100 of .*, due Sep 1$/),
      });
      expect(yield* newJobs(seller)).toEqual([]);

      const own = yield* client
        .createStockWorksOrder({ partId: line.partId, quantity: 50, dueOn: day("2033-09-02") })
        .pipe(as(planner));
      const after = (yield* newJobs(planner)).map((n) => n.recordKey);
      expect(after).toContain(String(woNo));
      expect(after).not.toContain(String(own.woNo));
    }),
  );
});
