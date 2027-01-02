import { expect } from "@effect/vitest";
import type { WeekCrew } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { newItem, newOperator, newStockJob } from "./records.ts";
import {
  asRoles,
  type Columns,
  countStatements,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  testUser,
  update,
  zz,
} from "./support.ts";

/**
 * A fresh stock job for 1000 routed over `machines`, due Thursday 2033-03-03. A new job is
 * planned on its suggested days; this one is then taken back to the planning board's drawer,
 * as a job made before that, or one a planner unplanned, would be.
 */
const stockJob = (machines: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { woNo, job: created, reload } = yield* newStockJob({}, { machines });
    expect(created.operations.every((o) => o.plannedOn !== null)).toBe(true);
    yield* update("job_operations", { woNo }, { plannedOn: null });
    const job = yield* reload;
    const ids = job.operations.map((o) => o.id);
    /** The day each step is planned for now. */
    const planned = Effect.map(reload, (now) => now.operations.map((o) => o.plannedOn));
    return { woNo, job, ids, first: ids[0]!, second: ids[1]!, planned };
  });

/** So many jobs on one machine, and the step of each. */
const jobsOn = (machine: string, count: number) =>
  Effect.map(Effect.replicateEffect(stockJob([machine]), count), (jobs) =>
    jobs.map((job) => job.first),
  );

/** The run order of a day's operations among `ids`: [id, sequence_on_day]. */
const runOrder = (ids: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const rows = yield* sql<{ id: number; seq: number | null; plannedOn: string | null }>`
      SELECT id, sequence_on_day AS seq, planned_on::text AS "plannedOn" FROM job_operations
      WHERE id = ANY(${ids}) ORDER BY sequence_on_day NULLS LAST, id
    `;
    return rows.map((r) => [r.id, r.seq, r.plannedOn]);
  });

/** An operator no longer in use. */
const retire = (code: string) =>
  update("reference_codes", { kind: "operator", code }, { active: false });

/** How many statements `effect` sends to the database. */
const statements = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(countStatements(effect), (counted) => counted.statements);

/** A random Monday well in the future, so repeated runs do not share a week. */
const randomMonday = () => day(addDays("2035-01-01", 7 * Math.floor(Math.random() * 5000)));

