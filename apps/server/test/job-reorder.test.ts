import { expect, layer } from "@effect/vitest";
import { businessDate, FloorRpcs, type IsoDate, OutworkRpcs, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it as test } from "vitest";
import { FloorHandlers } from "../src/floor/handlers.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import type { CalendarView } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { type ReorderStep, reorderedPlan, reorderedSeqs } from "../src/production/reorder.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * Changing the order of a job's steps (`reorderJobOperations`): what may move, and what moves
 * with it.
 */

const day = (s: string) => s as IsoDate;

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
  const sql = yield* SqlClient.SqlClient;
  const production = yield* RpcTest.makeClient(ProductionRpcs);
  const floor = yield* RpcTest.makeClient(FloorRpcs);
  const outwork = yield* RpcTest.makeClient(OutworkRpcs);
  const customerCode = yield* fixtures.customer();
  const machines = [
    yield* fixtures.machine(),
    yield* fixtures.machine(),
    yield* fixtures.machine(),
  ];
  const spec = yield* fixtures.spec(customerCode, { machines });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const created = yield* production.createStockWorksOrder({
    partId,
    quantity: 1000,
    dueOn: day("2040-03-09"),
  });
  const { woNo } = created;
  yield* production.markJobSheetPrinted({ woNo });
  const ids = created.operations.map((o) => o.id);
  const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
  const job = production.getWorksOrder({ woNo });
  const reorder = (from: ReadonlyArray<number>, to: ReadonlyArray<number>) =>
    production.reorderJobOperations({
      woNo,
      from: from as [number, ...Array<number>],
      to: to as [number, ...Array<number>],
    });
  const [a, b, c] = ids as [number, number, number];
  return {
    sql,
    production,
    floor,
    outwork,
    woNo,
    created,
    job,
    reorder,
    machines,
    operatorCode,
    a,
    b,
    c,
  };
}).pipe(Effect.orDie);

const decodeChanges = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ record: Schema.String, seq: Schema.NullOr(Schema.Unknown) })),
);

