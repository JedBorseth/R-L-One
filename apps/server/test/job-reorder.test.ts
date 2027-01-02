import { expect } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { describe, it as test } from "vitest";
import type { CalendarView } from "../src/production/Calendar.ts";
import { type ReorderStep, reorderedPlan, reorderedSeqs } from "../src/production/reorder.ts";
import { newStockJob } from "./records.ts";
import { day, fixtures, refusedAs, rpc, sql, suite, update, zz } from "./support.ts";

/**
 * Changing the order of a job's steps (`reorderJobOperations`): what may move, and what moves
 * with it.
 */

// ---------------------------------------------------------------------------------------
// The plan and the step numbers, without a database

/** Every machine works Tuesday to Friday; Monday is a catch-up day. March 2033: the 1st is a Tuesday. */
const view: CalendarView = {
  day: (_machine, iso) => {
    const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay();
    return { hours: weekday === 0 || weekday === 6 ? 0 : 8, catchUp: weekday === 1 };
  },
};
const TODAY = "2033-02-01";

const step = (id: number, plannedOn: string | null, more: Partial<ReorderStep> = {}) =>
  ({
    id,
    seq: id * 10,
    machineCode: `ZZ${id}`,
    resourceCode: `ZZ${id}`,
    complete: false,
    outside: false,
    dueBackOn: null,
    plannedOn,
    sequenceOnDay: null,
    dateLocked: false,
    ...more,
  }) satisfies ReorderStep;

/** Each step's planned day and run-order place after the steps go in the order `to`. */
const planned = (before: ReadonlyArray<ReorderStep>, to: ReadonlyArray<number>, today = TODAY) => {
  const after = to.map((id) => before.find((s) => s.id === id)!);
  const plan = reorderedPlan(before, after, view, today);
  if (plan._tag === "LockedDay") return `${plan.step.id} after locked ${plan.locked.id}`;
  return after.map((s) => {
    const slot = plan.slots.get(s.id);
    const place = slot?.sequenceOnDay ? `#${slot.sequenceOnDay}` : "";
    return `${s.id} ${slot?.plannedOn?.slice(5) ?? "-"}${place}`;
  });
};

const numbers = (seqs: ReadonlyArray<number>, to: ReadonlyArray<number>) => {
  const before = seqs.map((seq, i) => step(i + 1, null, { seq }));
  const after = to.map((id) => before.find((s) => s.id === id)!);
  const found = reorderedSeqs(after);
  return after.map((s) => found.get(s.id));
};

describe("the plan after a reorder", () => {
  test("the steps that changed place share out the days they had", () => {
    const steps = [
      step(1, "2033-03-01"),
      step(2, "2033-03-02"),
      step(3, "2033-03-03"),
      step(4, "2033-03-09"),
    ];
    expect(planned(steps, [1, 4, 2, 3])).toEqual(["1 03-01", "4 03-02", "2 03-03", "3 03-09"]);
    expect(planned(steps, [2, 1, 3, 4])).toEqual(["2 03-01", "1 03-02", "3 03-03", "4 03-09"]);
  });

  test("a step with no day keeps none", () => {
    const steps = [step(1, "2033-03-01"), step(2, null), step(3, "2033-03-03")];
    expect(planned(steps, [3, 2, 1])).toEqual(["3 03-01", "2 -", "1 03-03"]);
  });

  test("a changed day goes to the end of that day's run order; an unchanged one keeps its place", () => {
    const steps = [
      step(1, "2033-03-01", { sequenceOnDay: 4 }),
      step(2, "2033-03-02", { sequenceOnDay: 2 }),
      step(3, "2033-03-02", { sequenceOnDay: 7 }),
    ];
    expect(planned(steps, [2, 1, 3])).toEqual(["2 03-01", "1 03-02", "3 03-02#7"]);
    expect(planned(steps, [1, 3, 2])).toEqual(["1 03-01#4", "3 03-02#7", "2 03-02#2"]);
  });

  test("two steps on one machine and day swap places in its run order", () => {
    const on = { resourceCode: "ZZR" };
    const steps = [
      step(1, "2033-03-01", { ...on, sequenceOnDay: 3 }),
      step(2, "2033-03-01", { ...on, sequenceOnDay: 5 }),
    ];
    expect(planned(steps, [2, 1])).toEqual(["2 03-01#3", "1 03-01#5"]);
    const half = [steps[0]!, step(2, "2033-03-01", on)];
    expect(planned(half, [2, 1])).toEqual(["2 03-01#3", "1 03-01"]);
  });

  test("a locked day stays: a step now ahead of it is brought forward, one behind it waits", () => {
    const steps = [
      step(1, "2033-03-01"),
      step(2, "2033-03-03", { dateLocked: true }),
      step(3, "2033-03-08"),
    ];
    // 3 takes a day before the lock; 1 was already before it.
    expect(planned(steps, [1, 3, 2])).toEqual(["1 03-01", "3 03-02", "2 03-03"]);
    // 1 now follows the lock.
    expect(planned(steps, [2, 1, 3])).toEqual(["2 03-03", "1 03-04", "3 03-08"]);
    // Nothing can be done before a day that has come.
    expect(planned(steps, [1, 3, 2], "2033-03-03")).toBe("3 after locked 2");
  });

  test("work at a supplier is waited for, and what goes ahead of it is brought forward", () => {
    const steps = [
      step(1, "2033-03-01"),
      step(2, null, { outside: true, dueBackOn: "2033-03-09" }),
      step(3, "2033-03-10"),
    ];
    expect(planned(steps, [2, 1, 3])).toEqual(["2 -", "1 03-10", "3 03-10"]);
    expect(planned(steps, [1, 3, 2])).toEqual(["1 03-01", "3 03-08", "2 -"]);
    // A late purchase order is the supplier's to move: the step keeps its day.
    expect(planned(steps, [1, 3, 2], "2033-03-09")).toEqual(["1 03-01", "3 03-10", "2 -"]);
  });

  test("later steps move only when the ones ahead of them now finish later", () => {
    const steps = [
      step(1, "2033-03-01"),
      step(2, "2033-03-02", { dateLocked: true }),
      step(3, "2033-03-02"),
      step(4, null),
    ];
    expect(planned(steps, [2, 1, 3, 4])).toEqual(["2 03-02", "1 03-03", "3 03-04", "4 -"]);
  });
});