suite("planning board RPCs", (it) => {
  it("lists a job's unplanned operations, with the operation before each", function* () {
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const { woNo, job, first, second } = yield* stockJob([m1, m2]);
    expect(job).toMatchObject({
      operations: [{ plannedOn: null }, { plannedOn: null }],
      plannedOn: null,
      nextMachineCode: m1,
    });

    const mine = <A extends { woNo: number }>(rows: ReadonlyArray<A>) =>
      rows.filter((r) => r.woNo === woNo);
    const drawer = Effect.map(rpc.unplannedOperations(), mine);
    expect(yield* drawer).toMatchObject([
      {
        operationId: first,
        seq: 20,
        machineCode: m1,
        plannedQty: 1000,
        remainingQty: 1000,
        estimatedHours: 2.5,
        jobStatus: "open",
        jobDueOn: "2033-03-03",
        jobSheetPrinted: false,
        previousMachineCode: null,
        previousPlannedOn: null,
      },
      { seq: 30, machineCode: m2, previousMachineCode: m1, previousPlannedOn: null },
    ]);

    yield* rpc.markJobSheetPrinted({ woNo });
    yield* rpc.planOperation({ operationId: first, plannedOn: day("2033-03-03") });
    expect(yield* drawer).toMatchObject([
      { seq: 30, previousPlannedOn: "2033-03-03", jobSheetPrinted: true },
    ]);

    // The schedule shows the operation before each one too.
    yield* rpc.planOperation({ operationId: second, plannedOn: day("2033-03-04") });
    const scheduled = [];
    for (const machineCode of [m1, m2]) {
      const schedule = yield* rpc.machineSchedule({
        machineCode,
        from: day("2033-03-03"),
        to: day("2033-03-04"),
      });
      scheduled.push(...mine(schedule.operations));
    }
    expect(scheduled).toMatchObject([
      { machineCode: m1, previousMachineCode: null, previousPlannedOn: null },
      { machineCode: m2, previousMachineCode: m1, previousPlannedOn: "2033-03-03" },
    ]);
    // A finished operation no longer comes first.
    yield* rpc.completeOperation({ operationId: first });
    const later = yield* rpc.machineSchedule({
      machineCode: m2,
      from: day("2033-03-04"),
      to: day("2033-03-04"),
    });
    expect(mine(later.operations)).toMatchObject([{ previousMachineCode: null }]);
    expect(yield* drawer).toEqual([]);
  });

  it("moves operations into a day's run order across a planning resource", function* () {
    const planningResourceCode = yield* fixtures.machine();
    const standards = { setupMinutes: 60, runSpeed: 500, operators: 3 };
    const a = yield* fixtures.machineWith({ planningResourceCode });
    const b = yield* fixtures.machineWith({ planningResourceCode, ...standards });
    const { first: opA } = yield* stockJob([a]);
    const { first: opB } = yield* stockJob([b]);
    const { first: opC } = yield* stockJob([a]);
    const monday = day("2033-05-02");

    yield* rpc.moveOperation({ operationId: opA, plannedOn: monday });
    yield* rpc.moveOperation({ operationId: opB, plannedOn: monday });
    expect(yield* runOrder([opA, opB, opC])).toEqual([
      [opA, 1, monday],
      [opB, 2, monday],
      [opC, null, null],
    ]);
    // First in the day's order, across both machines of the resource.
    const moved = yield* rpc.moveOperation({ operationId: opC, plannedOn: monday, position: 0 });
    expect(moved).toMatchObject([{ id: opC, plannedOn: monday, sequenceOnDay: 1 }]);
    expect(yield* runOrder([opA, opB, opC])).toEqual([
      [opC, 1, monday],
      [opA, 2, monday],
      [opB, 3, monday],
    ]);
    // Within the day; a position past the end goes last.
    yield* rpc.moveOperation({ operationId: opC, plannedOn: monday, position: 1 });
    expect((yield* runOrder([opA, opB, opC])).map((r) => r[0])).toEqual([opA, opC, opB]);
    yield* rpc.moveOperation({ operationId: opA, plannedOn: monday, position: 99 });
    expect(yield* runOrder([opA, opB, opC])).toEqual([
      [opC, 1, monday],
      [opB, 2, monday],
      [opA, 3, monday],
    ]);

    // To the other machine of the resource, which brings its standards; Saturday snaps
    // past the catch-up Monday to Tuesday.
    const switched = yield* rpc.moveOperation({
      operationId: opA,
      machineCode: b,
      plannedOn: day("2033-05-07"),
    });
    expect(switched[0]).toMatchObject({
      machineCode: b,
      plannedOn: "2033-05-10",
      sequenceOnDay: 1,
      ...standards,
    });
  });

  it("changes machine only to one that runs the operation, before any bookings", function* () {
    const cut = yield* fixtures.referenceCode("operation_code", zz("OP"));
    const print = yield* fixtures.referenceCode("operation_code", zz("OP"));
    const faster = { operationCode: cut, setupMinutes: 45, runSpeed: 2000, operators: 3 };
    const m1 = yield* fixtures.machineWith({ operationCode: cut });
    const m3 = yield* fixtures.machineWith(faster);
    const m4 = yield* fixtures.machineWith({ operationCode: print });
    const retired = yield* fixtures.machineWith({ operationCode: cut, active: false });
    const m5 = yield* fixtures.machine();
    const { job, first, second } = yield* stockJob([m1, m5]);
    expect(job.operations[0]!.operationCode).toBe(cut);

    // The later operation is planned first; moving the first past it pushes it on.
    yield* rpc.planOperation({ operationId: second, plannedOn: day("2033-06-01") });
    const to = (machineCode: string, plannedOn = day("2033-06-03")) =>
      rpc.moveOperation({ operationId: first, machineCode, plannedOn });
    expect(yield* to(m3)).toMatchObject([
      { machineCode: m3, plannedOn: "2033-06-03", ...faster },
      // Pushed past the catch-up Monday.
      { machineCode: m5, plannedOn: "2033-06-07" },
    ]);

    yield* to(m4).pipe(
      refusedAs("ValidationFailed", {
        message: `${m4} does not do the work of ${m3}. To run the step on it anyway, open the job and press Change machine`,
      }),
    );
    yield* to(retired).pipe(refusedAs("ValidationFailed"));

    const operatorCode = yield* newOperator;
    yield* rpc.bookProduction({ operationId: first, goodQty: 5, operatorCode });
    yield* to(m1).pipe(refusedAs("InvalidState"));
    // A booked operation can still move day on its own machine.
    expect(yield* to(m3, day("2033-06-08"))).toMatchObject([
      { plannedOn: "2033-06-08" },
      { plannedOn: "2033-06-09" },
    ]);
  });

  it("saves a batch of moves as the same moves saved one at a time", function* () {
    const week = randomMonday();
    const on = (days: number) => day(addDays(week, days));

    /** Five jobs over two machines of their own, four moved about, and what that left. */
    const run = (batch: boolean) =>
      Effect.gen(function* () {
        const resource = yield* fixtures.machine();
        const onResource = { planningResourceCode: resource };
        const other = yield* fixtures.machineWith({
          ...onResource,
          setupMinutes: 7,
          runSpeed: 812.5,
        });
        const last = yield* fixtures.machineWith({
          ...onResource,
          setupMinutes: 9,
          runSpeed: 300,
        });
        const after = yield* fixtures.machine();
        const jobs = yield* Effect.replicateEffect(stockJob([resource, after]), 5);
        const first = jobs.map((j) => j.first);
        const second = jobs.map((j) => j.second);
        const steps = jobs.flatMap((j) => j.ids);
        yield* sql`UPDATE job_operations SET planned_on = ${on(1)}::date, sequence_on_day = NULL
          WHERE id = ANY(${first})`;
        yield* sql`UPDATE job_operations SET planned_on = ${on(2)}::date
          WHERE id = ANY(${second})`;
        yield* update("job_operations", { id: second[1]! }, { dateLocked: true });
        const [before] = yield* sql<{ from: string }>`
            SELECT coalesce(max(id), 0)::text AS "from" FROM change_history`;
        const moves = [
          { operationId: first[4]!, plannedOn: on(1), position: 0 },
          // Pushes its second step on, but not past a locked one.
          { operationId: first[0]!, plannedOn: on(3), machineCode: other },
          { operationId: first[1]!, plannedOn: on(3), position: 0, machineCode: last },
          // The same step again, now that others have moved around it.
          { operationId: first[4]!, plannedOn: on(3), position: 1 },
          // A second step onto the day another was pushed to.
          { operationId: second[2]!, plannedOn: on(4), position: 0 },
          { operationId: first[3]!, plannedOn: null },
        ] as const;
        if (batch) {
          const whatIf = yield* rpc.planWhatIf({ from: week, to: on(13), moves });
          expect((yield* rpc.applyPlanMoves({ moves })).moved).toBe(moves.length);
          const { operations } = yield* rpc.machineSchedule({ from: week, to: on(13) });
          expect(whatIf.schedule.operations).toEqual(operations);
        } else {
          for (const { plannedOn, ...move } of moves) {
            yield* plannedOn === null
              ? rpc.unplanOperation(move)
              : rpc.moveOperation({ ...move, plannedOn });
          }
        }
        const plan = yield* sql<Record<string, unknown>>`
          SELECT id, planned_on::text AS "plannedOn", sequence_on_day AS place, date_locked,
          machine_code AS machine, setup_minutes, run_speed::float8 AS speed
          FROM job_operations WHERE id = ANY(${steps}) ORDER BY id`;
        const history = yield* sql<{ step: string; changes: unknown }>`
          SELECT record_id AS step, changes FROM change_history
          WHERE table_name = 'job_operations' AND id > ${before!.from}::bigint
          AND record_id = ANY(${steps.map(String)})
          ORDER BY record_id::int, id`;
        // The two runs have their own steps and machines: say which, not their codes.
        const machines = [resource, other, last, after];
        const said = JSON.stringify([
          plan.map((row) => ({ ...row, id: steps.indexOf(row.id as number) })),
          history.map((row) => ({ ...row, step: steps.indexOf(Number(row.step)) })),
        ]);
        return JSON.parse(
          machines.reduce((text, code, i) => text.replaceAll(`"${code}"`, `"machine ${i}"`), said),
        );
      });

    const [plan, history] = yield* run(false);
    expect(plan.filter((o: { place: number | null }) => o.place !== null)).not.toHaveLength(0);
    expect(history.length).toBeGreaterThan(8);
    expect(yield* run(true)).toEqual([plan, history]);
  });

  it("refuses a batch whose cards another planner moved meanwhile, saving none of it", function* () {
    const press = yield* fixtures.machine();
    const monday = randomMonday();
    const [tuesday, friday] = [day(addDays(monday, 1)), day(addDays(monday, 4))];
    const [a, b] = (yield* jobsOn(press, 2)) as [number, number];
    const drawer = { plannedOn: null, machineCode: press };

    // The other planner's move, made after this one opened the board.
    yield* rpc.moveOperation({ operationId: b, plannedOn: friday });
    const moves = [
      { operationId: a, plannedOn: tuesday, was: drawer },
      { operationId: b, plannedOn: tuesday, was: drawer },
    ] as const;
    yield* rpc.applyPlanMoves({ moves }).pipe(refusedAs("InvalidState", { key: String(b) }));
    const order = yield* runOrder([a, b]);
    expect(new Map(order.map(([id, , plannedOn]) => [id, plannedOn]))).toEqual(
      new Map([
        [a, null],
        [b, friday],
      ]),
    );
  });

  it("moves a card, or a batch, without a statement for every card on the day", function* () {
    const press = yield* fixtures.machine();
    const monday = randomMonday();
    const tuesday = day(addDays(monday, 1));
    const ids = yield* jobsOn(press, 10);
    const [a, b, c, ...rest] = ids as [number, number, number, ...Array<number>];
    const top = (operationId: number) => ({ operationId, plannedOn: tuesday, position: 0 });

    yield* rpc.moveOperation(top(a));
    const one = yield* statements(rpc.moveOperation(top(b)));
    yield* rpc.applyPlanMoves({
      moves: rest.map((operationId) => ({ operationId, plannedOn: tuesday })) as never,
    });
    expect(yield* statements(rpc.moveOperation(top(c)))).toBe(one);
    expect(yield* runOrder(ids)).toEqual([c, b, a, ...rest].map((id, i) => [id, i + 1, tuesday]));
    const whatIf = (moves: ReadonlyArray<number>) =>
      statements(rpc.planWhatIf({ from: monday, to: tuesday, moves: moves.map(top) }));
    expect(yield* whatIf(rest)).toBe(yield* whatIf([a]));
  });

  it("lets planners rearrange the same days at once", function* () {
    const press = yield* fixtures.machine();
    const monday = randomMonday();
    const days = [day(addDays(monday, 1)), day(addDays(monday, 2))] as const;
    const ids = yield* jobsOn(press, 6);
    for (const [i, operationId] of ids.entries()) {
      yield* rpc.moveOperation({ operationId, plannedOn: days[i % 2]! });
    }
    // Each takes cards from one day to the other, as the rest do the opposite.
    yield* Effect.forEach(
      ids,
      (operationId, i) =>
        Effect.forEach([1, 2, 3, 4, 5], (turn) =>
          rpc.moveOperation({ operationId, plannedOn: days[(i + turn) % 2]!, position: 0 }),
        ),
      { concurrency: "unbounded" },
    );
    expect((yield* runOrder(ids)).map((r) => r[2]).sort()).toEqual(
      ids.map((_, i) => days[(i + 5) % 2]!).sort(),
    );
  });

  it("says which later steps a move takes with it, brings them back, and undoes it", function* () {
    const machines = yield* Effect.replicateEffect(fixtures.machine(), 3);
    const { ids, planned } = yield* stockJob(machines);
    const [a, b, c] = ids as [number, number, number];
    // Tuesday, Wednesday and the Friday before it is due on Thursday 2033-03-03.
    const days = ["2033-02-22", "2033-02-23", "2033-02-25"].map(day);
    const setStep = (id: number, columns: Columns) => update("job_operations", { id }, columns);
    for (const [i, id] of ids.entries()) yield* setStep(id, { plannedOn: days[i]! });

    // Thursday the 3rd: the steps after it are pushed to the 4th and, past the weekend and
    // the catch-up Monday, the 8th. Nothing is saved by asking.
    const move = { operationId: a, plannedOn: day("2033-03-03") };
    const preview = yield* rpc.previewPlanMoves({ moves: [move] });
    const jobDueOn = "2033-03-03";
    expect(preview).toMatchObject([
      { operationId: a, asked: true, from: "2033-02-22", to: "2033-03-03", jobDueOn },
      { operationId: b, asked: false, from: "2033-02-23", to: "2033-03-04", jobDueOn },
      { operationId: c, asked: false, from: "2033-02-25", to: "2033-03-08", jobDueOn },
    ]);
    expect(yield* planned).toEqual(days);

    yield* rpc.moveOperation(move);
    expect(yield* planned).toEqual(["2033-03-03", "2033-03-04", "2033-03-08"]);

    // Moved back on its own it leaves them; asked to, they follow straight on.
    const back = { operationId: a, plannedOn: days[0]! };
    expect(yield* rpc.previewPlanMoves({ moves: [back] })).toMatchObject([{ operationId: a }]);
    yield* rpc.moveOperation({ ...back, bringLater: true });
    expect(yield* planned).toEqual(["2033-02-22", "2033-02-23", "2033-02-24"]);

    // A locked step stays, and the ones after it follow it.
    yield* setStep(b, { dateLocked: true, plannedOn: "2033-03-02" });
    yield* setStep(c, { plannedOn: "2033-03-15" });
    yield* rpc.moveOperation({ ...back, plannedOn: day("2033-02-24"), bringLater: true });
    expect(yield* planned).toEqual(["2033-02-24", "2033-03-02", "2033-03-03"]);

    // Undo: every step back to its own day, unless somebody has moved one since.
    yield* setStep(b, { dateLocked: false });
    const before = yield* planned;
    const shifts = yield* rpc.previewPlanMoves({ moves: [move] });
    yield* rpc.moveOperation(move);
    const [first, ...rest] = shifts.map((s) => ({
      operationId: s.operationId,
      plannedOn: s.from,
      was: { plannedOn: s.to, machineCode: s.machineCode },
    }));
    const undo = rpc.applyPlanMoves({ moves: [first!, ...rest] });
    yield* undo;
    expect(yield* planned).toEqual(before);
    yield* undo.pipe(refusedAs("InvalidState"));
  });

  it("re-plans a job back from a due date that has moved, or from a start day", function* () {
    const machines = yield* Effect.replicateEffect(fixtures.machine(), 2);
    const { woNo, second, planned } = yield* stockJob(machines);
    yield* rpc.replanWorksOrder({ woNo });
    const first = yield* planned;
    expect(first.every((d) => d !== null && d <= "2033-03-03")).toBe(true);

    // Due two weeks sooner: the plan stays until it is re-planned, then ends by the new date.
    yield* rpc.updateWorksOrder({ woNo, dueOn: day("2033-02-17") });
    expect(yield* planned).toEqual(first);
    const preview = yield* rpc.previewReplan({ woNo });
    expect(preview.map((s) => s.from)).toEqual(first);
    expect(yield* planned).toEqual(first);
    yield* rpc.replanWorksOrder({ woNo });
    const moved = yield* planned;
    expect(moved).toEqual(preview.map((s) => s.to));
    expect(moved.every((d) => d !== null && d <= "2033-02-17")).toBe(true);
    expect(moved[0]! < moved[1]!).toBe(true);
    expect(yield* rpc.previewReplan({ woNo })).toEqual([]);

    // A locked date stays, with the step before it worked back from it.
    const locked = { plannedOn: "2033-02-10", dateLocked: true };
    yield* update("job_operations", { id: second }, locked);
    yield* rpc.replanWorksOrder({ woNo });
    expect((yield* planned)[1]).toBe("2033-02-10");
    expect((yield* planned)[0]! < "2033-02-10").toBe(true);

    yield* rpc.replanWorksOrder({ woNo, startOn: day("2033-03-02") });
    expect((yield* planned)[0]).toBe("2033-03-02");
  });

  it("unplans an operation back to the drawer", function* () {
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const { woNo, first, second } = yield* stockJob([m1, m2]);
    yield* rpc.planOperation({
      operationId: first,
      plannedOn: day("2033-03-03"),
      sequenceOnDay: 4,
      lock: true,
    });
    const unplanned = yield* rpc.unplanOperation({ operationId: first });
    expect(unplanned[0]).toMatchObject({ plannedOn: null, sequenceOnDay: null, dateLocked: false });
    const drawer = (yield* rpc.unplannedOperations()).filter((o) => o.woNo === woNo);
    expect(drawer).toMatchObject([{ operationId: first }, { operationId: second }]);

    /** Neither planned nor taken off the plan. */
    const staysPut = (operationId: number, tag: "NotFound" | "InvalidState") =>
      Effect.gen(function* () {
        yield* rpc.unplanOperation({ operationId }).pipe(refusedAs(tag));
        yield* rpc
          .moveOperation({ operationId, plannedOn: day("2033-03-03") })
          .pipe(refusedAs(tag));
      });
    yield* staysPut(2_000_000_000, "NotFound");

    yield* rpc.completeOperation({ operationId: first });
    yield* staysPut(first, "InvalidState");

    const other = yield* stockJob([m1]);
    yield* rpc.cancelWorksOrder({ woNo: other.woNo });
    yield* staysPut(other.first, "InvalidState");
    // A cancelled job's operations are not in the drawer.
    const all = yield* rpc.unplannedOperations();
    expect(all.some((o) => o.woNo === other.woNo)).toBe(false);
  });

  it("shows the board to the shop floor but leaves planning to planners", function* () {
    const press = yield* fixtures.machine();
    const ann = yield* newOperator;
    const week = randomMonday();
    const { woNo } = yield* stockJob([press]);
    const shopfloor = asRoles(["shopfloor"]);

    const drawer = yield* rpc.unplannedOperations().pipe(shopfloor);
    expect(drawer.some((o) => o.woNo === woNo)).toBe(true);
    yield* rpc
      .machineSchedule({ machineCode: press, from: week, to: addDays(week, 6) })
      .pipe(shopfloor);
    yield* rpc.weekCrew({ weekOf: week }).pipe(shopfloor);

    const refusedEdit = refusedAs("Forbidden", { permission: "production.edit" });
    yield* rpc
      .setMachineCrew({ weekOf: week, machineCode: press, operatorCodes: [ann] })
      .pipe(shopfloor, refusedEdit);
    yield* rpc
      .copyWeekCrew({ fromWeek: week, toWeek: addDays(week, 7) })
      .pipe(shopfloor, refusedEdit);
  });

  it("works out each operator's usual machine from bookings, else the crew", function* () {
    const week = randomMonday();
    const press = yield* fixtures.machineWith({ planningSeq: 1 });
    const pressTwo = yield* fixtures.machineWith({ planningResourceCode: press });
    const folder = yield* fixtures.machineWith({ planningSeq: 2 });
    const { first: onFolder, second: onPress } = yield* stockJob([folder, pressTwo]);
    const ann = yield* newOperator;
    const bob = yield* newOperator;
    const cy = yield* newOperator;
    const gone = yield* newOperator;
    const book = (operationId: number, operator: string, daysBefore: number) =>
      sql`
        INSERT INTO production_bookings (job_operation_id, good_qty, operator_code, booked_at)
        VALUES (${operationId}, 1, ${operator},
                (${addDays(week, -daysBefore)}::date + time '10:00') AT TIME ZONE 'America/Vancouver')
      `;
    // Ann booked the press (through the machine it carries) on two days, the folder on one.
    yield* book(onPress, ann, 1);
    yield* book(onPress, ann, 1);
    yield* book(onPress, ann, 3);
    yield* book(onFolder, ann, 2);
    // Too long ago to count: the folder would win.
    for (const daysBefore of [100, 101, 102]) yield* book(onFolder, ann, daysBefore);
    // Bob never booked: crewed on the folder two weeks, the press one.
    const crew = (weeksBefore: number, machineCode: string, operatorCodes: Array<string>) =>
      rpc.setMachineCrew({
        weekOf: addDays(week, -7 * weeksBefore),
        machineCode,
        operatorCodes,
      });
    yield* crew(0, folder, [bob]);
    yield* crew(1, folder, [bob]);
    yield* crew(2, press, [bob]);
    // Cy booked once on the folder: bookings win over the crew.
    yield* crew(2, press, [bob, cy]);
    yield* book(onFolder, cy, 5);
    // Inactive operators are left out.
    yield* book(onFolder, gone, 1);
    yield* retire(gone);

    const usual = yield* rpc.usualMachines({ asOf: week });
    const ours = usual
      .filter((u) => [ann, bob, cy, gone].includes(u.operatorCode))
      .map((u) => [u.operatorCode, u.machineCode, u.source]);
    expect(ours.sort()).toEqual(
      [
        [ann, press, "bookings"],
        [bob, folder, "crew"],
        [cy, folder, "bookings"],
      ].sort(),
    );
    // Nothing before the window: nobody has a usual machine yet.
    const before = yield* rpc.usualMachines({ asOf: addDays(week, -200) });
    expect(before.filter((u) => [ann, bob, cy].includes(u.operatorCode))).toEqual([]);
  });

  it("keeps a daily tasks sheet per day, and finds the one before to start from", function* () {
    const monday = randomMonday();
    const friday = addDays(monday, -3);
    const sheet = (operator: string) => ({
      people: [
        { id: "p1", operator, lines: [{ id: "l1", machine: "ZZM", order: null, note: "+1 temp" }] },
      ],
      temp: [{ id: "t1", machine: "Gluing", people: "2", note: "ZZ rush" }],
      track: [{ id: "k1", text: "ZZ job due Dec 9" }],
      reminders: [],
    });

    const tasks = rpc.dailyTasks({ day: monday });
    type Was = Parameters<typeof rpc.saveDailyTasks>[0]["was"];
    const save = (operator: string, was?: Was) =>
      rpc.saveDailyTasks({
        day: monday,
        sheet: sheet(operator),
        ...(was === undefined ? {} : { was }),
      });

    expect(yield* tasks).toMatchObject({
      day: monday,
      sheet: null,
      previous: null,
      updatedAt: null,
    });

    yield* rpc.saveDailyTasks({ day: friday, sheet: sheet("ZZ Ann") });
    const unsaved = yield* tasks;
    expect(unsaved.sheet).toBeNull();
    expect(unsaved.previous).toEqual({ day: friday, sheet: sheet("ZZ Ann") });
    // A sheet more than two weeks back is too old to start from.
    expect((yield* rpc.dailyTasks({ day: addDays(friday, 15) })).previous).toBeNull();

    yield* save("ZZ Bob");
    yield* save("ZZ Cy");
    const kept = yield* tasks;
    expect(kept.sheet).toEqual(sheet("ZZ Cy"));
    expect(kept.updatedBy).toBe(testUser.name);
    expect(kept.updatedAt).toBeInstanceOf(Date);

    // Two planners on one sheet: the second is told, not saved over the first.
    const mine = yield* save("ZZ Eve", kept.updatedAt);
    yield* save("ZZ Fay", kept.updatedAt).pipe(refusedAs("InvalidState"));
    yield* save("ZZ Fay", null).pipe(refusedAs("InvalidState"));
    const now = yield* tasks;
    expect(now.sheet).toEqual(sheet("ZZ Eve"));
    expect(now.updatedAt).toEqual(mine.updatedAt);
    yield* save("ZZ Cy", mine.updatedAt);

    // Looking needs production.view; changing it, production.edit.
    const shopfloor = asRoles(["shopfloor"]);
    yield* tasks.pipe(shopfloor);
    yield* save("ZZ Dee").pipe(
      shopfloor,
      refusedAs("Forbidden", { permission: "production.edit" }),
    );

    yield* rpc.clearDailyTasks({ day: monday });
    expect((yield* tasks).sheet).toBeNull();
  });

  it("lists jobs due soon for the daily tasks sheet, soonest first, with their route", function* () {
    const { m1, m2, partId } = yield* newItem({ machines: 2 });
    const due = randomMonday();
    const jobFor = (quantity: number, dueOn: string) =>
      rpc.createStockWorksOrder({ partId, quantity, dueOn: day(dueOn) });
    const later = yield* jobFor(500, addDays(due, 1));
    const soon = yield* jobFor(1200, due);
    const gone = yield* jobFor(10, due);
    yield* rpc.cancelWorksOrder({ woNo: gone.woNo });
    const ours = (jobs: ReadonlyArray<{ woNo: number }>) =>
      jobs.filter((j) => [later.woNo, soon.woNo, gone.woNo].includes(j.woNo));

    const firstDay = yield* rpc.upcomingJobs({ from: due, through: due });
    expect(ours(firstDay)).toMatchObject([
      {
        woNo: soon.woNo,
        partNo: soon.partNo,
        dueOn: due,
        route: `${m1} ${m2}`,
        quantity: 1200,
        nextMachineCode: m1,
      },
    ]);
    const twoDays = yield* rpc.upcomingJobs({ from: due, through: addDays(due, 1) });
    expect(ours(twoDays)).toMatchObject([{ woNo: soon.woNo }, { woNo: later.woNo }]);
    // Without a start, overdue jobs of any age count too.
    const all = yield* rpc.upcomingJobs({ through: addDays(due, 1) });
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((j) => j.dueOn <= addDays(due, 1))).toBe(true);

    // Looking needs production.view.
    yield* rpc.upcomingJobs({ from: due, through: due }).pipe(asRoles(["shopfloor"]));
  });

  it("keeps a weekly crew per machine and copies it to another week", function* () {
    const week = randomMonday();
    const nextWeek = addDays(week, 7);
    const press = yield* fixtures.machineWith({ planningSeq: 2 });
    const folder = yield* fixtures.machineWith({ planningSeq: 1 });
    const old = yield* fixtures.machineWith({ planningSeq: 3 });
    const ann = yield* newOperator;
    const bob = yield* newOperator;
    const cy = zz("OP");
    yield* insert("reference_codes", { kind: "operator", code: cy, description: "" });
    /** Who works a machine, in the week unless another day is given. */
    const setCrew = (machineCode: string, operatorCodes: Array<string>, weekOf = week) =>
      rpc.setMachineCrew({ weekOf, machineCode, operatorCodes });
    const ours = (crew: WeekCrew) =>
      crew.assignments
        .filter((a) => [press, folder, old].includes(a.machineCode))
        .map((a) => [a.machineCode, a.operatorCode]);

    const set = yield* setCrew(press, [ann, bob, ann]);
    expect(set.weekOf).toBe(week);
    expect(ours(set).sort()).toEqual(
      [
        [press, ann],
        [press, bob],
      ].sort(),
    );
    expect(set.assignments.find((a) => a.operatorCode === ann)!.operatorName).toBe("Test operator");
    // A name pressed twice quickly sends two saves at once: neither fails.
    yield* Effect.all(
      [setCrew(press, [ann]), setCrew(press, [ann, bob]), setCrew(press, [ann, bob])],
      { concurrency: "unbounded" },
    );
    yield* setCrew(press, [ann, bob]);
    const stamp = yield* sql`
      SELECT created_by FROM crew_assignments
      WHERE week_of = ${week}::date AND machine_code = ${press} LIMIT 1
    `;
    expect(stamp).toEqual([{ created_by: testUser.id }]);

    // An operator may run two machines in a week; machines come in planning order.
    yield* setCrew(folder, [ann]);
    const both = yield* setCrew(old, [cy]);
    expect(ours(both).map((a) => a[0])).toEqual([folder, press, press, old]);
    expect(both.assignments.find((a) => a.operatorCode === cy)!.operatorName).toBe(cy);

    // Setting a machine's crew replaces it; an empty list clears it.
    yield* setCrew(press, [bob]);
    const cleared = yield* setCrew(folder, []);
    expect(ours(cleared)).toEqual([
      [press, bob],
      [old, cy],
    ]);
    expect(ours(yield* rpc.weekCrew({ weekOf: week }))).toEqual(ours(cleared));

    yield* setCrew(press, [bob, "ZZNOBODY"]).pipe(
      refusedAs("UnknownReference", { field: "operatorCodes", value: "ZZNOBODY" }),
    );
    yield* setCrew("ZZNONE", []).pipe(refusedAs("NotFound"));
    const tuesday = addDays(week, 1);
    yield* setCrew(press, [], tuesday).pipe(
      refusedAs("ValidationFailed", { message: "weekOf must be a Monday" }),
    );
    yield* rpc.weekCrew({ weekOf: tuesday }).pipe(refusedAs("ValidationFailed"));

    // Copying replaces next week's crew, leaving out machines and operators not in use.
    yield* setCrew(folder, [ann], nextWeek);
    yield* update("machines", { code: old }, { active: false });
    yield* setCrew(folder, [cy]);
    yield* retire(cy);
    const copied = yield* rpc.copyWeekCrew({ fromWeek: week, toWeek: nextWeek });
    expect(copied.weekOf).toBe(nextWeek);
    expect(ours(copied)).toEqual([[press, bob]]);
    yield* setCrew(press, [cy]).pipe(refusedAs("UnknownReference"));

    yield* rpc.copyWeekCrew({ fromWeek: week, toWeek: week }).pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .copyWeekCrew({ fromWeek: week, toWeek: tuesday })
      .pipe(refusedAs("ValidationFailed", { message: "toWeek must be a Monday" }));
  });
});
