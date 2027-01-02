import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { newOperator, newOrder, planStep, purchaseOrder } from "./records.ts";
import {
  as,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  staffNamed,
  suite,
  update,
  zz,
} from "./support.ts";

/**
 * Planning while other people work: nobody's change is written over unseen, a bulk move goes
 * back exactly as it was, a shipped order's job leaves the plan, and goods that slip past the
 * day a job runs are flagged and told.
 */

/** Mondays and Tuesdays nobody else's tests plan on. */
const MON = day("2034-06-05");
const TUE = day("2034-06-06");
const WED = day("2034-06-07");
const THU = day("2034-06-08");

/** Two machines for the same work, with their own setup and speed. */
const twins = Effect.gen(function* () {
  const operation = yield* fixtures.referenceCode("operation_code", "ZZTW");
  const machine = (setupMinutes: number, runSpeed: number, operators: number) =>
    fixtures.machineWith({ operationCode: operation, setupMinutes, runSpeed, operators });
  return { a: yield* machine(30, 1000, 2), b: yield* machine(45, 500, 1) };
});

/** An order for 1,000 with a job over `machines`, due 2034-06-16. */
const orderJob = (machines: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { lineId, woNo } = yield* newOrder({ dueOn: day("2034-06-16") }, { machines });
    const steps = rpc.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.operations));
    return { lineId, woNo, steps, ops: yield* steps };
  });

