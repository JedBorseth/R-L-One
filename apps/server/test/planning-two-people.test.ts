import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, testLayer, zz } from "./support.ts";

/**
 * Planning while other people work: nobody's change is written over unseen, a bulk move goes
 * back exactly as it was, a shipped order's job leaves the plan, and goods that slip past the
 * day a job runs are flagged and told.
 */

const day = (s: string) => s as IsoDate;
/** Mondays and Tuesdays nobody else's tests plan on. */
const MON = day("2034-06-05");
const TUE = day("2034-06-06");
const WED = day("2034-06-07");
const THU = day("2034-06-08");

const planner = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const id = `zz-${zz("U").toLowerCase()}`;
  const user = { id, email: `${id}@rlpackaging.ca`, name: "ZZ Planner" };
  yield* sql`INSERT INTO auth_user (id, name, email, email_verified)
             VALUES (${id}, ${user.name}, ${user.email}, true)`;
  yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, 'production')`;
  return staffUserWithRoles(user, ["production"]);
}).pipe(Effect.orDie);

/** Two machines for the same work, with their own setup and speed. */
const twins = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const operation = yield* fixtures.referenceCode("operation_code", "ZZTW");
  const a = yield* fixtures.machine();
  const b = yield* fixtures.machine();
  yield* sql`UPDATE machines SET operation_code = ${operation}, setup_minutes = 30,
               run_speed = 1000, operators = 2 WHERE code = ${a}`;
  yield* sql`UPDATE machines SET operation_code = ${operation}, setup_minutes = 45,
               run_speed = 500, operators = 1 WHERE code = ${b}`;
  return { a, b };
});

/** An order for 1,000 with a job over `machines`, due 2034-06-16. */
const orderJob = (machines: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(RlOneRpcs);
    const customerCode = yield* fixtures.customer();
    const { specNo } = yield* fixtures.spec(customerCode, { machines });
    const { line } = yield* client.createOrderFromSpec({
      specNo,
      quantity: 1000,
      price: 2,
      dueOn: day("2034-06-16"),
    });
    const woNo = line.worksOrderNo!;
    const steps = client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.operations));
    return { client, lineId: line.id, woNo, steps, ops: yield* steps };
  });

const plan = (steps: ReadonlyArray<readonly [number, IsoDate]>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const [id, on] of steps) {
      yield* sql`UPDATE job_operations SET planned_on = ${on}::date, sequence_on_day = NULL
                 WHERE id = ${id}`;
    }
  });

layer(testLayer(RpcHandlers), { timeout: 30_000 })("planning with other people", (it) => {
  it.effect("never saves a setup typed for one machine on another", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twins;
      const { client, ops, steps, woNo } = yield* orderJob([a]);
      const [step] = ops;
      const opened = { machineCode: a, setupMinutes: 30 };
      // Someone else moves the step while the form is open.
      yield* client.updateJobOperation({ operationId: step!.id, machineCode: b });
      const refused = yield* client
        .updateJobOperation({ operationId: step!.id, setupMinutes: 47, opened })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(refused).toHaveProperty("message", expect.stringContaining("changed the machine"));
      expect((yield* steps)[0]).toMatchObject({ machineCode: b, setupMinutes: 45 });

      // Meant for the machine it is on now, it saves.
      yield* client.updateJobOperation({
        operationId: step!.id,
        setupMinutes: 47,
        opened: { machineCode: b, setupMinutes: 45 },
      });
      expect((yield* steps)[0]!.setupMinutes).toBe(47);

      yield* client.updateWorksOrder({ woNo, jobNotes: "ZZ theirs" });
      const notes = yield* client
        .updateWorksOrder({ woNo, jobNotes: "ZZ mine", opened: { jobNotes: "" } })
        .pipe(Effect.flip);
      expect(notes).toHaveProperty("message", expect.stringContaining("changed the job notes"));
      const held = yield* client
        .holdWorksOrder({ woNo, reason: "ZZ waiting for ink", opened: { reason: null } })
        .pipe(
          Effect.andThen(
            client.holdWorksOrder({ woNo, reason: "ZZ no pallets", opened: { reason: null } }),
          ),
          Effect.flip,
        );
      expect(held).toHaveProperty("message", expect.stringContaining("changed the reason"));
    }),
  );

  it.effect("refuses a day picked for a step someone else has moved", () =>
    Effect.gen(function* () {
      const { a } = yield* twins;
      const { client, ops, steps, woNo } = yield* orderJob([a]);
      const id = ops[0]!.id;
      yield* plan([[id, TUE]]);
      const was = { plannedOn: MON, machineCode: a };
      const now = `job ${woNo} is now on ${a}, 06/06/34`;
      for (const change of [
        client.moveOperation({ operationId: id, plannedOn: THU, was }),
        client.planOperation({ operationId: id, plannedOn: THU, was }),
        client.unplanOperation({ operationId: id, was }),
        client.replanWorksOrder({ woNo, startOn: THU, was: [{ operationId: id, ...was }] }),
      ]) {
        const refused = yield* Effect.flip(change);
        expect(refused).toHaveProperty("message", expect.stringContaining(now));
      }
      expect((yield* steps)[0]!.plannedOn).toBe(TUE);
      yield* client.moveOperation({
        operationId: id,
        plannedOn: THU,
        was: { plannedOn: TUE, machineCode: a },
      });
      expect((yield* steps)[0]!.plannedOn).toBe(THU);

      const one = yield* fixtures.referenceCode("operator", zz("P"));
      const two = yield* fixtures.referenceCode("operator", zz("P"));
      const crew = (code: string) =>
        client.setMachineCrew({ weekOf: MON, machineCode: a, operatorCodes: [code], was: [] });
      yield* crew(one);
      expect(yield* crew(two).pipe(Effect.flip)).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("puts a bulk move back exactly: days, order, machine and its standards", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { a, b } = yield* twins;
      const next = yield* fixtures.machine();
      const first = yield* orderJob([a, next]);
      const second = yield* orderJob([a]);
      const { client } = first;
      yield* plan([
        [first.ops[0]!.id, MON],
        [first.ops[1]!.id, TUE],
        [second.ops[0]!.id, MON],
      ]);
      // Set by hand on this job, so not the machine's own.
      yield* client.updateJobOperation({ operationId: first.ops[0]!.id, setupMinutes: 12 });
      yield* sql`UPDATE job_operations SET sequence_on_day = 2, date_locked = true
                 WHERE id = ${first.ops[0]!.id}`;
      yield* sql`UPDATE job_operations SET sequence_on_day = 1 WHERE id = ${second.ops[0]!.id}`;
      const kept = Effect.all([first.steps, second.steps]);
      const before = yield* kept;

      const { moved, undo } = yield* client.applyPlanMoves({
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

      yield* client.undoPlanMoves({ steps: [undo[0]!, ...undo.slice(1)] });
      expect(yield* kept).toEqual(before);

      // Moved on since by someone else: the undo changes nothing.
      const again = yield* client.applyPlanMoves({
        moves: [{ operationId: second.ops[0]!.id, plannedOn: TUE }],
      });
      yield* plan([[second.ops[0]!.id, THU]]);
      const refused = yield* client
        .undoPlanMoves({ steps: [again.undo[0]!, ...again.undo.slice(1)] })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((yield* second.steps)[0]!.plannedOn).toBe(THU);
    }),
  );

  it.effect("takes a job off the plan once its order has shipped", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { a } = yield* twins;
      const shipped = yield* orderJob([a]);
      const open = yield* orderJob([a]);
      const { client } = shipped;
      yield* plan([
        [shipped.ops[0]!.id, day("2025-01-06")],
        [open.ops[0]!.id, day("2025-01-06")],
      ]);
      const seen = Effect.gen(function* () {
        const mine = (rows: ReadonlyArray<{ readonly woNo: number }>) =>
          rows.filter((r) => r.woNo === shipped.woNo || r.woNo === open.woNo).map((r) => r.woNo);
        const schedule = yield* client.machineSchedule({
          machineCode: a,
          from: day("2025-01-06"),
          to: day("2025-01-06"),
        });
        return [mine(schedule.operations), mine(yield* client.planArrears({ before: MON }))];
      });
      const both = [shipped.woNo, open.woNo];
      expect(yield* seen).toEqual([both, both]);
      yield* sql`UPDATE sales_order_lines SET despatched_qty = quantity WHERE id = ${shipped.lineId}`;
      expect(yield* seen).toEqual([[open.woNo], [open.woNo]]);
      const list = yield* client.listWorksOrders({ shippedInFull: true });
      expect(list.map((w) => w.woNo)).toContain(shipped.woNo);
      expect(list.map((w) => w.woNo)).not.toContain(open.woNo);

      // One making goods again shipped the first time round: it stays.
      const customerCode = yield* fixtures.customer();
      const [complaint] = yield* sql<{ id: number }>`
        INSERT INTO complaints (customer_code, reason_code, raised_on)
        VALUES (${customerCode}, 'LATE', '2034-06-01') RETURNING id`;
      yield* sql`INSERT INTO complaint_links (complaint_id, wo_no)
                 VALUES (${complaint!.id}, ${shipped.woNo})`;
      expect(yield* seen).toEqual([both, both]);
    }),
  );

  it.effect("keeps what is done on the week and sets hours planned beside hours booked", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { a } = yield* twins;
      const { client, ops } = yield* orderJob([a]);
      const id = ops[0]!.id;
      yield* plan([[id, MON]]);
      const operatorCode = yield* fixtures.referenceCode("operator", zz("P"));
      yield* sql`
        INSERT INTO production_bookings (job_operation_id, good_qty, setup_hours, run_hours,
                                         operator_code, booked_at)
        VALUES (${id}, 1000, 0.5, 1.5, ${operatorCode}, '2034-06-06 18:00Z')`;
      yield* sql`UPDATE job_operations SET completed_at = now(), booked_qty = 1000 WHERE id = ${id}`;
      const week = { machineCode: a, from: MON, to: THU };
      expect((yield* client.machineSchedule(week)).operations).toEqual([]);
      const { operations } = yield* client.machineSchedule({ ...week, doneFrom: MON });
      expect(operations).toMatchObject([{ operationId: id, estimatedHours: 0, wholeHours: 2.5 }]);
      expect((yield* client.machineSchedule({ ...week, doneFrom: TUE })).operations).toEqual([]);

      const hours = (yield* client.planHours({ from: MON, to: THU })).filter(
        (h) => h.machineCode === a,
      );
      // Half an hour's setup, and two people running for an hour and a half.
      expect(hours).toMatchObject([
        { day: MON, steps: 1, doneSteps: 1, plannedHours: 2.5, bookedHours: 0 },
        { day: TUE, steps: 0, doneSteps: 0, plannedHours: 0, bookedHours: 3.5 },
      ]);
    }),
  );

  it.effect("flags and tells the planner of outside work due back after the next step runs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const user = yield* planner;
      const { a } = yield* twins;
      const { client, ops, woNo } = yield* orderJob([yield* fixtures.machine(), a]);
      const process = yield* fixtures.referenceCode("outside_process", zz("X"));
      yield* client.updateJobOperation({ operationId: ops[0]!.id, outsideProcessCode: process });
      yield* plan([[ops[1]!.id, WED]]);
      const supplierCode = yield* fixtures.supplier();
      const [po] = yield* sql<{ poNo: number }>`
        INSERT INTO purchase_orders (po_no, supplier_code, type, category)
        VALUES (${900_000_000 + ops[0]!.id}, ${supplierCode}, 'sundry', 'out_work')
        RETURNING po_no AS "poNo"`;
      const [line] = yield* sql<{ id: number }>`
        INSERT INTO purchase_order_lines (po_no, line_no, description, quantity, price, unit_code,
                                          due_on, works_order_no, job_operation_id)
        VALUES (${po!.poNo}, 1, 'ZZ outside work', 1000, 1, 'EAC', ${TUE}::date, ${woNo},
                ${ops[0]!.id})
        RETURNING id`;
      const atRisk = client
        .jobsAtRisk({ asOf: MON, limit: 50 })
        .pipe(Effect.map((r) => r.arrivesLate!.rows.filter((x) => x.woNo === woNo)));
      const told = client.listNotifications({}).pipe(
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
        client.setExpectedDeliveryEta({ poLineIds: [line!.id], etaOn, etaPart: null, note: "" });

      // Due back on the very day is in time.
      yield* eta(WED);
      expect(yield* atRisk).toEqual([]);
      expect(yield* told).toEqual([]);

      yield* eta(THU);
      expect(yield* atRisk).toMatchObject([
        {
          waitsFor: "outwork",
          poNo: po!.poNo,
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
    }),
  );
});
