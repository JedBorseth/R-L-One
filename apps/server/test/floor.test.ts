import { expect, layer } from "@effect/vitest";
import {
  Authentication,
  BOOKED_TIME,
  businessDate,
  CurrentUser,
  FloorRpcs,
  type IsoDate,
  OutworkRpcs,
  ProductionReportRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  plantInstant,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { FloorHandlers } from "../src/floor/handlers.ts";
import { countedUntil, overBookedText } from "../src/floor/TimerService.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionReportHandlers } from "../src/production/reportHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Shop-floor timers from the owner's go-live questionnaire (2026-12-14): tablets at the
 * machines (P2), live setup, run and downtime timers (P3), operators on their own account
 * (X3). A stopped timer is an ordinary booking, so the booking rules (P4, P5, P8) apply.
 */

const today = businessDate();
const daysFrom = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as IsoDate;
};

/** A stock job for 1000 over two machines (m1, then m2), and an operator. */
const newJob = (
  options: { board?: boolean; machines?: readonly [string, string]; quantity?: number } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const production = yield* RpcTest.makeClient(ProductionRpcs);
    const floor = yield* RpcTest.makeClient(FloorRpcs);
    const customerCode = yield* fixtures.customer();
    const [m1, m2] = options.machines ?? [yield* fixtures.machine(), yield* fixtures.machine()];
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const board = yield* fixtures.boardPart();
    if (options.board) {
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${board.partId}
        WHERE id = ${spec.specVersionId}
      `;
    }
    const job = yield* production.createStockWorksOrder({
      partId,
      quantity: options.quantity ?? 1000,
      dueOn: "2033-03-03" as IsoDate,
    });
    const op = (code: string) => job.operations.find((o) => o.machineCode === code)!.id;
    const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
    const reload = () => production.getWorksOrder({ woNo: job.woNo });
    /** Pretend a timer started `minutes` ago. */
    const backdate = (timerId: number, minutes: number) =>
      floor.updateTimer({
        timerId,
        startedAt: new Date(Date.now() - minutes * 60_000),
        // The clocks before it on the machine ran a moment ago: these lie over them.
        overBooked: true,
      });
    /**
     * The hours booked on a step. Run after midnight, a clock started an hour ago is booked in
     * two parts, so a test adds them up rather than reading one booking.
     */
    const hoursOn = (operationId: number) =>
      reload().pipe(
        Effect.map((w) => {
          const { setupHours, runHours, downHours } = w.operations.find(
            (o) => o.id === operationId,
          )!;
          return { setupHours, runHours, downHours };
        }),
      );
    return {
      sql,
      production,
      floor,
      woNo: job.woNo,
      m1,
      m2,
      op,
      operatorCode,
      board,
      reload,
      backdate,
      hoursOn,
    };
  }).pipe(Effect.orDie);

const about = (hours: number) => expect.closeTo(hours, 1);

/** Hours of a clock that started `minutes` ago and stopped now that fall on today. */
const todaysShare = (minutes: number) =>
  Math.min(minutes, (Date.now() - plantInstant(`${businessDate()}T00:00`)!.getTime()) / 60_000) /
  60;

const plan = (operationId: number, day: string, sequence: number | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE job_operations SET planned_on = ${day}::date, sequence_on_day = ${sequence}
      WHERE id = ${operationId}
    `;
  }).pipe(Effect.orDie);

const newStaff = () => {
  const code = zz("U").toLowerCase();
  return staffUserWithRoles({ id: code, email: `${code}@rlpackaging.ca`, name: "ZZ Operator" }, [
    "shopfloor",
  ]);
};