describe("the step numbers after a reorder", () => {
  test("only the steps that moved are renumbered", () => {
    expect(numbers([10, 20, 30, 40], [1, 4, 2, 3])).toEqual([10, 15, 20, 30]);
    expect(numbers([10, 20, 30], [1, 3, 2])).toEqual([10, 15, 20]);
    expect(numbers([10, 20, 30], [2, 3, 1])).toEqual([20, 30, 40]);
    expect(numbers([10, 20], [2, 1])).toEqual([5, 10]);
  });

  test("with no number free they go on from the highest, and never take one in use", () => {
    expect(numbers([1, 2, 3], [1, 3, 2])).toEqual([1, 13, 23]);
    for (const to of [
      [4, 3, 2, 1],
      [2, 1, 4, 3],
      [3, 1, 4, 2],
      [2, 4, 1, 3],
    ]) {
      for (const seqs of [
        [10, 20, 30, 40],
        [1, 2, 3, 4],
        [5, 10, 11, 900],
      ]) {
        const got = numbers(seqs, to) as Array<number>;
        expect([...got].sort((a, b) => a - b)).toEqual(got);
        expect(new Set(got).size).toBe(4);
        // Saved one at a time, a new number must not be one a step still has.
        got.forEach((n, i) => {
          if (n !== seqs[to[i]! - 1]) expect(seqs).not.toContain(n);
        });
      }
    }
  });
});

// ---------------------------------------------------------------------------------------
// The call

/** A stock job for 1000 over three made-up machines, planned on three days in a row. */
const newJob = Effect.gen(function* () {
  const made = yield* newStockJob({ dueOn: day("2040-03-09") }, { machines: 3 });
  const { woNo, job, reload } = made;
  const reorder = (from: ReadonlyArray<number>, to: ReadonlyArray<number>) =>
    rpc.reorderJobOperations({
      woNo,
      from: from as [number, ...Array<number>],
      to: to as [number, ...Array<number>],
    });
  const [a, b, c] = job.operations.map((o) => o.id) as [number, number, number];
  /** The steps in the order they are in now. */
  const steps = Effect.map(reload, (now) => now.operations.map((o) => o.id));
  return { ...made, reorder, steps, a, b, c };
});

