import { expect } from "@effect/vitest";
import { BOOKED_TIME, businessDate, plantInstant } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { countedUntil, overBookedText } from "../src/floor/TimerService.ts";
import { boardIntoStock, newStockJob, planStep, salesOrder } from "./records.ts";
import {
  as,
  day,
  fixtures,
  refusedAs,
  rpc,
  sql,
  staffNamed,
  suite,
  update,
  zz,
} from "./support.ts";

/**
 * Shop-floor timers from the owner's go-live questionnaire (2026-12-14): tablets at the
 * machines (P2), live setup, run and downtime timers (P3), operators on their own account
 * (X3). A stopped timer is an ordinary booking, so the booking rules (P4, P5, P8) apply.
 */

const today = businessDate();
const daysFrom = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return day(date.toISOString().slice(0, 10));
};

type Timer = Parameters<typeof rpc.startTimer>[0];

/** A stock job for 1000 over two machines (m1, then m2), an operator, and clocks on it. */
const newJob = (item: Parameters<typeof newStockJob>[1] = {}) =>
  Effect.gen(function* () {
    const job = yield* newStockJob({}, item);
    /** Starts a clock on the step of m1, run by its operator, unless `more` says otherwise. */
    const start = (kind: Timer["kind"], more: Partial<Timer> = {}) =>
      rpc.startTimer({
        machineCode: job.m1,
        operationId: job.op(job.m1),
        kind,
        operatorCode: job.operatorCode,
        ...more,
      });
    /** Pretend a timer started `minutes` ago. */
    const backdate = (timerId: number, minutes: number) =>
      rpc.updateTimer({
        timerId,
        startedAt: new Date(Date.now() - minutes * 60_000),
        // The clocks before it on the machine ran a moment ago: these lie over them.
        overBooked: true,
      });
    /**
     * The hours booked on m1's step. Run after midnight, a clock started an hour ago is booked in
     * two parts, so a test adds them up rather than reading one booking.
     */
    const hours = Effect.map(job.reload, ({ operations }) => {
      const { setupHours, runHours, downHours } = operations[0]!;
      return { setupHours, runHours, downHours };
    });
    return { ...job, start, backdate, hours };
  });

const newOperator = Effect.suspend(() => fixtures.referenceCode("operator", zz("OP")));

const about = (hours: number) => expect.closeTo(hours, 1);

/** Hours of a clock that started `minutes` ago and stopped now that fall on today. */
const todaysShare = (minutes: number) =>
  Math.min(minutes, (Date.now() - plantInstant(`${businessDate()}T00:00`)!.getTime()) / 60_000) /
  60;

/** Somebody of the shop floor with an account of their own. */
const newStaff = Effect.suspend(() => staffNamed("ZZ Operator", ["shopfloor"]));

const A_TIMER_RUNS = "a timer is running";