suite("planning with other people", (it) => {
  it("never saves a setup typed for one machine on another", function* () {
    const { a, b } = yield* twins;
    const { ops, steps, woNo } = yield* orderJob([a]);
    const [step] = ops;
    const opened = { machineCode: a, setupMinutes: 30 };
    // Someone else moves the step while the form is open.
    yield* rpc.updateJobOperation({ operationId: step!.id, machineCode: b });
    yield* rpc
      .updateJobOperation({ operationId: step!.id, setupMinutes: 47, opened })
      .pipe(refusedAs("InvalidState", "changed the machine"));
    expect((yield* steps)[0]).toMatchObject({ machineCode: b, setupMinutes: 45 });

    // Meant for the machine it is on now, it saves.
    yield* rpc.updateJobOperation({
      operationId: step!.id,
      setupMinutes: 47,
      opened: { machineCode: b, setupMinutes: 45 },
    });
    expect((yield* steps)[0]!.setupMinutes).toBe(47);

    yield* rpc.updateWorksOrder({ woNo, jobNotes: "ZZ theirs" });
    yield* rpc
      .updateWorksOrder({ woNo, jobNotes: "ZZ mine", opened: { jobNotes: "" } })
      .pipe(refusedAs("InvalidState", "changed the job notes"));
    const hold = (reason: string) => rpc.holdWorksOrder({ woNo, reason, opened: { reason: null } });
    yield* hold("ZZ waiting for ink");
    yield* hold("ZZ no pallets").pipe(refusedAs("InvalidState", "changed the reason"));
  });

  it("refuses a day picked for a step someone else has moved", function* () {
    const { a } = yield* twins;
    const { ops, steps, woNo } = yield* orderJob([a]);
    const id = ops[0]!.id;
    yield* planStep(id, TUE);
    const was = { plannedOn: MON, machineCode: a };
    const now = `job ${woNo} is now on ${a}, 06/06/34`;
    for (const change of [
      rpc.moveOperation({ operationId: id, plannedOn: THU, was }),
      rpc.planOperation({ operationId: id, plannedOn: THU, was }),
      rpc.unplanOperation({ operationId: id, was }),
      rpc.replanWorksOrder({ woNo, startOn: THU, was: [{ operationId: id, ...was }] }),
    ]) {
      yield* change.pipe(refusedAs("InvalidState", now));
    }
    expect((yield* steps)[0]!.plannedOn).toBe(TUE);
    yield* rpc.moveOperation({
      operationId: id,
      plannedOn: THU,
      was: { plannedOn: TUE, machineCode: a },
    });
    expect((yield* steps)[0]!.plannedOn).toBe(THU);

    const crew = (code: string) =>
      rpc.setMachineCrew({ weekOf: MON, machineCode: a, operatorCodes: [code], was: [] });
    yield* crew(yield* newOperator);
    yield* crew(yield* newOperator).pipe(refusedAs("InvalidState"));
  });

  it("puts a bulk move back exactly: days, order, machine and its standards", function* () {
    const { a, b } = yield* twins;
    const next = yield* fixtures.machine();
    const first = yield* orderJob([a, next]);
    const second = yield* orderJob([a]);
    yield* planStep(first.ops[0]!.id, MON, 2);
    yield* planStep(first.ops[1]!.id, TUE);
    yield* planStep(second.ops[0]!.id, MON, 1);
    // Set by hand on this job, so not the machine's own.
    yield* rpc.updateJobOperation({ operationId: first.ops[0]!.id, setupMinutes: 12 });
    yield* update("job_operations", { id: first.ops[0]!.id }, { dateLocked: true });
    const kept = Effect.all([first.steps, second.steps]);
    const before = yield* kept;

    const { moved, undo } = yield* rpc.applyPlanMoves({
      moves: [
        { operationId: first.ops[0]!.id, plannedOn: WED, machineCode: b },
        { operationId: second.ops[0]!.id, plannedOn: null },
      ],
    });
    expect(moved).toBe(2);
    const after = yield* kept;
    expect(after[0][0]).toMatchObject({ machineCode: b, setupMinutes: 45, plannedOn: WED });
    // Pushed after it, though nobody asked for it by name: it goes back too.
    expect(after[0][1]!.plannedOn).toBe(THU);

    yield* rpc.undoPlanMoves({ steps: [undo[0]!, ...undo.slice(1)] });
    expect(yield* kept).toEqual(before);

    // Moved on since by someone else: the undo changes nothing.
    const again = yield* rpc.applyPlanMoves({
      moves: [{ operationId: second.ops[0]!.id, plannedOn: TUE }],
    });
    yield* planStep(second.ops[0]!.id, THU);
    yield* rpc
      .undoPlanMoves({ steps: [again.undo[0]!, ...again.undo.slice(1)] })
      .pipe(refusedAs("InvalidState"));
    expect((yield* second.steps)[0]!.plannedOn).toBe(THU);
  });

  it("takes a job off the plan once its order has shipped", function* () {
    const { a } = yield* twins;
    const shipped = yield* orderJob([a]);
    const open = yield* orderJob([a]);
    const longAgo = day("2025-01-06");
    yield* planStep(shipped.ops[0]!.id, longAgo);
    yield* planStep(open.ops[0]!.id, longAgo);
    const seen = Effect.gen(function* () {
      const mine = (rows: ReadonlyArray<{ readonly woNo: number }>) =>
        rows.filter((r) => r.woNo === shipped.woNo || r.woNo === open.woNo).map((r) => r.woNo);
      const schedule = yield* rpc.machineSchedule({ machineCode: a, from: longAgo, to: longAgo });
      return [mine(schedule.operations), mine(yield* rpc.planArrears({ before: MON }))];
    });
    const both = [shipped.woNo, open.woNo];
    expect(yield* seen).toEqual([both, both]);
    yield* update("sales_order_lines", { id: shipped.lineId }, { despatchedQty: 1000 });
    expect(yield* seen).toEqual([[open.woNo], [open.woNo]]);
    const list = yield* rpc.listWorksOrders({ shippedInFull: true });
    expect(list.map((w) => w.woNo)).toContain(shipped.woNo);
    expect(list.map((w) => w.woNo)).not.toContain(open.woNo);

    // One making goods again shipped the first time round: it stays.
    const complaintId = yield* insert("complaints", {
      customerCode: yield* fixtures.customer(),
      reasonCode: "LATE",
      raisedOn: "2034-06-01",
    });
    yield* insert("complaint_links", { complaintId, woNo: shipped.woNo });
    expect(yield* seen).toEqual([both, both]);
  });

  it("keeps what is done on the week and sets hours planned beside hours booked", function* () {
    const { a } = yield* twins;
    const { ops } = yield* orderJob([a]);
    const id = ops[0]!.id;
    yield* planStep(id, MON);
    yield* insert("production_bookings", {
      jobOperationId: id,
      goodQty: 1000,
      setupHours: 0.5,
      runHours: 1.5,
      operatorCode: yield* newOperator,
      bookedAt: "2034-06-06 18:00Z",
    });
    yield* update("job_operations", { id }, { completedAt: new Date(), bookedQty: 1000 });
    const week = { machineCode: a, from: MON, to: THU };
    expect((yield* rpc.machineSchedule(week)).operations).toEqual([]);
    const { operations } = yield* rpc.machineSchedule({ ...week, doneFrom: MON });
    expect(operations).toMatchObject([{ operationId: id, estimatedHours: 0, wholeHours: 2.5 }]);
    expect((yield* rpc.machineSchedule({ ...week, doneFrom: TUE })).operations).toEqual([]);

    const hours = (yield* rpc.planHours({ from: MON, to: THU })).filter((h) => h.machineCode === a);
    // Half an hour's setup, and two people running for an hour and a half.
    expect(hours).toMatchObject([
      { day: MON, steps: 1, doneSteps: 1, plannedHours: 2.5, bookedHours: 0 },
      { day: TUE, steps: 0, doneSteps: 0, plannedHours: 0, bookedHours: 3.5 },
    ]);
  });

  it("flags and tells the planner of outside work due back after the next step runs", function* () {
    const user = yield* staffNamed("ZZ Planner", ["production"]);
    const { a } = yield* twins;
    const { ops, woNo } = yield* orderJob([yield* fixtures.machine(), a]);
    const process = yield* fixtures.referenceCode("outside_process", zz("X"));
    yield* rpc.updateJobOperation({ operationId: ops[0]!.id, outsideProcessCode: process });
    yield* planStep(ops[1]!.id, WED);
    const outsideWork = {
      description: "ZZ outside work",
      quantity: 1000,
      price: 1,
      unitCode: "EAC",
      dueOn: TUE,
      worksOrderNo: woNo,
      jobOperationId: ops[0]!.id,
    };
    const { poNo, lineId } = yield* purchaseOrder(yield* fixtures.supplier(), [outsideWork], {
      type: "sundry",
      category: "out_work",
    });
    const atRisk = rpc
      .jobsAtRisk({ asOf: MON, limit: 50 })
      .pipe(Effect.map((r) => r.arrivesLate!.rows.filter((x) => x.woNo === woNo)));
    const told = rpc.listNotifications({}).pipe(
      as(user),
      Effect.map((page) =>
        page.notifications
          .filter((n) => n.recordKey === String(woNo))
          .map((n) => n.excerpt)
          // Not the notice that the job is new.
          .filter((text) => text.startsWith("Its outside work")),
      ),
    );
    const eta = (etaOn: IsoDate) =>
      rpc.setExpectedDeliveryEta({ poLineIds: [lineId], etaOn, etaPart: null, note: "" });

    // Due back on the very day is in time.
    yield* eta(WED);
    expect(yield* atRisk).toEqual([]);
    expect(yield* told).toEqual([]);

    yield* eta(THU);
    expect(yield* atRisk).toMatchObject([
      {
        waitsFor: "outwork",
        poNo,
        expectedOn: THU,
        plannedOn: WED,
        machineCode: a,
        daysLate: 1,
      },
    ]);
    expect(yield* told).toEqual([
      expect.stringMatching(
        /^Its outside work \(PO \d+\) is now due back 06\/08\/34, after .* on 06\/07\/34\.$/,
      ),
    ]);
    // Later still is said again; sooner, though still late, is not.
    yield* eta(day("2034-06-09"));
    yield* eta(THU);
    expect(yield* told).toHaveLength(2);
  });
});
