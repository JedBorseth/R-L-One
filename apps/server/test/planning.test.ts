import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs, type WeekCrew } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

/**
 * A fresh stock job for 1000 routed over `machines`, due Thursday 2033-03-03. A new job is
 * planned on its suggested days; this one is then taken back to the planning board's drawer,
 * as a job made before that, or one a planner unplanned, would be.
 */
const stockJob = (machines: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode, { machines });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const created = yield* client.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: day("2033-03-03"),
    });
    expect(created.operations.every((o) => o.plannedOn !== null)).toBe(true);
    yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${created.woNo}`;
    const job = yield* client.getWorksOrder({ woNo: created.woNo });
    return { client, job, ops: job.operations };
  });

/** A fresh machine with the given standards and planning fields. */
const machine = (fields: {
  resource?: string;
  operationCode?: string;
  setupMinutes?: number;
  runSpeed?: number;
  operators?: number;
  planningSeq?: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = yield* fixtures.machine();
    yield* sql`
      UPDATE machines
      SET planning_resource_code = ${fields.resource ?? null},
          operation_code = ${fields.operationCode ?? null},
          setup_minutes = ${fields.setupMinutes ?? 30}, run_speed = ${fields.runSpeed ?? 1000},
          operators = ${fields.operators ?? 2}, planning_seq = ${fields.planningSeq ?? 0}
      WHERE code = ${code}
    `;
    return code;
  });

/** The run order of a day's operations among `ids`: [id, sequence_on_day]. */
const runOrder = (ids: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: number; seq: number | null; plannedOn: string | null }>`
      SELECT id, sequence_on_day AS seq, planned_on::text AS "plannedOn" FROM job_operations
      WHERE id IN ${sql.in(ids)} ORDER BY sequence_on_day NULLS LAST, id
    `;
    return rows.map((r) => [r.id, r.seq, r.plannedOn]);
  });

/** How many statements `effect` sends to the database. */
const statements = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    let sent = 0;
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        const end = span.end.bind(span);
        span.end = (time, exit) => {
          if (span.attributes.has("db.query.text")) sent++;
          end(time, exit);
        };
        return span;
      },
    });
    yield* effect.pipe(Effect.withTracer(tracer));
    return sent;
  });

/** A random Monday well in the future, so repeated runs do not share a week. */
const randomMonday = () => day(addDays("2035-01-01", 7 * Math.floor(Math.random() * 5000)));

layer(testLayer(ProductionHandlers))("planning board RPCs", (it) => {
  it.effect("lists a job's unplanned operations, with the operation before each", () =>
    Effect.gen(function* () {
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const { client, job, ops } = yield* stockJob([m1, m2]);
      expect(ops.map((o) => o.plannedOn)).toEqual([null, null]);
      expect(job.plannedOn).toBeNull();
      expect(job.nextMachineCode).toBe(m1);

      const mine = <A extends { woNo: number }>(rows: ReadonlyArray<A>) =>
        rows.filter((r) => r.woNo === job.woNo);
      const drawer = mine(yield* client.unplannedOperations());
      expect(drawer).toHaveLength(2);
      expect(drawer[0]).toMatchObject({
        operationId: ops[0]!.id,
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
      });
      expect(drawer[1]).toMatchObject({
        seq: 30,
        machineCode: m2,
        previousMachineCode: m1,
        previousPlannedOn: null,
      });

      yield* client.markJobSheetPrinted({ woNo: job.woNo });
      yield* client.planOperation({ operationId: ops[0]!.id, plannedOn: day("2033-03-03") });
      const after = mine(yield* client.unplannedOperations());
      expect(after.map((o) => [o.seq, o.previousPlannedOn, o.jobSheetPrinted])).toEqual([
        [30, "2033-03-03", true],
      ]);

      // The schedule shows the operation before each one too.
      yield* client.planOperation({ operationId: ops[1]!.id, plannedOn: day("2033-03-04") });
      const scheduled = [];
      for (const machineCode of [m1, m2]) {
        const schedule = yield* client.machineSchedule({
          machineCode,
          from: day("2033-03-03"),
          to: day("2033-03-04"),
        });
        scheduled.push(...mine(schedule.operations));
      }
      expect(
        scheduled.map((o) => [o.machineCode, o.previousMachineCode, o.previousPlannedOn]),
      ).toEqual([
        [m1, null, null],
        [m2, m1, "2033-03-03"],
      ]);
      // A finished operation no longer comes first.
      yield* client.completeOperation({ operationId: ops[0]!.id });
      const later = yield* client.machineSchedule({
        machineCode: m2,
        from: day("2033-03-04"),
        to: day("2033-03-04"),
      });
      expect(mine(later.operations).map((o) => o.previousMachineCode)).toEqual([null]);
      expect(mine(yield* client.unplannedOperations())).toEqual([]);
    }),
  );

  it.effect("moves operations into a day's run order across a planning resource", () =>
    Effect.gen(function* () {
      const resource = yield* machine({});
      const a = yield* machine({ resource });
      const b = yield* machine({ resource, setupMinutes: 60, runSpeed: 500, operators: 3 });
      const jobA = yield* stockJob([a]);
      const jobB = yield* stockJob([b]);
      const jobC = yield* stockJob([a]);
      const [opA, opB, opC] = [jobA.ops[0]!.id, jobB.ops[0]!.id, jobC.ops[0]!.id];
      const { client } = jobA;
      const monday = day("2033-05-02");

      yield* client.moveOperation({ operationId: opA, plannedOn: monday });
      yield* client.moveOperation({ operationId: opB, plannedOn: monday });
      expect(yield* runOrder([opA, opB, opC])).toEqual([
        [opA, 1, monday],
        [opB, 2, monday],
        [opC, null, null],
      ]);
      // First in the day's order, across both machines of the resource.
      const moved = yield* client.moveOperation({
        operationId: opC,
        plannedOn: monday,
        position: 0,
      });
      expect(moved.map((o) => [o.id, o.plannedOn, o.sequenceOnDay])).toEqual([[opC, monday, 1]]);
      expect(yield* runOrder([opA, opB, opC])).toEqual([
        [opC, 1, monday],
        [opA, 2, monday],
        [opB, 3, monday],
      ]);
      // Within the day; a position past the end goes last.
      yield* client.moveOperation({ operationId: opC, plannedOn: monday, position: 1 });
      expect((yield* runOrder([opA, opB, opC])).map((r) => r[0])).toEqual([opA, opC, opB]);
      yield* client.moveOperation({ operationId: opA, plannedOn: monday, position: 99 });
      expect(yield* runOrder([opA, opB, opC])).toEqual([
        [opC, 1, monday],
        [opB, 2, monday],
        [opA, 3, monday],
      ]);

      // To the other machine of the resource, which brings its standards; Saturday snaps
      // past the catch-up Monday to Tuesday.
      const switched = yield* client.moveOperation({
        operationId: opA,
        machineCode: b,
        plannedOn: day("2033-05-07"),
      });
      expect(switched[0]).toMatchObject({
        machineCode: b,
        plannedOn: "2033-05-10",
        sequenceOnDay: 1,
        setupMinutes: 60,
        runSpeed: 500,
        operators: 3,
      });
    }),
  );

  it.effect("changes machine only to one that runs the operation, before any bookings", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const cut = yield* fixtures.referenceCode("operation_code", zz("OP"));
      const print = yield* fixtures.referenceCode("operation_code", zz("OP"));
      const m1 = yield* machine({ operationCode: cut });
      const m3 = yield* machine({
        operationCode: cut,
        setupMinutes: 45,
        runSpeed: 2000,
        operators: 3,
      });
      const m4 = yield* machine({ operationCode: print });
      const retired = yield* machine({ operationCode: cut });
      yield* sql`UPDATE machines SET active = false WHERE code = ${retired}`;
      const m5 = yield* machine({});
      const { client, ops } = yield* stockJob([m1, m5]);
      const [first, second] = [ops[0]!, ops[1]!];
      expect(first.operationCode).toBe(cut);

      // The later operation is planned first; moving the first past it pushes it on.
      yield* client.planOperation({ operationId: second.id, plannedOn: day("2033-06-01") });
      const moved = yield* client.moveOperation({
        operationId: first.id,
        machineCode: m3,
        plannedOn: day("2033-06-03"),
      });
      expect(moved.map((o) => [o.machineCode, o.plannedOn])).toEqual([
        [m3, "2033-06-03"],
        // Pushed past the catch-up Monday.
        [m5, "2033-06-07"],
      ]);
      expect(moved[0]).toMatchObject({
        operationCode: cut,
        setupMinutes: 45,
        runSpeed: 2000,
        operators: 3,
      });

      const otherOperation = yield* client
        .moveOperation({ operationId: first.id, machineCode: m4, plannedOn: day("2033-06-03") })
        .pipe(Effect.flip);
      expect(otherOperation).toMatchObject({
        _tag: "ValidationFailed",
        message: `${m4} does not do the work of ${m3}. To run the step on it anyway, open the job and press Change machine`,
      });
      const notInUse = yield* client
        .moveOperation({
          operationId: first.id,
          machineCode: retired,
          plannedOn: day("2033-06-03"),
        })
        .pipe(Effect.flip);
      expect(notInUse._tag).toBe("ValidationFailed");

      const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
      yield* client.bookProduction({ operationId: first.id, goodQty: 5, operatorCode });
      const booked = yield* client
        .moveOperation({ operationId: first.id, machineCode: m1, plannedOn: day("2033-06-03") })
        .pipe(Effect.flip);
      expect(booked._tag).toBe("InvalidState");
      // A booked operation can still move day on its own machine.
      const later = yield* client.moveOperation({
        operationId: first.id,
        machineCode: m3,
        plannedOn: day("2033-06-08"),
      });
      expect(later.map((o) => o.plannedOn)).toEqual(["2033-06-08", "2033-06-09"]);
    }),
  );

  it.effect("saves a batch of moves as the same moves saved one at a time", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const week = randomMonday();
      const on = (days: number) => day(addDays(week, days));

      /** Five jobs over two machines of their own, four moved about, and what that left. */
      const run = (batch: boolean) =>
        Effect.gen(function* () {
          const resource = yield* machine({ runSpeed: 1000 });
          const other = yield* machine({ resource, setupMinutes: 7, runSpeed: 812.5 });
          const last = yield* machine({ resource, setupMinutes: 9, runSpeed: 300 });
          const after = yield* machine({});
          const jobs = [];
          for (let i = 0; i < 5; i++) jobs.push(yield* stockJob([resource, after]));
          const { client } = jobs[0]!;
          const first = jobs.map((j) => j.ops[0]!.id);
          const second = jobs.map((j) => j.ops[1]!.id);
          const steps = jobs.flatMap((j) => j.ops.map((o) => o.id));
          yield* sql`UPDATE job_operations SET planned_on = ${on(1)}::date, sequence_on_day = NULL
                     WHERE id IN ${sql.in(first)}`;
          yield* sql`UPDATE job_operations SET planned_on = ${on(2)}::date
                     WHERE id IN ${sql.in(second)}`;
          yield* sql`UPDATE job_operations SET date_locked = true WHERE id = ${second[1]!}`;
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
            const whatIf = yield* client.planWhatIf({ from: week, to: on(13), moves });
            expect((yield* client.applyPlanMoves({ moves })).moved).toBe(moves.length);
            const { operations } = yield* client.machineSchedule({ from: week, to: on(13) });
            expect(whatIf.schedule.operations).toEqual(operations);
          } else {
            for (const { plannedOn, ...move } of moves) {
              yield* plannedOn === null
                ? client.unplanOperation(move)
                : client.moveOperation({ ...move, plannedOn });
            }
          }
          const plan = yield* sql<Record<string, unknown>>`
            SELECT id, planned_on::text AS "plannedOn", sequence_on_day AS place, date_locked,
                   machine_code AS machine, setup_minutes, run_speed::float8 AS speed
            FROM job_operations WHERE id IN ${sql.in(steps)} ORDER BY id`;
          const history = yield* sql<{ step: string; changes: unknown }>`
            SELECT record_id AS step, changes FROM change_history
            WHERE table_name = 'job_operations' AND id > ${before!.from}::bigint
              AND record_id IN ${sql.in(steps.map(String))}
            ORDER BY record_id::int, id`;
          // The two runs have their own steps and machines: say which, not their codes.
          const machines = [resource, other, last, after];
          const said = JSON.stringify([
            plan.map((row) => ({ ...row, id: steps.indexOf(row.id as number) })),
            history.map((row) => ({ ...row, step: steps.indexOf(Number(row.step)) })),
          ]);
          return JSON.parse(
            machines.reduce(
              (text, code, i) => text.replaceAll(`"${code}"`, `"machine ${i}"`),
              said,
            ),
          );
        });

      const [plan, history] = yield* run(false);
      expect(plan.filter((o: { place: number | null }) => o.place !== null)).not.toHaveLength(0);
      expect(history.length).toBeGreaterThan(8);
      expect(yield* run(true)).toEqual([plan, history]);
    }),
  );

  it.effect("refuses a batch whose cards another planner moved meanwhile, saving none of it", () =>
    Effect.gen(function* () {
      const press = yield* machine({});
      const monday = randomMonday();
      const [tuesday, friday] = [day(addDays(monday, 1)), day(addDays(monday, 4))];
      const jobs = [yield* stockJob([press]), yield* stockJob([press])];
      const { client } = jobs[0]!;
      const [a, b] = jobs.map((j) => j.ops[0]!.id) as [number, number];
      const drawer = { plannedOn: null, machineCode: press };

      // The other planner's move, made after this one opened the board.
      yield* client.moveOperation({ operationId: b, plannedOn: friday });
      const moves = [
        { operationId: a, plannedOn: tuesday, was: drawer },
        { operationId: b, plannedOn: tuesday, was: drawer },
      ] as const;
      const refused = yield* client.applyPlanMoves({ moves }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: String(b) });
      const days = Effect.map(runOrder([a, b]), (rows) => new Map(rows.map((r) => [r[0], r[2]])));
      expect(yield* days).toEqual(
        new Map([
          [a, null],
          [b, friday],
        ]),
      );
    }),
  );

  it.effect("moves a card, or a batch, without a statement for every card on the day", () =>
    Effect.gen(function* () {
      const press = yield* machine({});
      const monday = randomMonday();
      const tuesday = day(addDays(monday, 1));
      const jobs = [];
      for (let i = 0; i < 10; i++) jobs.push(yield* stockJob([press]));
      const { client } = jobs[0]!;
      const ids = jobs.map((j) => j.ops[0]!.id);
      const [a, b, c, ...rest] = ids as [number, number, number, ...Array<number>];
      const top = (operationId: number) => ({ operationId, plannedOn: tuesday, position: 0 });

      yield* client.moveOperation(top(a));
      const one = yield* statements(client.moveOperation(top(b)));
      yield* client.applyPlanMoves({
        moves: rest.map((operationId) => ({ operationId, plannedOn: tuesday })) as never,
      });
      expect(yield* statements(client.moveOperation(top(c)))).toBe(one);
      expect(yield* runOrder(ids)).toEqual([c, b, a, ...rest].map((id, i) => [id, i + 1, tuesday]));
      const whatIf = (moves: ReadonlyArray<number>) =>
        statements(client.planWhatIf({ from: monday, to: tuesday, moves: moves.map(top) }));
      expect(yield* whatIf(rest)).toBe(yield* whatIf([a]));
    }),
  );

  it.effect("lets planners rearrange the same days at once", () =>
    Effect.gen(function* () {
      const press = yield* machine({});
      const monday = randomMonday();
      const days = [day(addDays(monday, 1)), day(addDays(monday, 2))] as const;
      const jobs = [];
      for (let i = 0; i < 6; i++) jobs.push(yield* stockJob([press]));
      const { client } = jobs[0]!;
      const ids = jobs.map((j) => j.ops[0]!.id);
      for (const [i, operationId] of ids.entries()) {
        yield* client.moveOperation({ operationId, plannedOn: days[i % 2]! });
      }
      // Each takes cards from one day to the other, as the rest do the opposite.
      yield* Effect.forEach(
        ids,
        (operationId, i) =>
          Effect.forEach([1, 2, 3, 4, 5], (turn) =>
            client.moveOperation({
              operationId,
              plannedOn: days[(i + turn) % 2]!,
              position: 0,
            }),
          ),
        { concurrency: "unbounded" },
      );
      expect((yield* runOrder(ids)).map((r) => r[2]).sort()).toEqual(
        ids.map((_, i) => days[(i + 5) % 2]!).sort(),
      );
    }),
  );

  it.effect("says which later steps a move takes with it, brings them back, and undoes it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [m1, m2, m3] = [
        yield* fixtures.machine(),
        yield* fixtures.machine(),
        yield* fixtures.machine(),
      ] as const;
      const { client, ops, job } = yield* stockJob([m1, m2, m3]);
      const [a, b, c] = ops.map((o) => o.id) as [number, number, number];
      // Tuesday, Wednesday and the Friday before it is due on Thursday 2033-03-03.
      const days = ["2033-02-22", "2033-02-23", "2033-02-25"].map(day);
      for (const [i, id] of [a, b, c].entries()) {
        yield* sql`UPDATE job_operations SET planned_on = ${days[i]!}::date WHERE id = ${id}`;
      }
      const planned = client
        .getWorksOrder({ woNo: job.woNo })
        .pipe(Effect.map((j) => j.operations.map((o) => o.plannedOn)));

      // Thursday the 3rd: the steps after it are pushed to the 4th and, past the weekend and
      // the catch-up Monday, the 8th. Nothing is saved by asking.
      const move = { operationId: a, plannedOn: day("2033-03-03") };
      const preview = yield* client.previewPlanMoves({ moves: [move] });
      expect(preview.map((s) => [s.operationId, s.asked, s.from, s.to, s.jobDueOn])).toEqual([
        [a, true, "2033-02-22", "2033-03-03", "2033-03-03"],
        [b, false, "2033-02-23", "2033-03-04", "2033-03-03"],
        [c, false, "2033-02-25", "2033-03-08", "2033-03-03"],
      ]);
      expect(yield* planned).toEqual(days);

      yield* client.moveOperation(move);
      expect(yield* planned).toEqual(["2033-03-03", "2033-03-04", "2033-03-08"]);

      // Moved back on its own it leaves them; asked to, they follow straight on.
      const back = { operationId: a, plannedOn: days[0]! };
      expect((yield* client.previewPlanMoves({ moves: [back] })).map((s) => s.operationId)).toEqual(
        [a],
      );
      yield* client.moveOperation({ ...back, bringLater: true });
      expect(yield* planned).toEqual(["2033-02-22", "2033-02-23", "2033-02-24"]);

      // A locked step stays, and the ones after it follow it.
      yield* sql`UPDATE job_operations SET date_locked = true, planned_on = '2033-03-02'
                 WHERE id = ${b}`;
      yield* sql`UPDATE job_operations SET planned_on = '2033-03-15' WHERE id = ${c}`;
      yield* client.moveOperation({ ...back, plannedOn: day("2033-02-24"), bringLater: true });
      expect(yield* planned).toEqual(["2033-02-24", "2033-03-02", "2033-03-03"]);

      // Undo: every step back to its own day, unless somebody has moved one since.
      yield* sql`UPDATE job_operations SET date_locked = false WHERE id = ${b}`;
      const before = yield* planned;
      const shifts = yield* client.previewPlanMoves({ moves: [move] });
      yield* client.moveOperation(move);
      const undo = shifts.map((s) => ({
        operationId: s.operationId,
        plannedOn: s.from,
        was: { plannedOn: s.to, machineCode: s.machineCode },
      }));
      yield* client.applyPlanMoves({ moves: [undo[0]!, ...undo.slice(1)] });
      expect(yield* planned).toEqual(before);
      const again = yield* Effect.flip(
        client.applyPlanMoves({ moves: [undo[0]!, ...undo.slice(1)] }),
      );
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("re-plans a job back from a due date that has moved, or from a start day", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, job } = yield* stockJob([
        yield* fixtures.machine(),
        yield* fixtures.machine(),
      ]);
      const planned = client
        .getWorksOrder({ woNo: job.woNo })
        .pipe(Effect.map((j) => j.operations.map((o) => o.plannedOn)));
      yield* client.replanWorksOrder({ woNo: job.woNo });
      const first = yield* planned;
      expect(first.every((d) => d !== null && d <= "2033-03-03")).toBe(true);

      // Due two weeks sooner: the plan stays until it is re-planned, then ends by the new date.
      yield* client.updateWorksOrder({ woNo: job.woNo, dueOn: day("2033-02-17") });
      expect(yield* planned).toEqual(first);
      const preview = yield* client.previewReplan({ woNo: job.woNo });
      expect(preview.map((s) => s.from)).toEqual(first);
      expect(yield* planned).toEqual(first);
      yield* client.replanWorksOrder({ woNo: job.woNo });
      const moved = yield* planned;
      expect(moved).toEqual(preview.map((s) => s.to));
      expect(moved.every((d) => d !== null && d <= "2033-02-17")).toBe(true);
      expect(moved[0]! < moved[1]!).toBe(true);
      expect(yield* client.previewReplan({ woNo: job.woNo })).toEqual([]);

      // A locked date stays, with the step before it worked back from it.
      yield* sql`UPDATE job_operations SET planned_on = '2033-02-10', date_locked = true
                 WHERE id = ${job.operations[1]!.id}`;
      yield* client.replanWorksOrder({ woNo: job.woNo });
      expect((yield* planned)[1]).toBe("2033-02-10");
      expect((yield* planned)[0]! < "2033-02-10").toBe(true);

      yield* client.replanWorksOrder({ woNo: job.woNo, startOn: day("2033-03-02") });
      expect((yield* planned)[0]).toBe("2033-03-02");
    }),
  );

  it.effect("unplans an operation back to the drawer", () =>
    Effect.gen(function* () {
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const { client, job, ops } = yield* stockJob([m1, m2]);
      yield* client.planOperation({
        operationId: ops[0]!.id,
        plannedOn: day("2033-03-03"),
        sequenceOnDay: 4,
        lock: true,
      });
      const unplanned = yield* client.unplanOperation({ operationId: ops[0]!.id });
      expect(unplanned[0]).toMatchObject({
        plannedOn: null,
        sequenceOnDay: null,
        dateLocked: false,
      });
      const drawer = (yield* client.unplannedOperations()).filter((o) => o.woNo === job.woNo);
      expect(drawer.map((o) => o.operationId)).toEqual([ops[0]!.id, ops[1]!.id]);

      const missing = yield* client
        .unplanOperation({ operationId: 2_000_000_000 })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      const missingMove = yield* client
        .moveOperation({ operationId: 2_000_000_000, plannedOn: day("2033-03-03") })
        .pipe(Effect.flip);
      expect(missingMove._tag).toBe("NotFound");

      yield* client.completeOperation({ operationId: ops[0]!.id });
      const complete = yield* client.unplanOperation({ operationId: ops[0]!.id }).pipe(Effect.flip);
      expect(complete._tag).toBe("InvalidState");
      const completeMove = yield* client
        .moveOperation({ operationId: ops[0]!.id, plannedOn: day("2033-03-03") })
        .pipe(Effect.flip);
      expect(completeMove._tag).toBe("InvalidState");

      const other = yield* stockJob([m1]);
      yield* client.cancelWorksOrder({ woNo: other.job.woNo });
      const cancelled = yield* client
        .unplanOperation({ operationId: other.ops[0]!.id })
        .pipe(Effect.flip);
      expect(cancelled._tag).toBe("InvalidState");
      const cancelledMove = yield* client
        .moveOperation({ operationId: other.ops[0]!.id, plannedOn: day("2033-03-03") })
        .pipe(Effect.flip);
      expect(cancelledMove._tag).toBe("InvalidState");
      // A cancelled job's operations are not in the drawer.
      const all = yield* client.unplannedOperations();
      expect(all.some((o) => o.woNo === other.job.woNo)).toBe(false);
    }),
  );

  it.effect("shows the board to the shop floor but leaves planning to planners", () =>
    Effect.gen(function* () {
      const press = yield* machine({});
      const ann = yield* fixtures.referenceCode("operator", zz("OP"));
      const week = randomMonday();
      const { client, job } = yield* stockJob([press]);
      const shopfloor = asRoles(["shopfloor"]);

      const drawer = yield* client.unplannedOperations().pipe(shopfloor);
      expect(drawer.some((o) => o.woNo === job.woNo)).toBe(true);
      yield* client
        .machineSchedule({ machineCode: press, from: week, to: addDays(week, 6) })
        .pipe(shopfloor);
      yield* client.weekCrew({ weekOf: week }).pipe(shopfloor);

      const refusals = [
        yield* client
          .setMachineCrew({ weekOf: week, machineCode: press, operatorCodes: [ann] })
          .pipe(shopfloor, Effect.flip),
        yield* client
          .copyWeekCrew({ fromWeek: week, toWeek: addDays(week, 7) })
          .pipe(shopfloor, Effect.flip),
      ];
      for (const error of refusals) {
        expect(error).toMatchObject({ _tag: "Forbidden", permission: "production.edit" });
      }
    }),
  );

  it.effect("works out each operator's usual machine from bookings, else the crew", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ProductionRpcs);
      const week = randomMonday();
      const press = yield* machine({ planningSeq: 1 });
      const pressTwo = yield* machine({ resource: press });
      const folder = yield* machine({ planningSeq: 2 });
      const { ops } = yield* stockJob([folder, pressTwo]);
      const [onFolder, onPress] = [ops[0]!.id, ops[1]!.id];
      const ann = yield* fixtures.referenceCode("operator", zz("OP"));
      const bob = yield* fixtures.referenceCode("operator", zz("OP"));
      const cy = yield* fixtures.referenceCode("operator", zz("OP"));
      const gone = yield* fixtures.referenceCode("operator", zz("OP"));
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
      for (const [weeks, code] of [
        [0, folder],
        [1, folder],
        [2, press],
      ] as const) {
        yield* client.setMachineCrew({
          weekOf: addDays(week, -7 * weeks),
          machineCode: code,
          operatorCodes: [bob],
        });
      }
      // Cy booked once on the folder: bookings win over the crew.
      yield* client.setMachineCrew({
        weekOf: addDays(week, -14),
        machineCode: press,
        operatorCodes: [bob, cy],
      });
      yield* book(onFolder, cy, 5);
      // Inactive operators are left out.
      yield* book(onFolder, gone, 1);
      yield* sql`UPDATE reference_codes SET active = false WHERE kind = 'operator' AND code = ${gone}`;

      const usual = yield* client.usualMachines({ asOf: week });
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
      const before = yield* client.usualMachines({ asOf: addDays(week, -200) });
      expect(before.filter((u) => [ann, bob, cy].includes(u.operatorCode))).toEqual([]);
    }),
  );

  it.effect("keeps a daily tasks sheet per day, and finds the one before to start from", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ProductionRpcs);
      const monday = randomMonday();
      const friday = addDays(monday, -3);
      const sheet = (operator: string) => ({
        people: [
          {
            id: "p1",
            operator,
            lines: [{ id: "l1", machine: "ZZM", order: null, note: "+1 temp" }],
          },
        ],
        temp: [{ id: "t1", machine: "Gluing", people: "2", note: "ZZ rush" }],
        track: [{ id: "k1", text: "ZZ job due Dec 9" }],
        reminders: [],
      });

      const empty = yield* client.dailyTasks({ day: monday });
      expect(empty).toMatchObject({ day: monday, sheet: null, previous: null, updatedAt: null });

      yield* client.saveDailyTasks({ day: friday, sheet: sheet("ZZ Ann") });
      const monday1 = yield* client.dailyTasks({ day: monday });
      expect(monday1.sheet).toBeNull();
      expect(monday1.previous).toEqual({ day: friday, sheet: sheet("ZZ Ann") });
      // A sheet more than two weeks back is too old to start from.
      expect((yield* client.dailyTasks({ day: addDays(friday, 15) })).previous).toBeNull();

      yield* client.saveDailyTasks({ day: monday, sheet: sheet("ZZ Bob") });
      yield* client.saveDailyTasks({ day: monday, sheet: sheet("ZZ Cy") });
      const kept = yield* client.dailyTasks({ day: monday });
      expect(kept.sheet).toEqual(sheet("ZZ Cy"));
      expect(kept.updatedBy).toBe(testUser.name);
      expect(kept.updatedAt).toBeInstanceOf(Date);

      // Two planners on one sheet: the second is told, not saved over the first.
      const mine = yield* client.saveDailyTasks({
        day: monday,
        sheet: sheet("ZZ Eve"),
        was: kept.updatedAt,
      });
      const stale = yield* client
        .saveDailyTasks({ day: monday, sheet: sheet("ZZ Fay"), was: kept.updatedAt })
        .pipe(Effect.flip);
      expect(stale).toMatchObject({ _tag: "InvalidState" });
      const unkept = yield* client
        .saveDailyTasks({ day: monday, sheet: sheet("ZZ Fay"), was: null })
        .pipe(Effect.flip);
      expect(unkept).toMatchObject({ _tag: "InvalidState" });
      const now = yield* client.dailyTasks({ day: monday });
      expect(now.sheet).toEqual(sheet("ZZ Eve"));
      expect(now.updatedAt).toEqual(mine.updatedAt);
      yield* client.saveDailyTasks({ day: monday, sheet: sheet("ZZ Cy"), was: mine.updatedAt });

      // Looking needs production.view; changing it, production.edit.
      const shopfloor = asRoles(["shopfloor"]);
      yield* client.dailyTasks({ day: monday }).pipe(shopfloor);
      const refused = yield* client
        .saveDailyTasks({ day: monday, sheet: sheet("ZZ Dee") })
        .pipe(shopfloor, Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "production.edit" });

      yield* client.clearDailyTasks({ day: monday });
      expect((yield* client.dailyTasks({ day: monday })).sheet).toBeNull();
    }),
  );

  it.effect("lists jobs due soon for the daily tasks sheet, soonest first, with their route", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ProductionRpcs);
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const due = randomMonday();
      const later = yield* client.createStockWorksOrder({
        partId,
        quantity: 500,
        dueOn: addDays(due, 1),
      });
      const soon = yield* client.createStockWorksOrder({ partId, quantity: 1200, dueOn: due });
      const gone = yield* client.createStockWorksOrder({ partId, quantity: 10, dueOn: due });
      yield* client.cancelWorksOrder({ woNo: gone.woNo });
      const ours = (jobs: ReadonlyArray<{ woNo: number }>) =>
        jobs.filter((j) => [later.woNo, soon.woNo, gone.woNo].includes(j.woNo));

      const firstDay = yield* client.upcomingJobs({ from: due, through: due });
      expect(ours(firstDay)).toEqual([
        expect.objectContaining({
          woNo: soon.woNo,
          partNo: soon.partNo,
          dueOn: due,
          route: `${m1} ${m2}`,
          quantity: 1200,
          nextMachineCode: m1,
        }),
      ]);
      const twoDays = yield* client.upcomingJobs({ from: due, through: addDays(due, 1) });
      expect(ours(twoDays).map((j) => j.woNo)).toEqual([soon.woNo, later.woNo]);
      // Without a start, overdue jobs of any age count too.
      const all = yield* client.upcomingJobs({ through: addDays(due, 1) });
      expect(all.length).toBeGreaterThan(0);
      expect(all.every((j) => j.dueOn <= addDays(due, 1))).toBe(true);

      // Looking needs production.view.
      yield* client.upcomingJobs({ from: due, through: due }).pipe(asRoles(["shopfloor"]));
    }),
  );

  it.effect("keeps a weekly crew per machine and copies it to another week", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ProductionRpcs);
      const week = randomMonday();
      const nextWeek = addDays(week, 7);
      const press = yield* machine({ planningSeq: 2 });
      const folder = yield* machine({ planningSeq: 1 });
      const old = yield* machine({ planningSeq: 3 });
      const ann = yield* fixtures.referenceCode("operator", zz("OP"));
      const bob = yield* fixtures.referenceCode("operator", zz("OP"));
      const cy = zz("OP");
      yield* sql`
        INSERT INTO reference_codes (kind, code, description) VALUES ('operator', ${cy}, '')
      `;
      const ours = (crew: WeekCrew) =>
        crew.assignments
          .filter((a) => [press, folder, old].includes(a.machineCode))
          .map((a) => [a.machineCode, a.operatorCode]);

      const set = yield* client.setMachineCrew({
        weekOf: week,
        machineCode: press,
        operatorCodes: [ann, bob, ann],
      });
      expect(set.weekOf).toBe(week);
      expect(ours(set).sort()).toEqual(
        [
          [press, ann],
          [press, bob],
        ].sort(),
      );
      expect(set.assignments.find((a) => a.operatorCode === ann)!.operatorName).toBe(
        "Test operator",
      );
      // A name pressed twice quickly sends two saves at once: neither fails.
      yield* Effect.all(
        [[ann], [ann, bob], [ann, bob]].map((operatorCodes) =>
          client.setMachineCrew({ weekOf: week, machineCode: press, operatorCodes }),
        ),
        { concurrency: "unbounded" },
      );
      yield* client.setMachineCrew({
        weekOf: week,
        machineCode: press,
        operatorCodes: [ann, bob],
      });
      const [stamp] = yield* sql<{ createdBy: string }>`
        SELECT created_by AS "createdBy" FROM crew_assignments
        WHERE week_of = ${week}::date AND machine_code = ${press} LIMIT 1
      `;
      expect(stamp!.createdBy).toBe(testUser.id);

      // An operator may run two machines in a week; machines come in planning order.
      yield* client.setMachineCrew({ weekOf: week, machineCode: folder, operatorCodes: [ann] });
      const both = yield* client.setMachineCrew({
        weekOf: week,
        machineCode: old,
        operatorCodes: [cy],
      });
      expect(ours(both).map((a) => a[0])).toEqual([folder, press, press, old]);
      expect(both.assignments.find((a) => a.operatorCode === cy)!.operatorName).toBe(cy);

      // Setting a machine's crew replaces it; an empty list clears it.
      yield* client.setMachineCrew({ weekOf: week, machineCode: press, operatorCodes: [bob] });
      const cleared = yield* client.setMachineCrew({
        weekOf: week,
        machineCode: folder,
        operatorCodes: [],
      });
      expect(ours(cleared)).toEqual([
        [press, bob],
        [old, cy],
      ]);
      expect(ours(yield* client.weekCrew({ weekOf: week }))).toEqual(ours(cleared));

      const unknown = yield* client
        .setMachineCrew({ weekOf: week, machineCode: press, operatorCodes: [bob, "ZZNOBODY"] })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({
        _tag: "UnknownReference",
        field: "operatorCodes",
        value: "ZZNOBODY",
      });
      const noMachine = yield* client
        .setMachineCrew({ weekOf: week, machineCode: "ZZNONE", operatorCodes: [] })
        .pipe(Effect.flip);
      expect(noMachine._tag).toBe("NotFound");
      const tuesday = addDays(week, 1);
      const notMonday = yield* client
        .setMachineCrew({ weekOf: tuesday, machineCode: press, operatorCodes: [] })
        .pipe(Effect.flip);
      expect(notMonday).toMatchObject({
        _tag: "ValidationFailed",
        message: "weekOf must be a Monday",
      });
      const readTuesday = yield* client.weekCrew({ weekOf: tuesday }).pipe(Effect.flip);
      expect(readTuesday._tag).toBe("ValidationFailed");

      // Copying replaces next week's crew, leaving out machines and operators not in use.
      yield* client.setMachineCrew({ weekOf: nextWeek, machineCode: folder, operatorCodes: [ann] });
      yield* sql`UPDATE machines SET active = false WHERE code = ${old}`;
      yield* client.setMachineCrew({ weekOf: week, machineCode: folder, operatorCodes: [cy] });
      yield* sql`UPDATE reference_codes SET active = false WHERE kind = 'operator' AND code = ${cy}`;
      const copied = yield* client.copyWeekCrew({ fromWeek: week, toWeek: nextWeek });
      expect(copied.weekOf).toBe(nextWeek);
      expect(ours(copied)).toEqual([[press, bob]]);
      const inactive = yield* client
        .setMachineCrew({ weekOf: week, machineCode: press, operatorCodes: [cy] })
        .pipe(Effect.flip);
      expect(inactive._tag).toBe("UnknownReference");

      const same = yield* client.copyWeekCrew({ fromWeek: week, toWeek: week }).pipe(Effect.flip);
      expect(same._tag).toBe("ValidationFailed");
      const badCopy = yield* client
        .copyWeekCrew({ fromWeek: week, toWeek: tuesday })
        .pipe(Effect.flip);
      expect(badCopy).toMatchObject({
        _tag: "ValidationFailed",
        message: "toWeek must be a Monday",
      });
    }),
  );
});