suite("shop floor", (it) => {
  it("lists a machine's work for today in run order, what is behind first", function* () {
    const a = yield* newJob();
    const machines = [a.m1, a.m2] as const;
    const b = yield* newJob({ machines });
    const c = yield* newJob({ machines });
    const d = yield* newJob({ machines });
    const e = yield* newJob({ machines });
    yield* planStep(a.op(a.m1), today, 2);
    yield* planStep(b.op(a.m1), today, 1);
    yield* planStep(c.op(a.m1), daysFrom(today, -3), 5);
    yield* planStep(d.op(a.m1), daysFrom(today, 1), 1);
    yield* planStep(e.op(a.m1), today, 3);
    const f = yield* newJob({ machines });
    const g = yield* newJob({ machines });
    yield* planStep(f.op(a.m1), daysFrom(today, 14));
    yield* planStep(g.op(a.m1), daysFrom(today, 15));
    yield* rpc.completeOperation({ operationId: e.op(a.m1) });

    const machine = yield* rpc.floorMachine({ machineCode: a.m1 });
    expect(machine).toMatchObject({ today, timer: null });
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
    yield* rpc.floorMachine({ machineCode: "ZZNONE" }).pipe(refusedAs("NotFound"));
  });

  it("lists a job whose order has shipped in full after the rest of the day's", function* () {
    const a = yield* newJob();
    const b = yield* newJob({ machines: [a.m1, a.m2] });
    yield* planStep(a.op(a.m1), today, 1);
    yield* planStep(b.op(a.m1), today, 2);
    const { lineId } = yield* salesOrder(a.customerCode, [{ partId: a.partId, quantity: 1000 }]);
    yield* update("works_orders", { woNo: a.woNo }, { salesOrderLineId: lineId });
    const listed = rpc
      .floorMachine({ machineCode: a.m1 })
      .pipe(Effect.map((m) => m.jobs.map((j) => [j.woNo, j.shippedInFull])));
    expect(yield* listed).toEqual([
      [a.woNo, false],
      [b.woNo, false],
    ]);
    const shipped = { status: "complete", despatchedQty: 1000 };
    yield* update("sales_order_lines", { id: lineId }, shipped);
    expect(yield* listed).toEqual([
      [b.woNo, false],
      [a.woNo, true],
    ]);
  });

  it("books what a clock left running really ran, and the next one starts now", function* () {
    const { start, backdate, hours } = yield* newJob();
    const setup = yield* start("setup");
    yield* backdate(setup.id, 380);
    const { next } = yield* rpc.stopTimer({
      timerId: setup.id,
      workedMinutes: 45,
      next: { kind: "run" },
    });
    expect(yield* hours).toMatchObject({ setupHours: about(0.75), runHours: 0 });
    // The hours it stood are nobody's: neither setup nor run.
    expect(next!.elapsedSeconds).toBeLessThan(30);
    // Never more than the clock counted.
    yield* backdate(next!.id, 30);
    yield* rpc.stopTimer({ timerId: next!.id, goodQty: 100, workedMinutes: 600 });
    expect(yield* hours).toMatchObject({ runHours: about(0.5) });
  });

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

  it("hands a running clock to the next operator, each booked for their own time", function* () {
    const { operatorCode, start, backdate, reload } = yield* newJob();
    const night = yield* newOperator;
    const run = yield* start("run");
    yield* backdate(run.id, 60);
    const handed = yield* rpc.stopTimer({
      timerId: run.id,
      goodQty: 0,
      next: { kind: "run", operatorCode: night },
    });
    expect(handed.next).toMatchObject({ kind: "run", operatorCode: night });
    expect(handed.next!.startedAt).toEqual(handed.timer.stoppedAt);
    yield* backdate(handed.next!.id, 30);
    yield* rpc.stopTimer({ timerId: handed.next!.id, goodQty: 400 });
    const { bookings } = yield* reload;
    const of = (code: string) => {
      const theirs = bookings.filter((b) => b.operatorCode === code);
      const sum = (key: "goodQty" | "runHours") => theirs.reduce((n, b) => n + b[key], 0);
      return { goodQty: sum("goodQty"), runHours: sum("runHours") };
    };
    expect(of(operatorCode)).toEqual({ goodQty: 0, runHours: about(1) });
    expect(of(night)).toEqual({ goodQty: 400, runHours: about(0.5) });

    // Somebody on their own account takes a machine over as themselves only.
    const second = yield* start("run");
    const mine = yield* newOperator;
    const own = as(yield* newStaff);
    yield* rpc.linkMyOperator({ operatorCode: mine }).pipe(own);
    const handTo = (code: string) =>
      rpc
        .stopTimer({ timerId: second.id, goodQty: 0, next: { kind: "run", operatorCode: code } })
        .pipe(own);
    yield* handTo(night).pipe(refusedAs("ValidationFailed"));
    expect((yield* handTo(mine)).next).toMatchObject({ operatorCode: mine });
  });

  it("finds a scanned job on the machine, planned today or not, and says why not", function* () {
    const { woNo, m1, m2, op } = yield* newJob();
    const other = yield* fixtures.machine();
    expect(yield* rpc.floorJob({ machineCode: m2, woNo })).toMatchObject({
      operationId: op(m2),
      // Planned on its suggested day, the working day before the job is due.
      plannedOn: "2033-03-02",
      previousMachineCode: m1,
      lastOperation: true,
    });
    yield* rpc.floorJob({ machineCode: other, woNo }).pipe(
      refusedAs("InvalidState", {
        message: `job ${woNo} does not run on ${other}; it is routed to ${m1}, ${m2}`,
      }),
    );
    yield* rpc.completeOperation({ operationId: op(m1) });
    yield* rpc
      .floorJob({ machineCode: m1, woNo })
      .pipe(refusedAs("InvalidState", { message: `job ${woNo} is finished on ${m1}` }));
    yield* rpc.floorJob({ machineCode: m1, woNo: 999 }).pipe(refusedAs("NotFound"));
  });

  it("times setup, run and downtime, and books each through the booking rules", function* () {
    const { m1, op, operatorCode, start, reload, backdate } = yield* newJob();
    const setup = yield* start("setup");
    expect(setup).toMatchObject({ kind: "setup", operatorCode, stoppedAt: null });
    yield* backdate(setup.id, 30);

    // Another tablet on the machine sees it running, with the clock where it is.
    const seen = yield* rpc.floorMachine({ machineCode: m1 });
    expect(seen.timer?.id).toBe(setup.id);
    expect(seen.timer!.elapsedSeconds).toBeGreaterThan(1795);
    expect(seen.timedJob?.operationId).toBe(op(m1));

    // Setup to run without a gap; the setup is booked.
    const toRun = yield* rpc.stopTimer({ timerId: setup.id, next: { kind: "run" } });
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
    yield* rpc
      .stopTimer({ timerId: toRun.next!.id })
      .pipe(
        refusedAs("ValidationFailed", { message: "enter the good quantity (0 if there is none)" }),
      );
    const toDown = yield* rpc.stopTimer({
      timerId: toRun.next!.id,
      goodQty: 400,
      scrapQty: 12,
      wasteReasonCode: "SETUP",
      next: { kind: "down", downtimeReasonCode: "FORKLIFT" },
    });
    expect(toDown.booking).toMatchObject({ goodQty: 400, scrapQty: 12, wasteReasonCode: "SETUP" });
    expect(toDown.next).toMatchObject({
      kind: "down",
      downtimeReason: "Waiting for forklift",
    });
    yield* backdate(toDown.next!.id, 15);
    const down = yield* rpc.stopTimer({ timerId: toDown.next!.id });
    expect(down.booking).toMatchObject({ downtimeReasonCode: "FORKLIFT" });
    expect(down.next).toBeNull();

    const job = yield* reload;
    expect(job.status).toBe("in_progress");
    expect(job.operations[0]).toMatchObject({
      bookedQty: 400,
      scrappedQty: 12,
      setupHours: about(0.5),
      runHours: about(1),
      downHours: about(0.25),
      completedAt: null,
    });
    expect((yield* rpc.floorMachine({ machineCode: m1 })).timer).toBeNull();
  });

  it("runs one timer per machine and starts nothing that could not be booked", function* () {
    const board = yield* fixtures.boardPart();
    const { woNo, m1, m2, op, start } = yield* newJob({
      version: { stockBoardPartId: board.partId },
    });
    expect((yield* rpc.floorJob({ machineCode: m1, woNo })).boardMissing).toBe(true);
    yield* start("run").pipe(refusedAs("InvalidState", "board has not been"));

    const palletId = yield* boardIntoStock(board.partId, 600);
    yield* rpc.issueMaterial({ woNo, palletId, quantity: 500 });
    yield* start("run", { machineCode: m2 }).pipe(
      refusedAs("ValidationFailed", { message: `that step runs on ${m1}, not ${m2}` }),
    );

    const both = yield* Effect.all(
      [start("run").pipe(Effect.result), start("run").pipe(Effect.result)],
      { concurrency: "unbounded" },
    );
    expect(both.filter((r) => r._tag === "Success")).toHaveLength(1);
    const failed = both.find((r) => r._tag === "Failure")!;
    expect(failed).toMatchObject({ failure: { _tag: "InvalidState" } });
    // Another machine is free to run the job's next step meanwhile.
    yield* start("run", { machineCode: m2, operationId: op(m2) });
    expect(
      (yield* rpc.runningTimers()).filter((t) => t.woNo === woNo).map((t) => t.machineCode),
    ).toEqual([m1, m2]);
  });

  it("looks after a planning line as one machine, timing one of its jobs at a time", function* () {
    // The Jumbo: the line's own machine carries another size.
    const [head, size] = [yield* fixtures.machine(), yield* fixtures.machine()];
    const a = yield* newJob({ machines: [head, yield* fixtures.machine()] });
    const b = yield* newJob({ machines: [size, yield* fixtures.machine()] });
    yield* update("machines", { code: size }, { planningResourceCode: head });
    yield* planStep(a.op(head), today, 2);
    yield* planStep(b.op(size), today, 1);

    // Either size opens the line.
    const line = yield* rpc.floorMachine({ machineCode: size });
    expect(line.machineCode).toBe(head);
    expect(line.machines.map((m) => m.code)).toEqual([head, size]);
    expect(line.jobs).toMatchObject([
      { woNo: b.woNo, machineCode: size },
      { woNo: a.woNo, machineCode: head },
    ]);
    expect((yield* rpc.floorJob({ machineCode: head, woNo: b.woNo })).machineCode).toBe(size);

    // Timed on the step's own machine, and nothing else on the line beside it.
    const timer = yield* b.start("setup", { machineCode: head });
    expect(timer.machineCode).toBe(size);
    yield* a.start("run").pipe(refusedAs("InvalidState", `already running on ${head}`));
    expect((yield* rpc.floorMachine({ machineCode: head })).timer?.id).toBe(timer.id);

    // What the line made today counts every size.
    yield* b.backdate(timer.id, 30);
    yield* rpc.stopTimer({ timerId: timer.id, next: { kind: "run" } });
    const run = (yield* rpc.floorMachine({ machineCode: head })).timer!;
    yield* b.backdate(run.id, 60);
    yield* rpc.stopTimer({ timerId: run.id, goodQty: 400, scrapQty: 5 });
    expect((yield* rpc.floorMachine({ machineCode: size })).output).toEqual({
      goodQty: 400,
      scrapQty: 5,
      setupHours: about(todaysShare(30)),
      runHours: about(todaysShare(60)),
      downHours: 0,
      jobs: 1,
      finished: 0,
    });
  });

  it("counts a job's boxes once today when two of its steps are on the machine", function* () {
    const { m1, m2, woNo, operatorCode } = yield* newJob();
    yield* update("job_operations", { woNo }, { machineCode: m1 });
    yield* sql`
      INSERT INTO production_bookings (job_operation_id, good_qty, scrap_qty, operator_code)
      SELECT id, CASE WHEN rank() OVER (ORDER BY seq) = 1 THEN 296 ELSE 290 END, 4, ${operatorCode}
      FROM job_operations WHERE wo_no = ${woNo}
    `;
    expect(m2).not.toBe(m1);
    expect((yield* rpc.floorMachine({ machineCode: m1 })).output).toMatchObject({
      goodQty: 296,
      scrapQty: 8,
      jobs: 1,
    });
  });

  it("shows planning's notices on every tablet until each closes it", function* () {
    const { m1, m2, operatorCode } = yield* newJob();
    yield* update("machines", { code: m2 }, { planningResourceCode: m1 });
    const other = yield* fixtures.machine();
    const sent = yield* rpc.sendFloorNotice({ message: "ZZ forklift down until 10" });
    expect(sent.reads).toEqual([]);
    const pending = (machineCode: string) =>
      rpc.floorMachine({ machineCode }).pipe(Effect.map((m) => m.notices.map((n) => n.id)));
    expect(yield* pending(m2)).toContain(sent.id);
    expect(yield* pending(other)).toContain(sent.id);

    // Closed on the line's carried machine, it is closed for the line's tablet only.
    yield* rpc.closeFloorNotice({ noticeId: sent.id, machineCode: m2, operatorCode });
    yield* rpc.closeFloorNotice({ noticeId: sent.id, machineCode: m1 });
    expect(yield* pending(m1)).not.toContain(sent.id);
    expect(yield* pending(other)).toContain(sent.id);
    const [status] = (yield* rpc.floorNotices()).filter((n) => n.id === sent.id);
    expect(status!.reads.map((r) => [r.machineCode, r.operatorName !== null])).toEqual([
      [m1, true],
    ]);

    // Withdrawn, it leaves every tablet.
    yield* rpc.withdrawFloorNotice({ noticeId: sent.id });
    expect(yield* pending(other)).not.toContain(sent.id);
    expect((yield* rpc.floorNotices()).map((n) => n.id)).not.toContain(sent.id);
    yield* rpc.withdrawFloorNotice({ noticeId: sent.id }).pipe(refusedAs("NotFound"));

    // One for chosen tablets: a carried machine names its line.
    const aimed = yield* rpc.sendFloorNotice({ message: "ZZ Jumbo only", machineCodes: [m2] });
    expect(aimed.machineCodes).toEqual([m1]);
    expect(yield* pending(m1)).toContain(aimed.id);
    expect(yield* pending(other)).not.toContain(aimed.id);
    yield* rpc.withdrawFloorNotice({ noticeId: aimed.id });
  });

  it("completes the job with the last step, once nothing else is being timed on it", function* () {
    const { woNo, m1, m2, op, start, reload, backdate } = yield* newJob();
    const first = yield* start("run");
    const last = yield* start("run", { machineCode: m2, operationId: op(m2) });
    yield* backdate(first.id, 60);
    yield* backdate(last.id, 60);

    // Closing the job under a running timer would strand it: every way is refused.
    const stopLast = rpc.stopTimer({ timerId: last.id, goodQty: 1000 });
    yield* stopLast.pipe(refusedAs("InvalidState", `running on ${m1}`));
    const step = { operationId: op(m1) };
    yield* rpc.completeWorksOrder({ woNo }).pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    yield* rpc.cancelWorksOrder({ woNo }).pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    yield* rpc.completeOperation(step).pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    yield* rpc.deleteJobOperation(step).pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    // The refused stop booked nothing and left the timer running.
    expect((yield* rpc.floorMachine({ machineCode: m2 })).timer?.id).toBe(last.id);
    expect((yield* reload).bookings).toHaveLength(0);

    yield* rpc.stopTimer({ timerId: first.id, goodQty: 900, completeOperation: true });
    expect((yield* stopLast).booking).toMatchObject({ goodQty: 1000 });
    expect(yield* reload).toMatchObject({
      operations: [{}, { id: op(m2), runHours: about(1) }],
      status: "complete",
    });
  });

  it("keeps who worked a run beside its operator, with no hours of their own", function* () {
    const { m1, operatorCode: ann, start, backdate } = yield* newJob();
    const ben = yield* newOperator;
    const cal = yield* newOperator;
    const run = yield* start("run");
    expect(run.helpers).toEqual([]);
    yield* rpc
      .setTimerHelpers({ timerId: run.id, operatorCodes: [ann] })
      .pipe(refusedAs("ValidationFailed"));
    const two = yield* rpc.setTimerHelpers({ timerId: run.id, operatorCodes: [ben, cal, ben] });
    expect(two.helpers.map((h) => h.code)).toEqual([ben, cal]);
    yield* backdate(run.id, 60);
    // A count carries on with everybody; whoever takes over is no longer the helper.
    const handed = yield* rpc.stopTimer({
      timerId: run.id,
      goodQty: 100,
      next: { kind: "run", operatorCode: ben },
    });
    expect(handed.booking).toMatchObject({ operatorCode: ann, goodQty: 100 });
    expect(handed.booking!.helperNames).toHaveLength(2);
    expect(handed.next!.helpers.map((h) => h.code)).toEqual([cal]);
    const alone = yield* rpc.setTimerHelpers({ timerId: handed.next!.id, operatorCodes: [] });
    expect(alone.helpers).toEqual([]);
    const last = yield* rpc.stopTimer({ timerId: handed.next!.id, goodQty: 50 });
    expect(last.booking!.helperNames).toEqual([]);
    // The Production Report names them beside whoever's hours they are.
    const lines = yield* rpc.productionReport({ from: today, to: today, machineCode: m1 });
    expect(lines.map((l) => [l.operatorCode, l.helperNames?.length])).toEqual(
      expect.arrayContaining([
        [ann, 2],
        [ben, 0],
      ]),
    );
  });

  it("leaves hand work to crew bookings", function* () {
    const { woNo, m1, start } = yield* newJob();
    yield* sql`UPDATE machines SET capabilities = '{assembler}' WHERE code = ${m1}`;
    expect((yield* rpc.floorJob({ machineCode: m1, woNo })).handWork).toBe(true);
    yield* start("run").pipe(refusedAs("InvalidState", "booked by crew"));
  });

  it("leaves an operation whose time is entered by hand to the office (WIPm003)", function* () {
    const { woNo, m1, op, start } = yield* newJob();
    const operationCode = yield* fixtures.referenceCode("operation_code", zz("MT").slice(0, 8), {
      manualTime: true,
    });
    yield* update("job_operations", { id: op(m1) }, { operationCode });
    expect((yield* rpc.floorJob({ machineCode: m1, woNo })).manualTime).toBe(true);
    yield* start("run").pipe(refusedAs("InvalidState", "entered by hand"));
  });

  it("times multi-op steps together on one machine, and nothing beside the rest", function* () {
    const a = yield* newJob();
    const machines = [a.m1, a.m2] as const;
    const b = yield* newJob({ machines });
    const c = yield* newJob({ machines });
    const operationCode = yield* fixtures.referenceCode("operation_code", zz("MO").slice(0, 8), {
      multiOp: true,
    });
    for (const job of [a, b]) {
      yield* update("job_operations", { id: job.op(a.m1) }, { operationCode });
    }
    expect((yield* rpc.floorJob({ machineCode: a.m1, woNo: a.woNo })).multiOp).toBe(true);
    const first = yield* a.start("run");
    expect(first.multiOp).toBe(true);
    const second = yield* b.start("run");
    // A step that is not multi-op waits for them, and one step is never timed twice.
    yield* c.start("run").pipe(refusedAs("InvalidState", "already running"));
    yield* a.start("run").pipe(refusedAs("InvalidState"));

    const machine = yield* rpc.floorMachine({ machineCode: a.m1 });
    expect(machine.timers.map((t) => t.id)).toEqual([first.id, second.id]);
    expect(machine.timedJobs.map((j) => j.woNo)).toEqual([a.woNo, b.woNo]);
    expect(machine.timer?.id).toBe(first.id);

    // Each stops into its own booking.
    yield* rpc.stopTimer({ timerId: first.id, goodQty: 10 });
    yield* rpc.stopTimer({ timerId: second.id, goodQty: 20 });
    expect((yield* a.reload).operations[0]!.bookedQty).toBe(10);
    expect((yield* b.reload).operations[0]!.bookedQty).toBe(20);

    // Once a single-op timer runs, a multi-op one waits too.
    const solo = yield* c.start("run");
    yield* a.start("run").pipe(refusedAs("InvalidState", "already running"));
    yield* rpc.discardTimer({ timerId: solo.id });
  });

  it("keeps a supplier's steps off the tablet, and timers out of a supplier's way", function* () {
    const { woNo, m2, op, start, reload } = yield* newJob();
    const supplierCode = yield* fixtures.supplier();
    yield* planStep(op(m2), today, 1);
    const startLast = start("run", { machineCode: m2, operationId: op(m2) });
    const sendOut = rpc.raiseOutworkOrder({
      operationId: op(m2),
      outsideProcessCode: "PRINT",
      supplierCode,
      quantity: 1000,
      price: 0.2,
      dueOn: day("2033-03-01"),
    });

    // A step being timed stays here.
    const onStep = yield* startLast;
    yield* sendOut.pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    yield* rpc
      .updateJobOperation({ operationId: op(m2), outsideProcessCode: "PRINT" })
      .pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    // Nor does its operation change: the timer started under the old operation's rules.
    const operationCode = yield* fixtures.referenceCode("operation_code", zz("OP"));
    yield* rpc
      .updateJobOperation({ operationId: op(m2), operationCode })
      .pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    yield* rpc.discardTimer({ timerId: onStep.id });

    const po = yield* sendOut;
    expect((yield* rpc.floorMachine({ machineCode: m2 })).jobs).toEqual([]);
    yield* rpc
      .floorJob({ machineCode: m2, woNo })
      .pipe(refusedAs("InvalidState", { message: `a supplier does that step of job ${woNo}` }));
    yield* startLast.pipe(refusedAs("InvalidState", "a supplier does this step"));

    // The supplier's last step back would complete the job under the first step's timer.
    const first = yield* start("run");
    const receive = rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId: po.lines[0]!.id, quantity: 1000 }],
    });
    yield* receive.pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    expect((yield* reload).operations[1]!.bookedQty).toBe(0);
    yield* rpc.stopTimer({ timerId: first.id, goodQty: 1000, completeOperation: true });
    yield* receive;
    expect((yield* reload).status).toBe("complete");
  });

  it("does not time a job whose whole item is bought, nor buy one being timed", function* () {
    const { customerCode, partId, woNo, m1, start } = yield* newJob();
    const supplierCode = yield* fixtures.supplier();
    const { lineId } = yield* salesOrder(customerCode, [{ partId, quantity: 1000 }]);
    yield* update("works_orders", { woNo }, { salesOrderLineId: lineId });
    const buy = rpc.raiseLineOrder({
      salesOrderLineId: lineId,
      supplierCode,
      quantity: 1000,
      price: 0.9,
      dueOn: day("2033-03-01"),
    });
    const timer = yield* start("setup");
    yield* buy.pipe(refusedAs("InvalidState", A_TIMER_RUNS));
    yield* rpc.discardTimer({ timerId: timer.id });

    const po = yield* buy;
    const bought = `being bought on PO ${po.poNo}`;
    yield* start("setup").pipe(refusedAs("InvalidState", bought));
    yield* rpc.floorJob({ machineCode: m1, woNo }).pipe(refusedAs("InvalidState", bought));
  });

  it("answers a retried stop, refuses a second one, and skips a timer too short", function* () {
    const { start, backdate, reload } = yield* newJob();
    const timer = yield* start("run");
    yield* backdate(timer.id, 60);
    const stop = { timerId: timer.id, goodQty: 50, idempotencyKey: zz("KEY") };
    const first = yield* rpc.stopTimer(stop);
    const retried = yield* rpc.stopTimer(stop);
    expect(retried.booking?.id).toBe(first.booking!.id);
    // Someone else stopping it meanwhile must not look as if their count was booked.
    yield* rpc
      .stopTimer({ timerId: timer.id, goodQty: 70, idempotencyKey: zz("KEY") })
      .pipe(refusedAs("InvalidState", { message: "the timer has already been stopped" }));
    const booked = (yield* reload).bookings;
    expect(booked.filter((b) => b.goodQty > 0)).toHaveLength(1);

    const slip = yield* start("down");
    expect(yield* rpc.stopTimer({ timerId: slip.id })).toMatchObject({
      booking: null,
      timer: { bookingId: null },
    });
    expect((yield* reload).bookings).toHaveLength(booked.length);
  });

  it("lets the office correct, back-date the stop of, or discard a timer", function* () {
    const { start, reload, hours } = yield* newJob();
    const other = yield* newOperator;
    const timer = yield* start("down", { downtimeReasonCode: "MACHINE" });
    const startedAt = new Date(Date.now() - 10 * 3_600_000);
    const fixed = yield* rpc.updateTimer({
      timerId: timer.id,
      kind: "setup",
      operatorCode: other,
      startedAt,
    });
    expect(fixed).toMatchObject({ kind: "setup", operatorCode: other, downtimeReasonCode: null });
    yield* rpc
      .updateTimer({ timerId: timer.id, startedAt: new Date(Date.now() + 3_600_000) })
      .pipe(refusedAs("ValidationFailed"));

    // Left running overnight: stopped at the time the work really ended.
    yield* rpc
      .stopTimer({ timerId: timer.id, stoppedAt: new Date(startedAt.getTime() - 60_000) })
      .pipe(refusedAs("ValidationFailed", { message: "the timer stopped before it started" }));
    const stoppedAt = new Date(startedAt.getTime() + 2 * 3_600_000);
    const stopped = yield* rpc.stopTimer({ timerId: timer.id, stoppedAt });
    expect(stopped.booking).toMatchObject({ operatorCode: other, bookedAt: stoppedAt });
    expect(yield* hours).toMatchObject({ setupHours: about(2) });
    const booked = (yield* reload).bookings.length;

    const mistake = yield* start("down");
    const discarded = yield* rpc.discardTimer({ timerId: mistake.id });
    expect(discarded).toMatchObject({ discarded: true, bookingId: null });
    expect((yield* reload).bookings).toHaveLength(booked);
    yield* rpc.discardTimer({ timerId: mistake.id }).pipe(refusedAs("InvalidState"));
  });

  it("links each account to one operator and times as that operator", function* () {
    const { m1, op, operatorCode } = yield* newJob();
    const user = yield* newStaff;
    const own = as(user);
    const mine = rpc.floorOperator().pipe(own);
    expect(yield* mine).toMatchObject({ operatorCode: null });
    const input = { machineCode: m1, operationId: op(m1), kind: "setup" } as const;
    yield* rpc.startTimer(input).pipe(own, refusedAs("ValidationFailed"));

    const link = rpc.linkMyOperator({ operatorCode });
    expect(yield* link.pipe(own)).toMatchObject({ operatorCode });
    const timer = yield* rpc.startTimer(input).pipe(own);
    expect(timer.operatorCode).toBe(operatorCode);
    yield* rpc.discardTimer({ timerId: timer.id }).pipe(own);
    const other = yield* newOperator;
    yield* rpc
      .startTimer({ ...input, operatorCode: other })
      .pipe(own, refusedAs("ValidationFailed", "signed in as"));
    yield* rpc
      .linkMyOperator({ operatorCode: other })
      .pipe(own, refusedAs("InvalidState", "already linked"));
    yield* link.pipe(as(yield* newStaff), refusedAs("InvalidState", "another account"));

    // The office moves the link, and takes it away.
    yield* rpc
      .setOperatorAccount({ operatorCode: other, email: user.email })
      .pipe(refusedAs("InvalidState"));
    yield* rpc.setOperatorAccount({ operatorCode, email: null });
    const links = yield* rpc.setOperatorAccount({ operatorCode: other, email: user.email });
    expect(links.find((l) => l.email === user.email)?.operatorCode).toBe(other);
    expect((yield* mine).operatorCode).toBe(other);
  });

  it("pauses and resumes a timer, and books its time less every pause", function* () {
    const { woNo, m1, m2, start, backdate, hours } = yield* newJob();
    const other = yield* newJob({ machines: [m1, m2] });
    const setup = yield* start("setup");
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
      });

    const paused = yield* rpc.pauseTimer({ timerId: setup.id, reason: "break" });
    expect(paused).toMatchObject({ pauseReason: "break", stoppedAt: null, held: false });
    expect(paused.pausedAt).not.toBeNull();
    yield* rpc
      .pauseTimer({ timerId: setup.id })
      .pipe(refusedAs("InvalidState", { message: "the timer is already paused" }));

    // A paused timer is still on the machine: the office sees it, and it holds the machine.
    const running = yield* rpc.runningTimers();
    expect(running.find((t) => t.id === setup.id)?.pausedAt).not.toBeNull();
    yield* other
      .start("run")
      .pipe(refusedAs("InvalidState", `a timer is already paused on ${m1} for job ${woNo}`));

    // A ten-minute break, from 50 to 40 minutes ago.
    yield* pausesAt([[50, null]]);
    expect(yield* rpc.resumeTimer({ timerId: setup.id })).toMatchObject({ pausedAt: null });
    yield* pausesAt([[50, 40]]);
    yield* rpc
      .resumeTimer({ timerId: setup.id })
      .pipe(refusedAs("InvalidState", { message: "the timer is not paused" }));
    const seen = (yield* rpc.floorMachine({ machineCode: m1 })).timer!;
    expect(seen.elapsedSeconds).toBeGreaterThan(50 * 60 - 5);
    expect(seen.elapsedSeconds).toBeLessThan(50 * 60 + 5);
    expect(seen.pausedSeconds).toBeCloseTo(600, -1);

    // Its start cannot be moved past its first pause; earlier is fine.
    yield* rpc
      .updateTimer({ timerId: setup.id, startedAt: new Date(Date.now() - 45 * 60_000) })
      .pipe(refusedAs("ValidationFailed"));

    // Paused again ten minutes ago, and stopped while paused: the pause ends at the stop.
    yield* rpc.pauseTimer({ timerId: setup.id, reason: "lunch" });
    yield* pausesAt([
      [50, 40],
      [10, null],
    ]);
    const stopped = yield* rpc.stopTimer({ timerId: setup.id });
    // 60 minutes less two pauses of 10.
    expect(yield* hours).toMatchObject({ setupHours: about(0.67) });
    expect(stopped.timer).toMatchObject({ pausedAt: null });

    // Downtime counts for as long as the machine is down.
    const down = yield* start("down");
    yield* rpc.pauseTimer({ timerId: down.id }).pipe(refusedAs("InvalidState"));
    yield* rpc.discardTimer({ timerId: down.id });
  });

  it("starts nothing on a job on hold, but lets what was running finish", function* () {
    const { woNo, m1, op, operatorCode, start, reload } = yield* newJob();
    const setup = yield* start("setup");
    yield* rpc.holdWorksOrder({ woNo, reason: "Customer is changing the print" });

    // The tablet has the reason to show.
    const seen = yield* rpc.floorJob({ machineCode: m1, woNo });
    expect(seen.hold).toMatchObject({ reason: "Customer is changing the print", heldOn: today });
    const onHold = { message: "job is on hold: Customer is changing the print" };
    // The setup can be stopped, or go down, but not go on to a run or be taken up again.
    yield* rpc
      .stopTimer({ timerId: setup.id, next: { kind: "run" } })
      .pipe(refusedAs("InvalidState", onHold));
    yield* rpc.pauseTimer({ timerId: setup.id });
    yield* rpc.resumeTimer({ timerId: setup.id }).pipe(refusedAs("InvalidState", onHold));
    yield* rpc.stopTimer({ timerId: setup.id });
    yield* start("run").pipe(refusedAs("InvalidState", onHold));
    // The office can still book what was made.
    yield* rpc.bookProduction({ operationId: op(m1), goodQty: 10, operatorCode });

    expect(yield* rpc.releaseWorksOrder({ woNo })).toMatchObject({ hold: null });
    const running = yield* start("run");
    // Held in the middle of a run, a count is still booked and the run carries on.
    yield* rpc.holdWorksOrder({ woNo, reason: "ZZ again" });
    const counted = yield* rpc.stopTimer({
      timerId: running.id,
      goodQty: 5,
      next: { kind: "run" },
    });
    expect(counted.next?.kind).toBe("run");
    yield* rpc.discardTimer({ timerId: counted.next!.id });

    // Completing leaves nothing on hold, and reopening doesn't bring the hold back.
    yield* rpc.completeWorksOrder({ woNo, reason: "ZZ done" });
    expect((yield* reload).hold).toBeNull();
    yield* rpc
      .holdWorksOrder({ woNo, reason: "ZZ too late" })
      .pipe(refusedAs("InvalidState", { message: "job is complete" }));
    expect((yield* rpc.reopenWorksOrder({ woNo })).hold).toBeNull();
  });

  it("stops a timer for now and books its time with the next one on the step", function* () {
    const { woNo, m1, start, reload, backdate, hours } = yield* newJob();
    const run = yield* start("run");
    yield* backdate(run.id, 30);
    // Five minutes of it was a break.
    yield* rpc.pauseTimer({ timerId: run.id, reason: "other_job" });
    yield* sql`
      UPDATE production_timer_pauses SET started_at = now() - interval '5 minutes'
WHERE timer_id = ${run.id}
`;
    const held = yield* rpc.holdTimer({ timerId: run.id, idempotencyKey: "zz-hold" });
    expect(held).toMatchObject({ held: true, bookingId: null, discarded: false });
    expect(held.stoppedAt).not.toBeNull();
    expect(held.elapsedSeconds).toBeCloseTo(25 * 60, -1);
    // A retried press is told it worked; another is refused.
    expect((yield* rpc.holdTimer({ timerId: run.id, idempotencyKey: "zz-hold" })).id).toBe(run.id);
    yield* rpc.holdTimer({ timerId: run.id }).pipe(refusedAs("InvalidState"));

    // Nothing is booked, the machine is free, and the step shows the time kept for it.
    expect((yield* reload).bookings).toHaveLength(0);
    expect(yield* rpc.floorMachine({ machineCode: m1 })).toMatchObject({ timer: null });
    const job = yield* rpc.floorJob({ machineCode: m1, woNo });
    expect(job).toMatchObject({ heldRunSeconds: expect.closeTo(25 * 60, -1), heldSetupSeconds: 0 });

    // Setup held too, then the run again: stopping it books all of it, once.
    const setup = yield* start("setup");
    yield* backdate(setup.id, 12);
    yield* rpc.holdTimer({ timerId: setup.id });
    const next = yield* start("run");
    yield* backdate(next.id, 15);
    const stopped = yield* rpc.stopTimer({ timerId: next.id, goodQty: 100 });
    expect(stopped.booking).toMatchObject({ goodQty: 100 });
    expect(yield* hours).toMatchObject({ runHours: about(0.67), setupHours: about(0.2) });
    const timers = yield* sql<{ id: number; bookingId: number | null }>`
      SELECT id, booking_id AS "bookingId" FROM production_timers
WHERE id IN (${run.id}, ${setup.id}, ${next.id})
`;
    expect(new Set(timers.map((t) => t.bookingId))).toEqual(new Set([stopped.booking!.id]));
    const after = yield* rpc.floorJob({ machineCode: m1, woNo });
    expect(after).toMatchObject({ heldRunSeconds: 0, heldSetupSeconds: 0 });
    expect((yield* reload).bookings.filter((b) => b.goodQty > 0)).toHaveLength(1);

    // Downtime is booked, not kept.
    const down = yield* start("down");
    yield* rpc.holdTimer({ timerId: down.id }).pipe(refusedAs("InvalidState"));
    yield* rpc.discardTimer({ timerId: down.id });
  });

  /** A clock put at set times, whatever the time is now: 12/31/26 and 01/01/27 at the plant. */
  const at = (wall: string) => plantInstant(wall)!;
  const clock = (timerId: number, from: string, to?: string) =>
    update(
      "production_timers",
      { id: timerId },
      { startedAt: at(from), stoppedAt: to === undefined ? null : at(to) },
    );
  /** What was booked on a job: whose hours they are, and the day they count on. */
  const daysOf = ({ bookings }: Effect.Success<ReturnType<typeof rpc.getWorksOrder>>) =>
    bookings
      .map((b) => ({
        operator: b.operatorCode,
        on: businessDate(b.bookedAt),
        hours: b.setupHours + b.runHours + b.downHours,
        good: b.goodQty,
      }))
      .sort((a, b) => a.on.localeCompare(b.on) || b.hours - a.hours);

  it("books time stopped for now to whoever ran it, on the day they did", function* () {
    const { operatorCode, start, reload } = yield* newJob();
    const secondShift = yield* newOperator;
    const first = yield* start("run");
    yield* rpc.holdTimer({ timerId: first.id });
    yield* clock(first.id, "2026-12-30T12:00", "2026-12-30T15:00");
    // The second shift ran some of it the day before too, and some of it past midnight.
    const before = yield* start("run", { operatorCode: secondShift });
    yield* rpc.holdTimer({ timerId: before.id });
    yield* clock(before.id, "2026-12-30T22:00", "2026-12-31T00:30");

    const last = yield* start("run", { operatorCode: secondShift });
    yield* clock(last.id, "2026-12-31T09:00");
    const stopped = yield* rpc.stopTimer({
      timerId: last.id,
      goodQty: 400,
      stoppedAt: at("2026-12-31T09:30"),
    });
    expect(stopped.booking).toMatchObject({ operatorCode: secondShift, goodQty: 400 });
    expect(daysOf(yield* reload)).toEqual([
      { operator: operatorCode, on: "2026-12-30", hours: 3, good: 0 },
      { operator: secondShift, on: "2026-12-30", hours: 2, good: 0 },
      { operator: secondShift, on: "2026-12-31", hours: 1, good: 400 },
    ]);
  });

  it("books a clock that ran past midnight on each day it ran", function* () {
    const { m1, operatorCode, start, reload } = yield* newJob();
    const helper = yield* newOperator;
    const run = yield* start("run");
    yield* rpc.setTimerHelpers({ timerId: run.id, operatorCodes: [helper] });
    yield* rpc.pauseTimer({ timerId: run.id });
    yield* rpc.resumeTimer({ timerId: run.id });
    yield* clock(run.id, "2026-12-31T21:00");
    const halfHour = { startedAt: at("2026-12-31T22:00"), endedAt: at("2026-12-31T22:30") };
    yield* update("production_timer_pauses", { timerId: run.id }, halfHour);
    const stop = {
      timerId: run.id,
      goodQty: 200,
      stoppedAt: at("2027-01-01T02:00"),
      idempotencyKey: zz("KEY"),
    };
    const stopped = yield* rpc.stopTimer(stop);
    // What it made is counted when it is counted; the hours are on the days they were worked.
    const split = [
      { operator: operatorCode, on: "2026-12-31", hours: 2.5, good: 0 },
      { operator: operatorCode, on: "2027-01-01", hours: 2, good: 200 },
    ];
    const job = yield* reload;
    expect(daysOf(job)).toEqual(split);
    expect(job.bookings.map((b) => b.helperNames.length)).toEqual([1, 1]);
    expect(stopped.booking).toMatchObject({ goodQty: 200, runHours: 2 });
    expect(stopped.timer.bookingId).toBe(stopped.booking!.id);
    expect((yield* rpc.stopTimer(stop)).booking!.id).toBe(stopped.booking!.id);
    expect(daysOf(yield* reload)).toEqual(split);

    const hours = yield* rpc.planHours({ from: day("2026-12-31"), to: day("2027-01-01") });
    expect(hours.filter((h) => h.machineCode === m1)).toMatchObject([
      // Labour hours: the step runs with two people.
      { day: "2026-12-31", bookedHours: 5 },
      { day: "2027-01-01", bookedHours: 4 },
    ]);

    // Stopped seconds after midnight: all its time is the day before's, with its reason.
    const down = yield* start("down", { downtimeReasonCode: "FORKLIFT" });
    yield* clock(down.id, "2026-12-31T23:00");
    const up = yield* rpc.stopTimer({
      timerId: down.id,
      stoppedAt: new Date(at("2027-01-01T00:00").getTime() + 5000),
    });
    expect(up.booking).toMatchObject({ downHours: 1, downtimeReasonCode: "FORKLIFT" });
    expect(businessDate(up.booking!.bookedAt)).toBe("2026-12-31");
    expect(up.timer.bookingId).toBe(up.booking!.id);
  });

  it("refuses a clock stopped in the future, or on for months", function* () {
    const { operatorCode, start, reload } = yield* newJob();
    const { id: timerId } = yield* start("run");
    const inAYear = new Date(Date.now() + 365 * 86_400_000);
    const ahead = { message: "the timer cannot stop in the future: check the date and the year" };
    yield* rpc
      .stopTimer({ timerId, goodQty: 0, stoppedAt: inAYear })
      .pipe(refusedAs("ValidationFailed", ahead));
    yield* rpc
      .holdTimer({ timerId, stoppedAt: inAYear })
      .pipe(refusedAs("ValidationFailed", ahead));
    const yearBack = new Date(Date.now() - 365 * 86_400_000);
    yield* rpc.updateTimer({ timerId, startedAt: yearBack }).pipe(
      refusedAs("ValidationFailed", {
        message: "that start is 8,760 hours ago: check the date and the year",
      }),
    );

    // Left on since then all the same: it books nothing until somebody says when it stopped.
    yield* clock(timerId, "2026-01-01T09:00");
    const stop = { timerId, goodQty: 10, stoppedAt: at("2026-12-31T09:00") };
    yield* rpc
      .stopTimer(stop)
      .pipe(
        refusedAs("ValidationFailed", "that books 8,735 hours, and a clock books at most 1,000"),
      );
    expect((yield* reload).bookings).toHaveLength(0);
    yield* rpc.stopTimer({ ...stop, workedMinutes: 90 });
    expect(daysOf(yield* reload)).toEqual([
      // The hours on the day it ran, the count on the day somebody stopped it.
      { operator: operatorCode, on: "2026-01-01", hours: 1.5, good: 0 },
      { operator: operatorCode, on: "2026-12-31", hours: 0, good: 10 },
    ]);
  });

  it("counts a clock left on overnight on the day it is stopped, and its hours before", function* () {
    const { operatorCode, start, reload } = yield* newJob();
    const left = (kind: "setup" | "run") =>
      Effect.gen(function* () {
        const timer = yield* start(kind);
        yield* clock(timer.id, "2026-12-30T22:00");
        return timer.id;
      });
    const stoppedAt = at("2026-12-31T09:00");
    // A setup makes nothing, so all there is to book is on the day it ran.
    const setup = yield* rpc.stopTimer({
      timerId: yield* left("setup"),
      stoppedAt,
      workedMinutes: 30,
    });
    expect(businessDate(setup.booking!.bookedAt)).toBe("2026-12-30");
    // Three hours from 10 p.m. were worked past midnight: the count is with the hour after it.
    const run = yield* rpc.stopTimer({
      timerId: yield* left("run"),
      goodQty: 40,
      stoppedAt,
      workedMinutes: 180,
    });
    expect(run.booking).toMatchObject({ goodQty: 40, runHours: 1 });
    expect(run.timer.bookingId).toBe(run.booking!.id);
    expect(daysOf(yield* reload)).toEqual([
      { operator: operatorCode, on: "2026-12-30", hours: 2, good: 0 },
      { operator: operatorCode, on: "2026-12-30", hours: 0.5, good: 0 },
      { operator: operatorCode, on: "2026-12-31", hours: 1, good: 40 },
    ]);
  });

  it("names three of the jobs a start would be booked twice over, and counts the rest", () => {
    expect(overBookedText("ZZM1", 30, [90001])).toBe(
      "ZZM1 already has 30 min counted after that start, on job 90001: those hours would be booked twice.",
    );
    expect(overBookedText("ZZM1", 120, [90001, 90002, 90003, 90004, 90005])).toContain(
      "already has 2 h counted after that start, on jobs 90001, 90002, 90003 and 2 more:",
    );
  });

  it("asks before a start goes back over time another clock counted there", function* () {
    const { m1, start, woNo } = yield* newJob();
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const first = yield* start("run");
    yield* rpc.updateTimer({ timerId: first.id, startedAt: ago(300) });
    yield* rpc.stopTimer({ timerId: first.id, goodQty: 10, stoppedAt: ago(90) });
    const second = yield* start("run");
    // Back to when the first one stopped is fine; further is asked about.
    yield* rpc.updateTimer({ timerId: second.id, startedAt: ago(90) });
    const over = { timerId: second.id, startedAt: ago(180) };
    yield* rpc.updateTimer(over).pipe(
      refusedAs("InvalidState", {
        entity: BOOKED_TIME,
        message: `${m1} already has 1 h 30 min counted after that start, on job ${woNo}: those hours would be booked twice.`,
      }),
    );
    const moved = yield* rpc.updateTimer({ ...over, overBooked: true });
    expect(moved.startedAt).toEqual(over.startedAt);
    yield* rpc.discardTimer({ timerId: second.id });
  });

  it("counts a correction on the day of the booking it corrects", function* () {
    const { m1, op, operatorCode } = yield* newJob();
    const yesterday = daysFrom(today, -1);
    const booking = yield* rpc.bookProduction({
      operationId: op(m1),
      goodQty: 100,
      runHours: 3,
      operatorCode,
      bookedAt: at(`${yesterday}T15:00`),
    });
    const correction = yield* rpc.correctBooking({
      bookingId: booking.id,
      goodQty: -40,
      runHours: -1,
    });
    expect(correction.bookedAt).toEqual(booking.bookedAt);
    const again = yield* rpc.correctBooking({ bookingId: correction.id, goodQty: -5 });
    expect(again.bookedAt).toEqual(booking.bookedAt);
    expect((yield* rpc.floorMachine({ machineCode: m1 })).output).toMatchObject({
      goodQty: 0,
      runHours: 0,
    });
    const days = yield* rpc.planHours({ from: yesterday, to: today });
    expect(days.filter((d) => d.machineCode === m1 && d.bookedHours !== 0)).toMatchObject([
      { day: yesterday, bookedHours: 4 },
    ]);

    // However wrong a booking is, one correction undoes it.
    yield* update("production_bookings", { id: booking.id }, { runHours: 8759.55 });
    yield* update("job_operations", { id: op(m1) }, { runHours: 8758.55 });
    const undone = yield* rpc.correctBooking({ bookingId: booking.id, runHours: -8758.55 });
    expect(undone.runHours).toBe(-8758.55);
  });
});