layer(testLayer(Layer.mergeAll(FloorHandlers, OutworkHandlers, ProductionHandlers)))(
  "reordering a job's steps",
  (it) => {
    it.effect("moves a step added in the wrong place, with its plan and the current step", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        const days = t.created.operations.map((o) => o.plannedOn!);
        const added = yield* t.production.addJobOperation({
          woNo: t.woNo,
          seq: 50,
          machineCode: yield* fixtures.machine(),
        });
        const after = yield* t.reorder([t.a, t.b, t.c, added.id], [added.id, t.a, t.b, t.c]);
        expect(after.map((o) => o.id)).toEqual([added.id, t.a, t.b, t.c]);
        // The others keep their numbers; the job keeps its days, in the new order.
        expect(after.map((o) => o.seq)).toEqual([10, 20, 30, 40]);
        expect(after.map((o) => o.plannedOn)).toEqual([...days, added.plannedOn]);
        expect(after.map((o) => o.step?.state)).toEqual(["current", "later", "later", "later"]);
        expect((yield* t.job).nextMachineCode).toBe(added.machineCode);

        // One change per step in History, with no number in between.
        const changes = yield* t.sql`
          SELECT record_id AS record, changes->'seq' AS seq FROM change_history
          WHERE root_table = 'works_orders' AND root_id = ${String(t.woNo)}
            AND table_name = 'job_operations' AND action = 'update' AND changes ? 'seq'
        `.pipe(Effect.flatMap(decodeChanges));
        expect(changes).toEqual([{ record: String(added.id), seq: [50, 10] }]);
      }),
    );

    it.effect("refuses an order worked out from steps that have changed", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        const added = yield* t.production.addJobOperation({
          woNo: t.woNo,
          seq: 50,
          machineCode: t.machines[0]!,
        });
        const stale = (from: ReadonlyArray<number>, to: ReadonlyArray<number>) =>
          t.reorder(from, to).pipe(Effect.flip);
        // Added.
        expect(yield* stale([t.a, t.b, t.c], [t.b, t.a, t.c])).toMatchObject({
          _tag: "JobRouteChanged",
          woNo: t.woNo,
        });
        // Removed.
        yield* t.production.deleteJobOperation({ operationId: added.id });
        expect((yield* stale([t.a, t.b, t.c, added.id], [added.id, t.a, t.b, t.c]))._tag).toBe(
          "JobRouteChanged",
        );
        // Moved by someone else: the second of two people is refused, and nothing is half done.
        yield* t.reorder([t.a, t.b, t.c], [t.a, t.c, t.b]);
        expect((yield* stale([t.a, t.b, t.c], [t.b, t.a, t.c]))._tag).toBe("JobRouteChanged");
        expect((yield* t.job).operations.map((o) => o.id)).toEqual([t.a, t.c, t.b]);
        // Not the job's steps.
        expect((yield* stale([t.a, t.c, t.b], [t.a, t.c]))._tag).toBe("ValidationFailed");
        expect((yield* stale([t.a, t.c, t.b], [t.a, t.c, t.c]))._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("keeps a booked or complete step in its place, with nothing ahead of it", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        yield* t.production.bookProduction({
          operationId: t.a,
          goodQty: 5,
          operatorCode: t.operatorCode,
        });
        const ids = [t.a, t.b, t.c];
        const booked = yield* t.reorder(ids, [t.b, t.a, t.c]).pipe(Effect.flip);
        expect(booked).toMatchObject({ _tag: "InvalidState" });
        expect("message" in booked && booked.message).toContain("has bookings");
        // The steps after it are free.
        yield* t.reorder(ids, [t.a, t.c, t.b]);

        yield* t.production.completeOperation({ operationId: t.c });
        const complete = yield* t.reorder([t.a, t.c, t.b], [t.a, t.b, t.c]).pipe(Effect.flip);
        expect("message" in complete && complete.message).toContain("is complete");
        yield* t.production.completeOperation({ operationId: t.c, complete: false });
        yield* t.reorder([t.a, t.c, t.b], [t.a, t.b, t.c]);
      }),
    );

    it.effect("keeps a step with a timer on it, running or stopped for now", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        const timer = yield* t.floor.startTimer({
          machineCode: t.machines[0]!,
          operationId: t.a,
          kind: "setup",
          operatorCode: t.operatorCode,
        });
        const refused = t.reorder([t.a, t.b, t.c], [t.b, t.a, t.c]).pipe(Effect.flip);
        expect(yield* refused).toMatchObject({ message: expect.stringContaining("a timer on it") });
        yield* t.sql`
          UPDATE production_timers SET stopped_at = now(), held = true WHERE id = ${timer.id}
        `;
        expect(yield* refused).toMatchObject({ message: expect.stringContaining("a timer on it") });
      }),
    );

    it.effect("the new last step is the one that completes the job", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        yield* t.reorder([t.a, t.b, t.c], [t.a, t.c, t.b]);
        const book = (operationId: number) =>
          t.production.bookProduction({
            operationId,
            goodQty: 1000,
            operatorCode: t.operatorCode,
          });
        yield* book(t.a);
        // The step that was last no longer closes the job.
        yield* book(t.c);
        expect((yield* t.job).status).toBe("in_progress");
        yield* book(t.b);
        const done = yield* t.job;
        expect(done.status).toBe("complete");
        expect(done.operations.every((o) => o.completedAt !== null)).toBe(true);
        // A complete job's route is closed.
        const closed = yield* t.reorder([t.a, t.c, t.b], [t.a, t.b, t.c]).pipe(Effect.flip);
        expect(closed).toMatchObject({ _tag: "InvalidState", message: "job is complete" });
      }),
    );

    it.effect("a step on a purchase order can be passed until the work is sent", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        const process = yield* fixtures.referenceCode("outside_process", zz("XP"));
        for (const operationId of [t.b, t.c]) {
          yield* t.production.updateJobOperation({ operationId, outsideProcessCode: process });
        }
        const supplierCode = yield* fixtures.supplier();
        const order = (operationId: number) =>
          t.outwork.raiseOutworkOrder({
            operationId,
            supplierCode,
            quantity: 1000,
            price: 0.2,
            dueOn: day("2040-03-07"),
          });
        yield* order(t.b);
        yield* order(t.c);
        const crossed = yield* t.reorder([t.a, t.b, t.c], [t.a, t.c, t.b]).pipe(Effect.flip);
        expect(crossed).toMatchObject({ message: expect.stringContaining("purchase orders") });

        // The machine step goes behind the first one, and waits for the work to be back.
        const passed = yield* t.reorder([t.a, t.b, t.c], [t.b, t.a, t.c]);
        expect(passed.map((o) => o.id)).toEqual([t.b, t.a, t.c]);
        expect(passed[1]!.plannedOn! > "2040-03-07").toBe(true);

        const items = yield* t.outwork.listOutwork({ woNo: t.woNo });
        const line = items.find((i) => i.operationId === t.b)!;
        yield* t.outwork.recordOutworkSend({ poLineId: line.poLineId!, quantity: 100 });
        const sent = yield* t.reorder([t.b, t.a, t.c], [t.a, t.b, t.c]).pipe(Effect.flip);
        expect(sent).toMatchObject({ message: expect.stringContaining("is with its supplier") });
      }),
    );

    it.effect("keeps an outer step after a laminated box's sleeve", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        yield* t.sql`UPDATE job_operations SET piece = 'inner' WHERE id = ${t.b}`;
        const refused = yield* t.reorder([t.a, t.b, t.c], [t.a, t.c, t.b]).pipe(Effect.flip);
        expect(refused).toMatchObject({ message: expect.stringContaining("inner sleeve") });
        yield* t.reorder([t.a, t.b, t.c], [t.b, t.a, t.c]);
      }),
    );

    it.effect("says which locked day is in the way, and leaves the route alone", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        yield* t.sql`
          UPDATE job_operations SET planned_on = ${businessDate()}::date, date_locked = true
          WHERE id = ${t.b}
        `;
        const refused = yield* t.reorder([t.a, t.b, t.c], [t.a, t.c, t.b]).pipe(Effect.flip);
        expect(refused).toMatchObject({
          _tag: "InvalidState",
          message: expect.stringContaining("unlock its day first"),
        });
        expect((yield* t.job).operations.map((o) => o.id)).toEqual([t.a, t.b, t.c]);
      }),
    );

    it.effect("needs the same permission as the other route changes", () =>
      Effect.gen(function* () {
        const t = yield* newJob;
        const refused = yield* t
          .reorder([t.a, t.b, t.c], [t.b, t.a, t.c])
          .pipe(asRoles(["readonly"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
      }),
    );
  },
);