suite("reordering a job's steps", (it) => {
  it("moves a step added in the wrong place, with its plan and the current step", function* () {
    const { woNo, job, a, b, c, reorder, reload } = yield* newJob;
    const [day1, day2, day3] = job.operations.map((o) => o.plannedOn!);
    const added = yield* rpc.addJobOperation({
      woNo,
      seq: 50,
      machineCode: yield* fixtures.machine(),
    });
    const after = yield* reorder([a, b, c, added.id], [added.id, a, b, c]);
    // The others keep their numbers; the job keeps its days, in the new order.
    expect(after).toMatchObject([
      { id: added.id, seq: 10, plannedOn: day1, step: { state: "current" } },
      { id: a, seq: 20, plannedOn: day2, step: { state: "later" } },
      { id: b, seq: 30, plannedOn: day3, step: { state: "later" } },
      { id: c, seq: 40, plannedOn: added.plannedOn, step: { state: "later" } },
    ]);
    expect((yield* reload).nextMachineCode).toBe(added.machineCode);

    // One change per step in History, with no number in between.
    const changes = yield* sql`
      SELECT record_id AS record, changes->'seq' AS seq FROM change_history
      WHERE root_table = 'works_orders' AND root_id = ${String(woNo)}
      AND table_name = 'job_operations' AND action = 'update' AND changes ? 'seq'
    `;
    expect(changes).toEqual([{ record: String(added.id), seq: [50, 10] }]);
  });

  it("refuses an order worked out from steps that have changed", function* () {
    const { woNo, m1, a, b, c, reorder, steps } = yield* newJob;
    const added = yield* rpc.addJobOperation({ woNo, seq: 50, machineCode: m1 });
    const swapped = reorder([a, b, c], [b, a, c]);
    // Added.
    yield* swapped.pipe(refusedAs("JobRouteChanged", { woNo }));
    // Removed.
    yield* rpc.deleteJobOperation({ operationId: added.id });
    // Moved by someone else: the second of two people is refused, and nothing is half done.
    yield* reorder([a, b, c], [a, c, b]);
    yield* swapped.pipe(refusedAs("JobRouteChanged"));
    expect(yield* steps).toEqual([a, c, b]);
    // Not the job's steps.
    yield* reorder([a, c, b], [a, c]).pipe(refusedAs("ValidationFailed"));
    yield* reorder([a, c, b], [a, c, c]).pipe(refusedAs("ValidationFailed"));
  });

  it("keeps a booked or complete step in its place, with nothing ahead of it", function* () {
    const { a, b, c, reorder, operatorCode } = yield* newJob;
    yield* rpc.bookProduction({ operationId: a, goodQty: 5, operatorCode });
    yield* reorder([a, b, c], [b, a, c]).pipe(refusedAs("InvalidState", "has bookings"));
    // The steps after it are free.
    yield* reorder([a, b, c], [a, c, b]);

    yield* rpc.completeOperation({ operationId: c });
    const back = reorder([a, c, b], [a, b, c]);
    yield* back.pipe(refusedAs("InvalidState", "is complete"));
    yield* rpc.completeOperation({ operationId: c, complete: false });
    yield* back;
  });

  it("keeps a step with a timer on it, running or stopped for now", function* () {
    const { m1, a, b, c, reorder, operatorCode } = yield* newJob;
    const { id } = yield* rpc.startTimer({
      machineCode: m1,
      operationId: a,
      kind: "setup",
      operatorCode,
    });
    const refused = reorder([a, b, c], [b, a, c]).pipe(refusedAs("InvalidState", "a timer on it"));
    yield* refused;
    yield* update("production_timers", { id }, { stoppedAt: new Date(), held: true });
    yield* refused;
  });

  it("the new last step is the one that completes the job", function* () {
    const { a, b, c, reorder, operatorCode, reload } = yield* newJob;
    yield* reorder([a, b, c], [a, c, b]);
    const book = (operationId: number) =>
      rpc.bookProduction({ operationId, goodQty: 1000, operatorCode });
    yield* book(a);
    // The step that was last no longer closes the job.
    yield* book(c);
    expect((yield* reload).status).toBe("in_progress");
    yield* book(b);
    expect((yield* reload).status).toBe("complete");
    // A complete job's route is closed.
    yield* reorder([a, c, b], [a, b, c]).pipe(
      refusedAs("InvalidState", { message: "job is complete" }),
    );
  });

  it("a step on a purchase order can be passed until the work is sent", function* () {
    const { woNo, a, b, c, reorder } = yield* newJob;
    const outsideProcessCode = yield* fixtures.referenceCode("outside_process", zz("XP"));
    const supplierCode = yield* fixtures.supplier();
    for (const operationId of [b, c]) {
      yield* rpc.updateJobOperation({ operationId, outsideProcessCode });
    }
    for (const operationId of [b, c]) {
      yield* rpc.raiseOutworkOrder({
        operationId,
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2040-03-07"),
      });
    }
    yield* reorder([a, b, c], [a, c, b]).pipe(refusedAs("InvalidState", "purchase orders"));

    // The machine step goes behind the first one, and waits for the work to be back.
    const passed = yield* reorder([a, b, c], [b, a, c]);
    expect(passed.map((o) => o.id)).toEqual([b, a, c]);
    expect(passed[1]!.plannedOn! > "2040-03-07").toBe(true);

    const items = yield* rpc.listOutwork({ woNo });
    const line = items.find((i) => i.operationId === b)!;
    yield* rpc.recordOutworkSend({ poLineId: line.poLineId!, quantity: 100 });
    yield* reorder([b, a, c], [a, b, c]).pipe(refusedAs("InvalidState", "is with its supplier"));
  });

  it("keeps an outer step after a laminated box's sleeve", function* () {
    const { a, b, c, reorder } = yield* newJob;
    yield* update("job_operations", { id: b }, { piece: "inner" });
    yield* reorder([a, b, c], [a, c, b]).pipe(refusedAs("InvalidState", "inner sleeve"));
    yield* reorder([a, b, c], [b, a, c]);
  });

  it("says which locked day is in the way, and leaves the route alone", function* () {
    const { a, b, c, reorder, steps } = yield* newJob;
    const locked = { plannedOn: businessDate(), dateLocked: true };
    yield* update("job_operations", { id: b }, locked);
    yield* reorder([a, b, c], [a, c, b]).pipe(refusedAs("InvalidState", "unlock its day first"));
    expect(yield* steps).toEqual([a, b, c]);
  });
});