/** The floor client signed in as another member of staff. */
const floorAs = (user: ReturnType<typeof newStaff>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${user.id}, ${user.name}, ${user.email}, true)
    `.pipe(Effect.orDie);
    return yield* RpcTest.makeClient(FloorRpcs).pipe(
      Effect.provideService(Authentication, (effect) =>
        Effect.provideService(effect, CurrentUser, user),
      ),
    );
  });

layer(
  testLayer(
    Layer.mergeAll(
      FloorHandlers,
      OutworkHandlers,
      ProductionHandlers,
      ProductionReportHandlers,
      PurchasingHandlers,
    ),
  ),
)("shop floor", (it) => {
  it.effect("lists a machine's work for today in run order, what is behind first", () =>
    Effect.gen(function* () {
      const a = yield* newJob();
      const machines = [a.m1, a.m2] as const;
      const b = yield* newJob({ machines });
      const c = yield* newJob({ machines });
      const d = yield* newJob({ machines });
      const e = yield* newJob({ machines });
      yield* plan(a.op(a.m1), today, 2);
      yield* plan(b.op(a.m1), today, 1);
      yield* plan(c.op(a.m1), daysFrom(today, -3), 5);
      yield* plan(d.op(a.m1), daysFrom(today, 1), 1);
      yield* plan(e.op(a.m1), today, 3);
      const f = yield* newJob({ machines });
      const g = yield* newJob({ machines });
      yield* plan(f.op(a.m1), daysFrom(today, 14), null);
      yield* plan(g.op(a.m1), daysFrom(today, 15), null);
      yield* e.production.completeOperation({ operationId: e.op(a.m1) });

      const machine = yield* a.floor.floorMachine({ machineCode: a.m1 });
      expect(machine.today).toBe(today);
      expect(machine.timer).toBeNull();
      expect(machine.jobs.map((j) => j.woNo)).toEqual([c.woNo, b.woNo, a.woNo]);
      // Two weeks ahead, so the operator can get ready for what is next.
      expect(machine.upcoming.map((j) => j.woNo)).toEqual([d.woNo, f.woNo]);
      expect(machine.jobs[0]).toMatchObject({
        plannedQty: 1000,
        remainingQty: 1000,
        lastOperation: false,
        boardMissing: false,
        kitJob: false,
      });
      const missing = yield* a.floor.floorMachine({ machineCode: "ZZNONE" }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("lists a job whose order has shipped in full after the rest of the day's", () =>
    Effect.gen(function* () {
      const a = yield* newJob();
      const b = yield* newJob({ machines: [a.m1, a.m2] });
      yield* plan(a.op(a.m1), today, 1);
      yield* plan(b.op(a.m1), today, 2);
      const orderNo = 9_000_000 + a.woNo;
      yield* a.sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        SELECT ${orderNo}, p.customer_code, 'ZZPO-SHIPPED'
        FROM works_orders w JOIN parts p ON p.id = w.part_id WHERE w.wo_no = ${a.woNo}
      `.pipe(Effect.orDie);
      yield* a.sql`
        WITH line AS (
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         price_unit_code, due_on)
          SELECT ${orderNo}, 1, w.part_id, 'sales_and_works', 1000, 1, 'EAC', '2033-03-03'::date
          FROM works_orders w WHERE w.wo_no = ${a.woNo}
          RETURNING id)
        UPDATE works_orders SET sales_order_line_id = (SELECT id FROM line) WHERE wo_no = ${a.woNo}
      `.pipe(Effect.orDie);
      const listed = a.floor
        .floorMachine({ machineCode: a.m1 })
        .pipe(Effect.map((m) => m.jobs.map((j) => [j.woNo, j.shippedInFull])));
      expect(yield* listed).toEqual([
        [a.woNo, false],
        [b.woNo, false],
      ]);
      yield* a.sql`
        UPDATE sales_order_lines SET status = 'complete', despatched_qty = 1000
        WHERE order_no = ${orderNo}
      `.pipe(Effect.orDie);
      expect(yield* listed).toEqual([
        [b.woNo, false],
        [a.woNo, true],
      ]);
    }),
  );

  it.effect("books what a clock left running really ran, and the next one starts now", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, backdate, hoursOn } = yield* newJob();
      const setup = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "setup",
        operatorCode,
      });
      yield* backdate(setup.id, 380);
      const { next } = yield* floor.stopTimer({
        timerId: setup.id,
        workedMinutes: 45,
        next: { kind: "run" },
      });
      expect(yield* hoursOn(op(m1))).toMatchObject({ setupHours: about(0.75), runHours: 0 });
      // The hours it stood are nobody's: neither setup nor run.
      expect(next!.elapsedSeconds).toBeLessThan(30);
      // Never more than the clock counted.
      yield* backdate(next!.id, 30);
      yield* floor.stopTimer({ timerId: next!.id, goodQty: 100, workedMinutes: 600 });
      expect(yield* hoursOn(op(m1))).toMatchObject({ runHours: about(0.5) });
    }),
  );

  it("counts the time that was really worked past the pauses in it", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 8, minute));
    const pauses = [
      { startedAt: at(20), endedAt: at(35) },
      { startedAt: at(60), endedAt: null },
    ];
    expect(countedUntil(at(0), pauses, 10 * 60, at(90))).toEqual(at(10));
    expect(countedUntil(at(0), pauses, 30 * 60, at(90))).toEqual(at(45));
    expect(countedUntil(at(0), pauses, 500 * 60, at(90))).toEqual(at(90));
  });

  it.effect("hands a running clock to the next operator, each booked for their own time", () =>
    Effect.gen(function* () {
      const job = yield* newJob();
      const { floor, m1, operatorCode, backdate, reload } = job;
      const night = yield* fixtures.referenceCode("operator", zz("OP"));
      const run = yield* floor.startTimer({
        machineCode: m1,
        operationId: job.op(m1),
        kind: "run",
        operatorCode,
      });
      yield* backdate(run.id, 60);
      const handed = yield* floor.stopTimer({
        timerId: run.id,
        goodQty: 0,
        next: { kind: "run", operatorCode: night },
      });
      expect(handed.next).toMatchObject({ kind: "run", operatorCode: night });
      expect(handed.next!.startedAt).toEqual(handed.timer.stoppedAt);
      yield* backdate(handed.next!.id, 30);
      yield* floor.stopTimer({ timerId: handed.next!.id, goodQty: 400 });
      const { bookings } = yield* reload();
      const of = (code: string) => {
        const theirs = bookings.filter((b) => b.operatorCode === code);
        const sum = (key: "goodQty" | "runHours") => theirs.reduce((n, b) => n + b[key], 0);
        return { goodQty: sum("goodQty"), runHours: sum("runHours") };
      };
      expect(of(operatorCode)).toEqual({ goodQty: 0, runHours: about(1) });
      expect(of(night)).toEqual({ goodQty: 400, runHours: about(0.5) });

      // Somebody on their own account takes a machine over as themselves only.
      const second = yield* floor.startTimer({
        machineCode: m1,
        operationId: job.op(m1),
        kind: "run",
        operatorCode,
      });
      const mine = yield* fixtures.referenceCode("operator", zz("OP"));
      const own = yield* floorAs(newStaff());
      yield* own.linkMyOperator({ operatorCode: mine });
      const refused = yield* own
        .stopTimer({
          timerId: second.id,
          goodQty: 0,
          next: { kind: "run", operatorCode: night },
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      const taken = yield* own.stopTimer({
        timerId: second.id,
        goodQty: 0,
        next: { kind: "run", operatorCode: mine },
      });
      expect(taken.next).toMatchObject({ operatorCode: mine });
    }),
  );

  it.effect("finds a scanned job on the machine, planned today or not, and says why not", () =>
    Effect.gen(function* () {
      const { floor, production, woNo, m1, m2, op } = yield* newJob();
      const other = yield* fixtures.machine();
      const found = yield* floor.floorJob({ machineCode: m2, woNo });
      expect(found).toMatchObject({
        operationId: op(m2),
        // Planned on its suggested day, the working day before the job is due.
        plannedOn: "2033-03-02",
        previousMachineCode: m1,
        lastOperation: true,
      });
      const elsewhere = yield* floor.floorJob({ machineCode: other, woNo }).pipe(Effect.flip);
      expect(elsewhere).toMatchObject({
        _tag: "InvalidState",
        message: `job ${woNo} does not run on ${other}; it is routed to ${m1}, ${m2}`,
      });
      yield* production.completeOperation({ operationId: op(m1) });
      const finished = yield* floor.floorJob({ machineCode: m1, woNo }).pipe(Effect.flip);
      expect(finished).toMatchObject({ message: `job ${woNo} is finished on ${m1}` });
      const unknown = yield* floor.floorJob({ machineCode: m1, woNo: 999 }).pipe(Effect.flip);
      expect(unknown._tag).toBe("NotFound");
    }),
  );

  it.effect("times setup, run and downtime, and books each through the booking rules", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, reload, backdate } = yield* newJob();
      const setup = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "setup",
        operatorCode,
      });
      expect(setup).toMatchObject({ kind: "setup", operatorCode, stoppedAt: null });
      yield* backdate(setup.id, 30);

      // Another tablet on the machine sees it running, with the clock where it is.
      const seen = yield* floor.floorMachine({ machineCode: m1 });
      expect(seen.timer?.id).toBe(setup.id);
      expect(seen.timer!.elapsedSeconds).toBeGreaterThan(1795);
      expect(seen.timedJob?.operationId).toBe(op(m1));

      // Setup to run without a gap; the setup is booked.
      const toRun = yield* floor.stopTimer({ timerId: setup.id, next: { kind: "run" } });
      expect(toRun.booking).toMatchObject({
        runHours: 0,
        goodQty: 0,
        operatorCode,
      });
      expect(toRun.timer.bookingId).toBe(toRun.booking!.id);
      expect(toRun.next).toMatchObject({ kind: "run", operatorCode });
      expect(toRun.next!.startedAt).toEqual(toRun.timer.stoppedAt);
      yield* backdate(toRun.next!.id, 60);

      // A run needs its quantity, even 0.
      const noQty = yield* floor.stopTimer({ timerId: toRun.next!.id }).pipe(Effect.flip);
      expect(noQty).toMatchObject({
        _tag: "ValidationFailed",
        message: "enter the good quantity (0 if there is none)",
      });
      const toDown = yield* floor.stopTimer({
        timerId: toRun.next!.id,
        goodQty: 400,
        scrapQty: 12,
        wasteReasonCode: "SETUP",
        next: { kind: "down", downtimeReasonCode: "FORKLIFT" },
      });
      expect(toDown.booking).toMatchObject({
        goodQty: 400,
        scrapQty: 12,
        wasteReasonCode: "SETUP",
      });
      expect(toDown.next).toMatchObject({
        kind: "down",
        downtimeReason: "Waiting for forklift",
      });
      yield* backdate(toDown.next!.id, 15);
      const down = yield* floor.stopTimer({ timerId: toDown.next!.id });
      expect(down.booking).toMatchObject({ downtimeReasonCode: "FORKLIFT" });
      expect(down.next).toBeNull();

      const job = yield* reload();
      expect(job.status).toBe("in_progress");
      expect(job.operations[0]).toMatchObject({
        bookedQty: 400,
        scrappedQty: 12,
        setupHours: about(0.5),
        runHours: about(1),
        downHours: about(0.25),
        completedAt: null,
      });
      expect((yield* floor.floorMachine({ machineCode: m1 })).timer).toBeNull();
    }),
  );

  it.effect("runs one timer per machine and starts nothing that could not be booked", () =>
    Effect.gen(function* () {
      const { floor, production, woNo, m1, m2, op, operatorCode, board } = yield* newJob({
        board: true,
      });
      const start = (machineCode: string, operationId: number) =>
        floor.startTimer({ machineCode, operationId, kind: "run", operatorCode });
      expect((yield* floor.floorJob({ machineCode: m1, woNo })).boardMissing).toBe(true);
      const noBoard = yield* start(m1, op(m1)).pipe(Effect.flip);
      expect(noBoard).toMatchObject({ _tag: "InvalidState" });
      expect(noBoard).toHaveProperty("message", expect.stringContaining("board has not been"));

      const pallet = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 600,
        unitCost: 3.22,
        reference: "test board",
      });
      yield* production.issueMaterial({ woNo, palletId: pallet, quantity: 500 });
      const wrong = yield* start(m2, op(m1)).pipe(Effect.flip);
      expect(wrong).toMatchObject({ message: `that step runs on ${m1}, not ${m2}` });

      const both = yield* Effect.all(
        [start(m1, op(m1)).pipe(Effect.result), start(m1, op(m1)).pipe(Effect.result)],
        { concurrency: "unbounded" },
      );
      expect(both.filter((r) => r._tag === "Success")).toHaveLength(1);
      const failed = both.find((r) => r._tag === "Failure")!;
      expect(failed).toMatchObject({ failure: { _tag: "InvalidState" } });
      // Another machine is free to run the job's next step meanwhile.
      yield* start(m2, op(m2));
      expect(
        (yield* floor.runningTimers()).filter((t) => t.woNo === woNo).map((t) => t.machineCode),
      ).toEqual([m1, m2]);
    }).pipe(Effect.orDie),
  );

  it.effect("looks after a planning line as one machine, timing one of its jobs at a time", () =>
    Effect.gen(function* () {
      // The Jumbo: the line's own machine carries another size.
      const [head, size] = [yield* fixtures.machine(), yield* fixtures.machine()];
      const a = yield* newJob({ machines: [head, yield* fixtures.machine()] });
      const b = yield* newJob({ machines: [size, yield* fixtures.machine()] });
      yield* a.sql`UPDATE machines SET planning_resource_code = ${head} WHERE code = ${size}`;
      yield* plan(a.op(head), today, 2);
      yield* plan(b.op(size), today, 1);
      const { floor, operatorCode } = a;

      // Either size opens the line.
      const line = yield* floor.floorMachine({ machineCode: size });
      expect(line.machineCode).toBe(head);
      expect(line.machines.map((m) => m.code)).toEqual([head, size]);
      expect(line.jobs.map((j) => [j.woNo, j.machineCode])).toEqual([
        [b.woNo, size],
        [a.woNo, head],
      ]);
      expect((yield* floor.floorJob({ machineCode: head, woNo: b.woNo })).machineCode).toBe(size);

      // Timed on the step's own machine, and nothing else on the line beside it.
      const timer = yield* floor.startTimer({
        machineCode: head,
        operationId: b.op(size),
        kind: "setup",
        operatorCode,
      });
      expect(timer.machineCode).toBe(size);
      const busy = yield* floor
        .startTimer({ machineCode: head, operationId: a.op(head), kind: "run", operatorCode })
        .pipe(Effect.flip);
      expect(busy).toMatchObject({ _tag: "InvalidState" });
      expect(busy).toHaveProperty("message", expect.stringContaining(`already running on ${head}`));
      expect((yield* floor.floorMachine({ machineCode: head })).timer?.id).toBe(timer.id);

      // What the line made today counts every size.
      yield* b.backdate(timer.id, 30);
      yield* floor.stopTimer({ timerId: timer.id, next: { kind: "run" } });
      const run = (yield* floor.floorMachine({ machineCode: head })).timer!;
      yield* b.backdate(run.id, 60);
      yield* floor.stopTimer({ timerId: run.id, goodQty: 400, scrapQty: 5 });
      expect((yield* floor.floorMachine({ machineCode: size })).output).toEqual({
        goodQty: 400,
        scrapQty: 5,
        setupHours: about(todaysShare(30)),
        runHours: about(todaysShare(60)),
        downHours: 0,
        jobs: 1,
        finished: 0,
      });
    }).pipe(Effect.orDie),
  );

  it.effect("counts a job's boxes once today when two of its steps are on the machine", () =>
    Effect.gen(function* () {
      const { floor, sql, m1, m2, woNo, operatorCode } = yield* newJob();
      yield* sql`UPDATE job_operations SET machine_code = ${m1} WHERE wo_no = ${woNo}`;
      yield* sql`
        INSERT INTO production_bookings (job_operation_id, good_qty, scrap_qty, operator_code)
        SELECT id, CASE WHEN rank() OVER (ORDER BY seq) = 1 THEN 296 ELSE 290 END, 4, ${operatorCode}
        FROM job_operations WHERE wo_no = ${woNo}
      `;
      expect(m2).not.toBe(m1);
      expect((yield* floor.floorMachine({ machineCode: m1 })).output).toMatchObject({
        goodQty: 296,
        scrapQty: 8,
        jobs: 1,
      });
    }).pipe(Effect.orDie),
  );

  it.effect("shows planning's notices on every tablet until each closes it", () =>
    Effect.gen(function* () {
      const { floor, sql, m1, m2, operatorCode } = yield* newJob();
      yield* sql`UPDATE machines SET planning_resource_code = ${m1} WHERE code = ${m2}`;
      const other = yield* fixtures.machine();
      const sent = yield* floor.sendFloorNotice({ message: "ZZ forklift down until 10" });
      expect(sent.reads).toEqual([]);
      const pending = (machineCode: string) =>
        floor.floorMachine({ machineCode }).pipe(Effect.map((m) => m.notices.map((n) => n.id)));
      expect(yield* pending(m2)).toContain(sent.id);
      expect(yield* pending(other)).toContain(sent.id);

      // Closed on the line's carried machine, it is closed for the line's tablet only.
      yield* floor.closeFloorNotice({ noticeId: sent.id, machineCode: m2, operatorCode });
      yield* floor.closeFloorNotice({ noticeId: sent.id, machineCode: m1 });
      expect(yield* pending(m1)).not.toContain(sent.id);
      expect(yield* pending(other)).toContain(sent.id);
      const [status] = (yield* floor.floorNotices()).filter((n) => n.id === sent.id);
      expect(status!.reads.map((r) => [r.machineCode, r.operatorName !== null])).toEqual([
        [m1, true],
      ]);

      // Withdrawn, it leaves every tablet.
      yield* floor.withdrawFloorNotice({ noticeId: sent.id });
      expect(yield* pending(other)).not.toContain(sent.id);
      expect((yield* floor.floorNotices()).map((n) => n.id)).not.toContain(sent.id);
      const again = yield* floor.withdrawFloorNotice({ noticeId: sent.id }).pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "NotFound" });

      // One for chosen tablets: a carried machine names its line.
      const aimed = yield* floor.sendFloorNotice({ message: "ZZ Jumbo only", machineCodes: [m2] });
      expect(aimed.machineCodes).toEqual([m1]);
      expect(yield* pending(m1)).toContain(aimed.id);
      expect(yield* pending(other)).not.toContain(aimed.id);
      yield* floor.withdrawFloorNotice({ noticeId: aimed.id });
    }).pipe(Effect.orDie),
  );

  it.effect("completes the job with the last step, once nothing else is being timed on it", () =>
    Effect.gen(function* () {
      const { floor, production, woNo, m1, m2, op, operatorCode, reload, backdate } =
        yield* newJob();
      const first = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "run",
        operatorCode,
      });
      const last = yield* floor.startTimer({
        machineCode: m2,
        operationId: op(m2),
        kind: "run",
        operatorCode,
      });
      yield* backdate(first.id, 60);
      yield* backdate(last.id, 60);

      // Closing the job under a running timer would strand it: every way is refused.
      const blocked = yield* floor.stopTimer({ timerId: last.id, goodQty: 1000 }).pipe(Effect.flip);
      expect(blocked).toHaveProperty("message", expect.stringContaining(`running on ${m1}`));
      const closes: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
        production.completeWorksOrder({ woNo }),
        production.cancelWorksOrder({ woNo }),
        production.completeOperation({ operationId: op(m1) }),
        production.deleteJobOperation({ operationId: op(m1) }),
      ];
      for (const close of closes) {
        expect(yield* close.pipe(Effect.flip)).toHaveProperty(
          "message",
          expect.stringContaining("a timer is running"),
        );
      }
      // The refused stop booked nothing and left the timer running.
      expect((yield* floor.floorMachine({ machineCode: m2 })).timer?.id).toBe(last.id);
      expect((yield* reload()).bookings).toHaveLength(0);

      yield* floor.stopTimer({ timerId: first.id, goodQty: 900, completeOperation: true });
      const done = yield* floor.stopTimer({ timerId: last.id, goodQty: 1000 });
      expect(done.booking).toMatchObject({ goodQty: 1000 });
      const made = (yield* reload()).operations.find((o) => o.id === op(m2));
      expect(made?.runHours).toBeCloseTo(1, 1);
      expect((yield* reload()).status).toBe("complete");
    }),
  );

  it.effect("keeps who worked a run beside its operator, with no hours of their own", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode: ann, backdate } = yield* newJob();
      const ben = yield* fixtures.referenceCode("operator", zz("OP"));
      const cal = yield* fixtures.referenceCode("operator", zz("OP"));
      const run = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "run",
        operatorCode: ann,
      });
      expect(run.helpers).toEqual([]);
      const self = yield* floor
        .setTimerHelpers({ timerId: run.id, operatorCodes: [ann] })
        .pipe(Effect.flip);
      expect(self._tag).toBe("ValidationFailed");
      const two = yield* floor.setTimerHelpers({ timerId: run.id, operatorCodes: [ben, cal, ben] });
      expect(two.helpers.map((h) => h.code)).toEqual([ben, cal]);
      yield* backdate(run.id, 60);
      // A count carries on with everybody; whoever takes over is no longer the helper.
      const handed = yield* floor.stopTimer({
        timerId: run.id,
        goodQty: 100,
        next: { kind: "run", operatorCode: ben },
      });
      expect(handed.booking).toMatchObject({ operatorCode: ann, goodQty: 100 });
      expect(handed.booking!.helperNames).toHaveLength(2);
      expect(handed.next!.helpers.map((h) => h.code)).toEqual([cal]);
      const alone = yield* floor.setTimerHelpers({ timerId: handed.next!.id, operatorCodes: [] });
      expect(alone.helpers).toEqual([]);
      const last = yield* floor.stopTimer({ timerId: handed.next!.id, goodQty: 50 });
      expect(last.booking!.helperNames).toEqual([]);
      // The Production Report names them beside whoever's hours they are.
      const reports = yield* RpcTest.makeClient(ProductionReportRpcs);
      const lines = yield* reports.productionReport({ from: today, to: today, machineCode: m1 });
      expect(lines.map((l) => [l.operatorCode, l.helperNames?.length])).toEqual(
        expect.arrayContaining([
          [ann, 2],
          [ben, 0],
        ]),
      );
    }),
  );

  it.effect("leaves hand work to crew bookings", () =>
    Effect.gen(function* () {
      const { sql, floor, woNo, m1, op, operatorCode } = yield* newJob();
      yield* sql`UPDATE machines SET capabilities = '{assembler}' WHERE code = ${m1}`;
      expect((yield* floor.floorJob({ machineCode: m1, woNo })).handWork).toBe(true);
      const refused = yield* floor
        .startTimer({ machineCode: m1, operationId: op(m1), kind: "run", operatorCode })
        .pipe(Effect.flip);
      expect(refused).toHaveProperty("message", expect.stringContaining("booked by crew"));
    }).pipe(Effect.orDie),
  );

  it.effect("leaves an operation whose time is entered by hand to the office (WIPm003)", () =>
    Effect.gen(function* () {
      const { sql, floor, woNo, m1, op, operatorCode } = yield* newJob();
      const opCode = yield* fixtures.referenceCode("operation_code", zz("MT").slice(0, 8), {
        manualTime: true,
      });
      yield* sql`UPDATE job_operations SET operation_code = ${opCode} WHERE id = ${op(m1)}`;
      expect((yield* floor.floorJob({ machineCode: m1, woNo })).manualTime).toBe(true);
      const refused = yield* floor
        .startTimer({ machineCode: m1, operationId: op(m1), kind: "run", operatorCode })
        .pipe(Effect.flip);
      expect(refused).toHaveProperty("message", expect.stringContaining("entered by hand"));
    }).pipe(Effect.orDie),
  );

  it.effect("times multi-op steps together on one machine, and nothing beside the rest", () =>
    Effect.gen(function* () {
      const a = yield* newJob();
      const machines = [a.m1, a.m2] as const;
      const b = yield* newJob({ machines });
      const c = yield* newJob({ machines });
      const multi = yield* fixtures.referenceCode("operation_code", zz("MO").slice(0, 8), {
        multiOp: true,
      });
      for (const job of [a, b]) {
        yield* a.sql`UPDATE job_operations SET operation_code = ${multi} WHERE id = ${job.op(a.m1)}`;
      }
      const start = (job: typeof a) =>
        a.floor.startTimer({
          machineCode: a.m1,
          operationId: job.op(a.m1),
          kind: "run",
          operatorCode: a.operatorCode,
        });
      expect((yield* a.floor.floorJob({ machineCode: a.m1, woNo: a.woNo })).multiOp).toBe(true);
      const first = yield* start(a);
      expect(first.multiOp).toBe(true);
      const second = yield* start(b);
      // A step that is not multi-op waits for them, and one step is never timed twice.
      const single = yield* start(c).pipe(Effect.flip);
      expect(single).toHaveProperty("message", expect.stringContaining("already running"));
      const twice = yield* start(a).pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");

      const machine = yield* a.floor.floorMachine({ machineCode: a.m1 });
      expect(machine.timers.map((t) => t.id)).toEqual([first.id, second.id]);
      expect(machine.timedJobs.map((j) => j.woNo)).toEqual([a.woNo, b.woNo]);
      expect(machine.timer?.id).toBe(first.id);

      // Each stops into its own booking.
      yield* a.floor.stopTimer({ timerId: first.id, goodQty: 10 });
      yield* a.floor.stopTimer({ timerId: second.id, goodQty: 20 });
      expect((yield* a.reload()).operations[0]!.bookedQty).toBe(10);
      expect((yield* b.reload()).operations[0]!.bookedQty).toBe(20);

      // Once a single-op timer runs, a multi-op one waits too.
      const solo = yield* start(c);
      const blocked = yield* start(a).pipe(Effect.flip);
      expect(blocked).toHaveProperty("message", expect.stringContaining("already running"));
      yield* a.floor.discardTimer({ timerId: solo.id });
    }).pipe(Effect.orDie),
  );

  it.effect("keeps a supplier's steps off the tablet, and timers out of a supplier's way", () =>
    Effect.gen(function* () {
      const { floor, production, woNo, m1, m2, op, operatorCode, reload } = yield* newJob();
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      yield* plan(op(m2), today, 1);
      const start = (machineCode: string) =>
        floor.startTimer({ machineCode, operationId: op(machineCode), kind: "run", operatorCode });
      const sendOut = outwork.raiseOutworkOrder({
        operationId: op(m2),
        outsideProcessCode: "PRINT",
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: "2033-03-01" as IsoDate,
      });

      // A step being timed stays here.
      const onStep = yield* start(m2);
      // Nor does its operation change: the timer started under the old operation's rules.
      const otherOperation = yield* fixtures.referenceCode("operation_code", zz("OP"));
      for (const refused of [
        sendOut,
        production.updateJobOperation({ operationId: op(m2), outsideProcessCode: "PRINT" }),
        production.updateJobOperation({ operationId: op(m2), operationCode: otherOperation }),
      ]) {
        expect(yield* Effect.flip(refused as Effect.Effect<unknown, unknown>)).toHaveProperty(
          "message",
          expect.stringContaining("a timer is running"),
        );
      }
      yield* floor.discardTimer({ timerId: onStep.id });

      const po = yield* sendOut;
      expect((yield* floor.floorMachine({ machineCode: m2 })).jobs).toEqual([]);
      const scanned = yield* floor.floorJob({ machineCode: m2, woNo }).pipe(Effect.flip);
      expect(scanned).toMatchObject({ message: `a supplier does that step of job ${woNo}` });
      const supplierStep = yield* start(m2).pipe(Effect.flip);
      expect(supplierStep).toHaveProperty(
        "message",
        expect.stringContaining("a supplier does this step"),
      );

      // The supplier's last step back would complete the job under the first step's timer.
      const first = yield* start(m1);
      const receive = purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 1000 }],
      });
      expect(yield* receive.pipe(Effect.flip)).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("a timer is running"),
      });
      expect((yield* reload()).operations[1]!.bookedQty).toBe(0);
      yield* floor.stopTimer({ timerId: first.id, goodQty: 1000, completeOperation: true });
      yield* receive;
      expect((yield* reload()).status).toBe("complete");
    }),
  );

  it.effect("does not time a job whose whole item is bought, nor buy one being timed", () =>
    Effect.gen(function* () {
      const { sql, floor, woNo, m1, op, operatorCode } = yield* newJob();
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const supplierCode = yield* fixtures.supplier();
      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        VALUES (${orderNo}, ${yield* fixtures.customer()}, 'PO-ZZ1')
      `;
      const [line] = yield* sql<{ readonly id: number }>`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        SELECT ${orderNo}, 1, part_id, 'sales_and_works', quantity, 1.5, 'EAC', 0.5, due_on
        FROM works_orders WHERE wo_no = ${woNo}
        RETURNING id
      `;
      yield* sql`UPDATE works_orders SET sales_order_line_id = ${line!.id} WHERE wo_no = ${woNo}`;
      const start = floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "setup",
        operatorCode,
      });
      const buy = outwork.raiseLineOrder({
        salesOrderLineId: line!.id,
        supplierCode,
        quantity: 1000,
        price: 0.9,
        dueOn: "2033-03-01" as IsoDate,
      });
      const timer = yield* start;
      expect(yield* buy.pipe(Effect.flip)).toHaveProperty(
        "message",
        expect.stringContaining("a timer is running"),
      );
      yield* floor.discardTimer({ timerId: timer.id });

      const po = yield* buy;
      const message = expect.stringContaining(`being bought on PO ${po.poNo}`);
      expect(yield* start.pipe(Effect.flip)).toHaveProperty("message", message);
      expect(yield* floor.floorJob({ machineCode: m1, woNo }).pipe(Effect.flip)).toHaveProperty(
        "message",
        message,
      );
    }).pipe(Effect.orDie),
  );

  it.effect("answers a retried stop, refuses a second one, and skips a timer too short", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, backdate, reload } = yield* newJob();
      const input = { machineCode: m1, operationId: op(m1), kind: "run", operatorCode } as const;
      const timer = yield* floor.startTimer(input);
      yield* backdate(timer.id, 60);
      const stop = { timerId: timer.id, goodQty: 50, idempotencyKey: zz("KEY") };
      const first = yield* floor.stopTimer(stop);
      const retried = yield* floor.stopTimer(stop);
      expect(retried.booking?.id).toBe(first.booking!.id);
      // Someone else stopping it meanwhile must not look as if their count was booked.
      const second = yield* floor
        .stopTimer({ timerId: timer.id, goodQty: 70, idempotencyKey: zz("KEY") })
        .pipe(Effect.flip);
      expect(second).toMatchObject({ message: "the timer has already been stopped" });
      const booked = (yield* reload()).bookings;
      expect(booked.filter((b) => b.goodQty > 0)).toHaveLength(1);

      const slip = yield* floor.startTimer({ ...input, kind: "down" });
      const nothing = yield* floor.stopTimer({ timerId: slip.id });
      expect(nothing.booking).toBeNull();
      expect(nothing.timer.bookingId).toBeNull();
      expect((yield* reload()).bookings).toHaveLength(booked.length);
    }),
  );

  it.effect("lets the office correct, back-date the stop of, or discard a timer", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, reload, hoursOn } = yield* newJob();
      const other = yield* fixtures.referenceCode("operator", zz("OP"));
      const input = { machineCode: m1, operationId: op(m1), kind: "down", operatorCode } as const;
      const timer = yield* floor.startTimer({ ...input, downtimeReasonCode: "MACHINE" });
      const startedAt = new Date(Date.now() - 10 * 3_600_000);
      const fixed = yield* floor.updateTimer({
        timerId: timer.id,
        kind: "setup",
        operatorCode: other,
        startedAt,
      });
      expect(fixed).toMatchObject({ kind: "setup", operatorCode: other, downtimeReasonCode: null });
      const future = yield* floor
        .updateTimer({ timerId: timer.id, startedAt: new Date(Date.now() + 3_600_000) })
        .pipe(Effect.flip);
      expect(future._tag).toBe("ValidationFailed");

      // Left running overnight: stopped at the time the work really ended.
      const early = yield* floor
        .stopTimer({ timerId: timer.id, stoppedAt: new Date(startedAt.getTime() - 60_000) })
        .pipe(Effect.flip);
      expect(early).toMatchObject({ message: "the timer stopped before it started" });
      const stoppedAt = new Date(startedAt.getTime() + 2 * 3_600_000);
      const stopped = yield* floor.stopTimer({ timerId: timer.id, stoppedAt });
      expect(stopped.booking).toMatchObject({ operatorCode: other });
      expect(stopped.booking!.bookedAt).toEqual(stoppedAt);
      expect(yield* hoursOn(op(m1))).toMatchObject({ setupHours: about(2) });
      const booked = (yield* reload()).bookings.length;

      const mistake = yield* floor.startTimer(input);
      const discarded = yield* floor.discardTimer({ timerId: mistake.id });
      expect(discarded).toMatchObject({ discarded: true, bookingId: null });
      expect((yield* reload()).bookings).toHaveLength(booked);
      const again = yield* floor.discardTimer({ timerId: mistake.id }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("links each account to one operator and times as that operator", () =>
    Effect.gen(function* () {
      const { floor: office, m1, op, operatorCode } = yield* newJob();
      const user = newStaff();
      const floor = yield* floorAs(user);
      expect(yield* floor.floorOperator()).toMatchObject({ operatorCode: null });
      const input = { machineCode: m1, operationId: op(m1), kind: "setup" } as const;
      const nobody = yield* floor.startTimer(input).pipe(Effect.flip);
      expect(nobody._tag).toBe("ValidationFailed");

      expect(yield* floor.linkMyOperator({ operatorCode })).toMatchObject({ operatorCode });
      const timer = yield* floor.startTimer(input);
      expect(timer.operatorCode).toBe(operatorCode);
      yield* floor.discardTimer({ timerId: timer.id });
      const other = yield* fixtures.referenceCode("operator", zz("OP"));
      const impostor = yield* floor.startTimer({ ...input, operatorCode: other }).pipe(Effect.flip);
      expect(impostor).toHaveProperty("message", expect.stringContaining("signed in as"));
      const relink = yield* floor.linkMyOperator({ operatorCode: other }).pipe(Effect.flip);
      expect(relink).toHaveProperty("message", expect.stringContaining("already linked"));
      const taken = yield* (yield* floorAs(newStaff()))
        .linkMyOperator({ operatorCode })
        .pipe(Effect.flip);
      expect(taken).toHaveProperty("message", expect.stringContaining("another account"));

      // The office moves the link, and takes it away.
      const clash = yield* office
        .setOperatorAccount({ operatorCode: other, email: user.email })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("InvalidState");
      yield* office.setOperatorAccount({ operatorCode, email: null });
      const links = yield* office.setOperatorAccount({ operatorCode: other, email: user.email });
      expect(links.find((l) => l.email === user.email)?.operatorCode).toBe(other);
      expect((yield* floor.floorOperator()).operatorCode).toBe(other);
    }),
  );

  it.effect("pauses and resumes a timer, and books its time less every pause", () =>
    Effect.gen(function* () {
      const { sql, floor, woNo, m1, m2, op, operatorCode, backdate, hoursOn } = yield* newJob();
      const other = yield* newJob({ machines: [m1, m2] });
      const setup = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "setup",
        operatorCode,
      });
      yield* backdate(setup.id, 60);
      /** Puts the timer's pauses at these minutes ago; null for the one still open. */
      const pausesAt = (spans: ReadonlyArray<readonly [number, number | null]>) =>
        Effect.gen(function* () {
          const rows = yield* sql<{ id: number }>`
            SELECT id FROM production_timer_pauses WHERE timer_id = ${setup.id} ORDER BY id
          `;
          for (const [i, [from, to]] of spans.entries()) {
            yield* sql`
              UPDATE production_timer_pauses
              SET started_at = now() - make_interval(mins => ${from}),
                  ended_at = ${to === null ? null : sql`now() - make_interval(mins => ${to})`}
              WHERE id = ${rows[i]!.id}
            `;
          }
        }).pipe(Effect.orDie);

      const paused = yield* floor.pauseTimer({ timerId: setup.id, reason: "break" });
      expect(paused).toMatchObject({ pauseReason: "break", stoppedAt: null, held: false });
      expect(paused.pausedAt).not.toBeNull();
      const twice = yield* floor.pauseTimer({ timerId: setup.id }).pipe(Effect.flip);
      expect(twice).toMatchObject({ _tag: "InvalidState", message: "the timer is already paused" });

      // A paused timer is still on the machine: the office sees it, and it holds the machine.
      const running = yield* floor.runningTimers();
      expect(running.find((t) => t.id === setup.id)?.pausedAt).not.toBeNull();
      const blocked = yield* floor
        .startTimer({ machineCode: m1, operationId: other.op(m1), kind: "run", operatorCode })
        .pipe(Effect.flip);
      expect(blocked).toHaveProperty(
        "message",
        expect.stringContaining(`a timer is already paused on ${m1} for job ${woNo}`),
      );

      // A ten-minute break, from 50 to 40 minutes ago.
      yield* pausesAt([[50, null]]);
      const back = yield* floor.resumeTimer({ timerId: setup.id });
      expect(back.pausedAt).toBeNull();
      yield* pausesAt([[50, 40]]);
      const notPaused = yield* floor.resumeTimer({ timerId: setup.id }).pipe(Effect.flip);
      expect(notPaused).toMatchObject({ message: "the timer is not paused" });
      const seen = (yield* floor.floorMachine({ machineCode: m1 })).timer!;
      expect(seen.elapsedSeconds).toBeGreaterThan(50 * 60 - 5);
      expect(seen.elapsedSeconds).toBeLessThan(50 * 60 + 5);
      expect(seen.pausedSeconds).toBeCloseTo(600, -1);

      // Its start cannot be moved past its first pause; earlier is fine.
      const late = yield* floor
        .updateTimer({ timerId: setup.id, startedAt: new Date(Date.now() - 45 * 60_000) })
        .pipe(Effect.flip);
      expect(late._tag).toBe("ValidationFailed");

      // Paused again ten minutes ago, and stopped while paused: the pause ends at the stop.
      yield* floor.pauseTimer({ timerId: setup.id, reason: "lunch" });
      yield* pausesAt([
        [50, 40],
        [10, null],
      ]);
      const stopped = yield* floor.stopTimer({ timerId: setup.id });
      // 60 minutes less two pauses of 10.
      expect(yield* hoursOn(op(m1))).toMatchObject({ setupHours: about(0.67) });
      expect(stopped.timer).toMatchObject({ pausedAt: null });

      // Downtime counts for as long as the machine is down.
      const down = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "down",
        operatorCode,
      });
      const noPause = yield* floor.pauseTimer({ timerId: down.id }).pipe(Effect.flip);
      expect(noPause._tag).toBe("InvalidState");
      yield* floor.discardTimer({ timerId: down.id });
    }),
  );

  it.effect("starts nothing on a job on hold, but lets what was running finish", () =>
    Effect.gen(function* () {
      const { floor, production, woNo, m1, op, operatorCode, reload } = yield* newJob();
      const start = (kind: "setup" | "run") =>
        floor.startTimer({ machineCode: m1, operationId: op(m1), kind, operatorCode });
      const setup = yield* start("setup");
      yield* production.holdWorksOrder({ woNo, reason: "Customer is changing the print" });

      // The tablet has the reason to show.
      const seen = yield* floor.floorJob({ machineCode: m1, woNo });
      expect(seen.hold).toMatchObject({ reason: "Customer is changing the print", heldOn: today });
      const refusal = {
        _tag: "InvalidState",
        message: "job is on hold: Customer is changing the print",
      };
      // The setup can be stopped, or go down, but not go on to a run or be taken up again.
      const run = floor.stopTimer({ timerId: setup.id, next: { kind: "run" } });
      expect(yield* run.pipe(Effect.flip)).toMatchObject(refusal);
      yield* floor.pauseTimer({ timerId: setup.id });
      expect(yield* floor.resumeTimer({ timerId: setup.id }).pipe(Effect.flip)).toMatchObject(
        refusal,
      );
      yield* floor.stopTimer({ timerId: setup.id });
      expect(yield* start("run").pipe(Effect.flip)).toMatchObject(refusal);
      // The office can still book what was made.
      yield* production.bookProduction({ operationId: op(m1), goodQty: 10, operatorCode });

      const released = yield* production.releaseWorksOrder({ woNo });
      expect(released.hold).toBeNull();
      const running = yield* start("run");
      // Held in the middle of a run, a count is still booked and the run carries on.
      yield* production.holdWorksOrder({ woNo, reason: "ZZ again" });
      const counted = yield* floor.stopTimer({
        timerId: running.id,
        goodQty: 5,
        next: { kind: "run" },
      });
      expect(counted.next?.kind).toBe("run");
      yield* floor.discardTimer({ timerId: counted.next!.id });

      // Completing leaves nothing on hold, and reopening doesn't bring the hold back.
      yield* production.completeWorksOrder({ woNo, reason: "ZZ done" });
      expect((yield* reload()).hold).toBeNull();
      const late = production.holdWorksOrder({ woNo, reason: "ZZ too late" });
      expect(yield* late.pipe(Effect.flip)).toMatchObject({ message: "job is complete" });
      expect((yield* production.reopenWorksOrder({ woNo })).hold).toBeNull();
    }),
  );

  it.effect("stops a timer for now and books its time with the next one on the step", () =>
    Effect.gen(function* () {
      const { sql, floor, woNo, m1, op, operatorCode, reload, backdate, hoursOn } = yield* newJob();
      const start = (kind: "setup" | "run") =>
        floor.startTimer({ machineCode: m1, operationId: op(m1), kind, operatorCode });
      const run = yield* start("run");
      yield* backdate(run.id, 30);
      // Five minutes of it was a break.
      yield* floor.pauseTimer({ timerId: run.id, reason: "other_job" });
      yield* sql`
        UPDATE production_timer_pauses SET started_at = now() - interval '5 minutes'
        WHERE timer_id = ${run.id}
      `.pipe(Effect.orDie);
      const held = yield* floor.holdTimer({ timerId: run.id, idempotencyKey: "zz-hold" });
      expect(held).toMatchObject({ held: true, bookingId: null, discarded: false });
      expect(held.stoppedAt).not.toBeNull();
      expect(held.elapsedSeconds).toBeCloseTo(25 * 60, -1);
      // A retried press is told it worked; another is refused.
      expect((yield* floor.holdTimer({ timerId: run.id, idempotencyKey: "zz-hold" })).id).toBe(
        run.id,
      );
      const again = yield* floor.holdTimer({ timerId: run.id }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");

      // Nothing is booked, the machine is free, and the step shows the time kept for it.
      expect((yield* reload()).bookings).toHaveLength(0);
      const machine = yield* floor.floorMachine({ machineCode: m1 });
      expect(machine.timer).toBeNull();
      const job = yield* floor.floorJob({ machineCode: m1, woNo });
      expect(job.heldRunSeconds).toBeCloseTo(25 * 60, -1);
      expect(job.heldSetupSeconds).toBe(0);

      // Setup held too, then the run again: stopping it books all of it, once.
      const setup = yield* start("setup");
      yield* backdate(setup.id, 12);
      yield* floor.holdTimer({ timerId: setup.id });
      const next = yield* start("run");
      yield* backdate(next.id, 15);
      const stopped = yield* floor.stopTimer({ timerId: next.id, goodQty: 100 });
      expect(stopped.booking).toMatchObject({ goodQty: 100 });
      expect(yield* hoursOn(op(m1))).toMatchObject({
        runHours: about(0.67),
        setupHours: about(0.2),
      });
      const timers = yield* sql<{ id: number; bookingId: number | null }>`
        SELECT id, booking_id AS "bookingId" FROM production_timers
        WHERE id IN (${run.id}, ${setup.id}, ${next.id})
      `.pipe(Effect.orDie);
      expect(new Set(timers.map((t) => t.bookingId))).toEqual(new Set([stopped.booking!.id]));
      const after = yield* floor.floorJob({ machineCode: m1, woNo });
      expect(after).toMatchObject({ heldRunSeconds: 0, heldSetupSeconds: 0 });
      expect((yield* reload()).bookings.filter((b) => b.goodQty > 0)).toHaveLength(1);

      // Downtime is booked, not kept.
      const down = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "down",
        operatorCode,
      });
      const noHold = yield* floor.holdTimer({ timerId: down.id }).pipe(Effect.flip);
      expect(noHold._tag).toBe("InvalidState");
      yield* floor.discardTimer({ timerId: down.id });
    }),
  );

  /** A clock put at set times, whatever the time is now: 12/31/26 and 01/01/27 at the plant. */
  const at = (wall: string) => plantInstant(wall)!;
  const clock = (timerId: number, from: string, to?: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE production_timers
        SET started_at = ${at(from)}, stopped_at = ${to === undefined ? null : at(to)}
        WHERE id = ${timerId}
      `;
    }).pipe(Effect.orDie);
  const daysOf = (
    bookings: ReadonlyArray<{
      operatorCode: string | null;
      bookedAt: Date;
      setupHours: number;
      runHours: number;
      downHours: number;
      goodQty: number;
    }>,
  ) =>
    bookings
      .map((b) => ({
        operator: b.operatorCode,
        on: businessDate(b.bookedAt),
        hours: b.setupHours + b.runHours + b.downHours,
        good: b.goodQty,
      }))
      .sort((a, b) => a.on.localeCompare(b.on) || b.hours - a.hours);

  it.effect("books time stopped for now to whoever ran it, on the day they did", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, reload } = yield* newJob();
      const secondShift = yield* fixtures.referenceCode("operator", zz("OP"));
      const start = (operator: string) =>
        floor.startTimer({
          machineCode: m1,
          operationId: op(m1),
          kind: "run",
          operatorCode: operator,
        });
      const first = yield* start(operatorCode);
      yield* floor.holdTimer({ timerId: first.id });
      yield* clock(first.id, "2026-12-30T12:00", "2026-12-30T15:00");
      // The second shift ran some of it the day before too, and some of it past midnight.
      const before = yield* start(secondShift);
      yield* floor.holdTimer({ timerId: before.id });
      yield* clock(before.id, "2026-12-30T22:00", "2026-12-31T00:30");

      const last = yield* start(secondShift);
      yield* clock(last.id, "2026-12-31T09:00");
      const stopped = yield* floor.stopTimer({
        timerId: last.id,
        goodQty: 400,
        stoppedAt: at("2026-12-31T09:30"),
      });
      expect(stopped.booking).toMatchObject({ operatorCode: secondShift, goodQty: 400 });
      expect(daysOf((yield* reload()).bookings)).toEqual([
        { operator: operatorCode, on: "2026-12-30", hours: 3, good: 0 },
        { operator: secondShift, on: "2026-12-30", hours: 2, good: 0 },
        { operator: secondShift, on: "2026-12-31", hours: 1, good: 400 },
      ]);
    }),
  );

  it.effect("books a clock that ran past midnight on each day it ran", () =>
    Effect.gen(function* () {
      const { sql, floor, production, m1, op, operatorCode, reload } = yield* newJob();
      const helper = yield* fixtures.referenceCode("operator", zz("OP"));
      const run = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "run",
        operatorCode,
      });
      yield* floor.setTimerHelpers({ timerId: run.id, operatorCodes: [helper] });
      yield* floor.pauseTimer({ timerId: run.id });
      yield* floor.resumeTimer({ timerId: run.id });
      yield* clock(run.id, "2026-12-31T21:00");
      yield* sql`
        UPDATE production_timer_pauses
        SET started_at = ${at("2026-12-31T22:00")}, ended_at = ${at("2026-12-31T22:30")}
        WHERE timer_id = ${run.id}
      `.pipe(Effect.orDie);
      const stop = {
        timerId: run.id,
        goodQty: 200,
        stoppedAt: at("2027-01-01T02:00"),
        idempotencyKey: zz("KEY"),
      };
      const stopped = yield* floor.stopTimer(stop);
      // What it made is counted when it is counted; the hours are on the days they were worked.
      const split = [
        { operator: operatorCode, on: "2026-12-31", hours: 2.5, good: 0 },
        { operator: operatorCode, on: "2027-01-01", hours: 2, good: 200 },
      ];
      const { bookings } = yield* reload();
      expect(daysOf(bookings)).toEqual(split);
      expect(bookings.map((b) => b.helperNames.length)).toEqual([1, 1]);
      expect(stopped.booking).toMatchObject({ goodQty: 200, runHours: 2 });
      expect(stopped.timer.bookingId).toBe(stopped.booking!.id);
      expect((yield* floor.stopTimer(stop)).booking!.id).toBe(stopped.booking!.id);
      expect(daysOf((yield* reload()).bookings)).toEqual(split);

      const hours = yield* production.planHours({
        from: "2026-12-31" as IsoDate,
        to: "2027-01-01" as IsoDate,
      });
      expect(hours.filter((h) => h.machineCode === m1).map((h) => [h.day, h.bookedHours])).toEqual([
        // Labour hours: the step runs with two people.
        ["2026-12-31", 5],
        ["2027-01-01", 4],
      ]);

      // Stopped seconds after midnight: all its time is the day before's, with its reason.
      const down = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "down",
        operatorCode,
        downtimeReasonCode: "FORKLIFT",
      });
      yield* clock(down.id, "2026-12-31T23:00");
      const up = yield* floor.stopTimer({
        timerId: down.id,
        stoppedAt: new Date(at("2027-01-01T00:00").getTime() + 5000),
      });
      expect(up.booking).toMatchObject({ downHours: 1, downtimeReasonCode: "FORKLIFT" });
      expect(businessDate(up.booking!.bookedAt)).toBe("2026-12-31");
      expect(up.timer.bookingId).toBe(up.booking!.id);
    }),
  );

  it.effect("refuses a clock stopped in the future, or on for months", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, reload } = yield* newJob();
      const run = yield* floor.startTimer({
        machineCode: m1,
        operationId: op(m1),
        kind: "run",
        operatorCode,
      });
      const inAYear = new Date(Date.now() + 365 * 86_400_000);
      const ahead = { message: "the timer cannot stop in the future: check the date and the year" };
      expect(
        yield* floor
          .stopTimer({ timerId: run.id, goodQty: 0, stoppedAt: inAYear })
          .pipe(Effect.flip),
      ).toMatchObject(ahead);
      expect(
        yield* floor.holdTimer({ timerId: run.id, stoppedAt: inAYear }).pipe(Effect.flip),
      ).toMatchObject(ahead);
      const yearBack = new Date(Date.now() - 365 * 86_400_000);
      expect(
        yield* floor.updateTimer({ timerId: run.id, startedAt: yearBack }).pipe(Effect.flip),
      ).toMatchObject({ message: "that start is 8,760 hours ago: check the date and the year" });

      // Left on since then all the same: it books nothing until somebody says when it stopped.
      yield* clock(run.id, "2026-01-01T09:00");
      const months = floor.stopTimer({
        timerId: run.id,
        goodQty: 10,
        stoppedAt: at("2026-12-31T09:00"),
      });
      expect(yield* months.pipe(Effect.flip)).toHaveProperty(
        "message",
        expect.stringContaining("that books 8,735 hours, and a clock books at most 1,000"),
      );
      expect((yield* reload()).bookings).toHaveLength(0);
      yield* floor.stopTimer({
        timerId: run.id,
        goodQty: 10,
        stoppedAt: at("2026-12-31T09:00"),
        workedMinutes: 90,
      });
      expect(daysOf((yield* reload()).bookings)).toEqual([
        // The hours on the day it ran, the count on the day somebody stopped it.
        { operator: operatorCode, on: "2026-01-01", hours: 1.5, good: 0 },
        { operator: operatorCode, on: "2026-12-31", hours: 0, good: 10 },
      ]);
    }),
  );

  it.effect("counts a clock left on overnight on the day it is stopped, and its hours before", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, reload } = yield* newJob();
      const left = (kind: "setup" | "run") =>
        Effect.gen(function* () {
          const timer = yield* floor.startTimer({
            machineCode: m1,
            operationId: op(m1),
            kind,
            operatorCode,
          });
          yield* clock(timer.id, "2026-12-30T22:00");
          return timer.id;
        });
      const stoppedAt = at("2026-12-31T09:00");
      // A setup makes nothing, so all there is to book is on the day it ran.
      const setup = yield* floor.stopTimer({
        timerId: yield* left("setup"),
        stoppedAt,
        workedMinutes: 30,
      });
      expect(businessDate(setup.booking!.bookedAt)).toBe("2026-12-30");
      // Three hours from 10 p.m. were worked past midnight: the count is with the hour after it.
      const run = yield* floor.stopTimer({
        timerId: yield* left("run"),
        goodQty: 40,
        stoppedAt,
        workedMinutes: 180,
      });
      expect(run.booking).toMatchObject({ goodQty: 40, runHours: 1 });
      expect(run.timer.bookingId).toBe(run.booking!.id);
      expect(daysOf((yield* reload()).bookings)).toEqual([
        { operator: operatorCode, on: "2026-12-30", hours: 2, good: 0 },
        { operator: operatorCode, on: "2026-12-30", hours: 0.5, good: 0 },
        { operator: operatorCode, on: "2026-12-31", hours: 1, good: 40 },
      ]);
    }),
  );

  it("names three of the jobs a start would be booked twice over, and counts the rest", () => {
    expect(overBookedText("ZZM1", 30, [90001])).toBe(
      "ZZM1 already has 30 min counted after that start, on job 90001: those hours would be booked twice.",
    );
    expect(overBookedText("ZZM1", 120, [90001, 90002, 90003, 90004, 90005])).toContain(
      "already has 2 h counted after that start, on jobs 90001, 90002, 90003 and 2 more:",
    );
  });

  it.effect("asks before a start goes back over time another clock counted there", () =>
    Effect.gen(function* () {
      const { floor, m1, op, operatorCode, woNo } = yield* newJob();
      const start = () =>
        floor.startTimer({ machineCode: m1, operationId: op(m1), kind: "run", operatorCode });
      const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
      const first = yield* start();
      yield* floor.updateTimer({ timerId: first.id, startedAt: ago(300) });
      yield* floor.stopTimer({ timerId: first.id, goodQty: 10, stoppedAt: ago(90) });
      const second = yield* start();
      // Back to when the first one stopped is fine; further is asked about.
      yield* floor.updateTimer({ timerId: second.id, startedAt: ago(90) });
      const over = { timerId: second.id, startedAt: ago(180) };
      expect(yield* floor.updateTimer(over).pipe(Effect.flip)).toMatchObject({
        _tag: "InvalidState",
        entity: BOOKED_TIME,
        message: `${m1} already has 1 h 30 min counted after that start, on job ${woNo}: those hours would be booked twice.`,
      });
      const moved = yield* floor.updateTimer({ ...over, overBooked: true });
      expect(moved.startedAt).toEqual(over.startedAt);
      yield* floor.discardTimer({ timerId: second.id });
    }),
  );

  it.effect("counts a correction on the day of the booking it corrects", () =>
    Effect.gen(function* () {
      const { sql, floor, production, m1, op, operatorCode } = yield* newJob();
      const yesterday = daysFrom(today, -1);
      const booking = yield* production.bookProduction({
        operationId: op(m1),
        goodQty: 100,
        runHours: 3,
        operatorCode,
        bookedAt: at(`${yesterday}T15:00`),
      });
      const correction = yield* production.correctBooking({
        bookingId: booking.id,
        goodQty: -40,
        runHours: -1,
      });
      expect(correction.bookedAt).toEqual(booking.bookedAt);
      const again = yield* production.correctBooking({ bookingId: correction.id, goodQty: -5 });
      expect(again.bookedAt).toEqual(booking.bookedAt);
      expect((yield* floor.floorMachine({ machineCode: m1 })).output).toMatchObject({
        goodQty: 0,
        runHours: 0,
      });
      const days = yield* production.planHours({ from: yesterday, to: today });
      expect(
        days
          .filter((d) => d.machineCode === m1 && d.bookedHours !== 0)
          .map((d) => [d.day, d.bookedHours]),
      ).toEqual([[yesterday, 4]]);

      // However wrong a booking is, one correction undoes it.
      yield* sql`UPDATE production_bookings SET run_hours = 8759.55 WHERE id = ${booking.id}`.pipe(
        Effect.orDie,
      );
      yield* sql`UPDATE job_operations SET run_hours = 8758.55 WHERE id = ${op(m1)}`.pipe(
        Effect.orDie,
      );
      const undone = yield* production.correctBooking({
        bookingId: booking.id,
        runHours: -8758.55,
      });
      expect(undone.runHours).toBe(-8758.55);
    }),
  );
});
