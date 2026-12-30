import { expect, layer } from "@effect/vitest";
import {
  BRIEF_NOTE_LENGTH,
  BriefRpcs,
  type IsoDate,
  ProductionRpcs,
  QueueRpcs,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BriefHandlers } from "../src/brief/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

const TestLive = testLayer(Layer.mergeAll(BriefHandlers, ProductionHandlers, QueueHandlers));

/**
 * The brief reads the whole company, and other tests share the database. So each test asks for
 * a day no other test's records are near (both are Mondays: one before every record, for what
 * is overdue, one after, for the rest) and is rolled back, which lets it assert whole lists.
 */
const PAST = "1996-01-01" as IsoDate;
const FUTURE = "2401-01-01" as IsoDate;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );
/** A document number of no sequence, so a test holds no sequence's lock until it rolls back. */
let nextNo = 1_500_000_000 + Math.floor(Math.random() * 500_000_000);
const number = () => nextNo++;

interface Step {
  readonly machine: string;
  readonly on: IsoDate | null;
  readonly hours?: number;
  readonly done?: boolean;
  readonly outside?: boolean;
  readonly booked?: number;
}

/** An order line (or none) and its job, made of `board`, with `steps` in order. */
const job = (options: {
  readonly due: IsoDate;
  readonly steps?: ReadonlyArray<Step>;
  readonly status?: string;
  readonly printed?: boolean;
  readonly board?: "stock" | "mill";
  readonly forStock?: boolean;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId, specNo } = yield* fixtures.spec(customerCode);
    const board = yield* fixtures.boardPart();
    const supplierCode = yield* fixtures.supplier();
    if (options.board === "stock") {
      yield* sql`UPDATE spec_versions SET stock_board_part_id = ${board.partId}
                 WHERE id = ${specVersionId}`;
    } else if (options.board === "mill") {
      const id = yield* fixtures.supplies(supplierCode, board.materialId);
      yield* sql`UPDATE spec_versions SET supplier_material_id = ${id} WHERE id = ${specVersionId}`;
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    let orderNo: number | null = null;
    let lineId: number | null = null;
    if (!options.forStock) {
      orderNo = number();
      yield* sql`INSERT INTO sales_orders (order_no, customer_code, customer_po)
                 VALUES (${orderNo}, ${customerCode}, 'ZZ-PO-1')`;
      lineId = yield* firstId(sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
        VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 2, ${options.due}) RETURNING id
      `);
    }
    const woNo = number();
    yield* sql`
      INSERT INTO works_orders (wo_no, part_id, sales_order_line_id, quantity, due_on, status,
                                job_sheet_printed_at)
      VALUES (${woNo}, ${partId}, ${lineId}, 1000, ${options.due}, ${options.status ?? "open"},
              ${options.printed === false ? null : new Date()})
    `;
    let seq = 0;
    for (const step of options.steps ?? []) {
      seq += 10;
      if (step.outside) yield* fixtures.referenceCode("outside_process", "ZZOUT");
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_on, setup_minutes, planned_qty,
                                    booked_qty, completed_at, outside_process_code)
        VALUES (${woNo}, ${seq}, ${step.machine}, ${step.on}, ${(step.hours ?? 1) * 60}, 1000,
                ${step.booked ?? 0}, ${step.done ? new Date() : null},
                ${step.outside ? "ZZOUT" : null})
      `;
    }
    return { woNo, orderNo, lineId, partId, customerCode, specNo, supplierCode, board };
  }).pipe(Effect.orDie);

/** A PO of `type` with one line, due on `due`. */
const purchase = (options: {
  readonly supplierCode: string;
  readonly due: IsoDate;
  readonly type?: string;
  readonly category?: string;
  readonly partId?: number;
  readonly woNo?: number;
  readonly lineId?: number | null;
  readonly received?: number;
  readonly status?: string;
  readonly orderStatus?: string;
  readonly acknowledged?: boolean;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const poNo = number();
    yield* sql`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code, status)
      VALUES (${poNo}, ${options.type ?? "board"}, ${options.category ?? "raw_material"},
              ${options.supplierCode}, ${options.orderStatus ?? "open"})
    `;
    yield* sql`
      INSERT INTO purchase_order_lines (po_no, line_no, part_id, description, quantity, price,
                                        due_on, works_order_no, sales_order_line_id, received_qty,
                                        status, acknowledged_at)
      VALUES (${poNo}, 1, ${options.partId ?? null}, 'ZZ line', 600, 1.5, ${options.due},
              ${options.woNo ?? null}, ${options.lineId ?? null}, ${options.received ?? 0},
              ${options.status ?? "open"}, ${options.acknowledged ? new Date() : null})
    `;
    return poNo;
  }).pipe(Effect.orDie);

const pallet = (partId: number, quantity: number, woNo: number | null = null) =>
  SqlClient.SqlClient.use((sql) =>
    firstId(sql`INSERT INTO pallets (part_id, quantity, works_order_no)
                VALUES (${partId}, ${quantity}, ${woNo}) RETURNING id`),
  );

const brief = (asOf: IsoDate) =>
  RpcTest.makeClient(BriefRpcs).pipe(Effect.flatMap((client) => client.operationsBrief({ asOf })));

layer(TestLive)("operations brief", (it) => {
  it.effect("finds the plant's next normal working day", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const next = (asOf: IsoDate) =>
          brief(asOf).pipe(Effect.map((b) => [b.asOf, b.nextWorkingDay]));
        const friday = addDays(FUTURE, 4);
        expect(yield* next(FUTURE)).toEqual([FUTURE, addDays(FUTURE, 1)]);
        // Over the weekend and the plant's Monday, a catch-up day, which is no normal day.
        expect(yield* next(friday)).toEqual([friday, addDays(FUTURE, 8)]);
        // Nor is a day the plant is shut.
        yield* sql`INSERT INTO calendar_days (machine_code, day, hours)
                   VALUES (NULL, ${addDays(FUTURE, 8)}, 0)`;
        expect(yield* next(friday)).toEqual([friday, addDays(FUTURE, 9)]);
        // One machine working that day does not open the plant.
        const machine = yield* fixtures.machine();
        yield* sql`INSERT INTO calendar_days (machine_code, day, hours)
                   VALUES (${machine}, ${addDays(FUTURE, 8)}, 8)`;
        expect((yield* next(friday))[1]).toBe(addDays(FUTURE, 9));
      }),
    ),
  );

  it.effect("lists the caller's own tasks: overdue, due today and recently completed", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(BriefRpcs);
        const email = `${zz("T").toLowerCase()}@rlpackaging.ca`;
        // Signed in with capitals; tasks keep the address in lower case.
        const me = staffUserWithRoles(
          { id: testUser.id, email: email.toUpperCase(), name: "ZZ Me" },
          ["sales"],
        );
        const customerCode = yield* fixtures.customer();
        const { specId, specNo } = yield* fixtures.spec(customerCode);
        const type = yield* fixtures.referenceCode("crm_task_type", "ZZCALL");
        const asOf = "2026-06-10" as IsoDate;
        const task = (due: string, completedAt: string | null = null, assignedTo = email) =>
          firstId(sql`
            INSERT INTO crm_tasks (customer_code, spec_id, task_type_code, assigned_to, due_on,
                                   notes, completed_at, completion_note)
            VALUES (${customerCode}, ${specId}, ${type}, ${assignedTo}, ${due}, 'ZZ ring them',
                    ${completedAt}::timestamptz, ${completedAt ? "ZZ done" : ""})
            RETURNING id
          `);
        const yesterday = yield* task("2026-06-09");
        const oldest = yield* task("2026-05-01");
        const today = yield* task("2026-06-10");
        yield* task("2026-06-11");
        yield* task("2026-06-09", null, "zz-someone-else@rlpackaging.ca");
        // Vancouver is UTC-7: 06:59Z is still the day before there.
        const lastThing = yield* task("2026-06-20", "2026-06-11T06:59:00Z");
        const weekAgo = yield* task("2026-06-01", "2026-06-03T07:00:00Z");
        yield* task("2026-06-01", "2026-06-11T07:00:00Z");
        yield* task("2026-06-01", "2026-06-03T06:59:00Z");
        yield* task("2026-06-09", "2026-06-09T18:00:00Z", "zz-someone-else@rlpackaging.ca");

        const ids = (list: { count: number; rows: ReadonlyArray<{ id: number }> }) => ({
          count: list.count,
          ids: list.rows.map((r) => r.id),
        });
        const tasks = (yield* client.operationsBrief({ asOf }).pipe(as(me))).tasks!;
        expect(ids(tasks.overdue)).toEqual({ count: 2, ids: [oldest, yesterday] });
        expect(ids(tasks.dueToday)).toEqual({ count: 1, ids: [today] });
        expect(ids(tasks.recentlyCompleted)).toEqual({ count: 2, ids: [lastThing, weekAgo] });
        expect(tasks.dueToday.rows[0]).toEqual({
          id: today,
          customerCode,
          customerName: "Test Customer",
          specNo,
          specDescription: "Test RSC",
          quoteNo: null,
          quoteReference: null,
          taskTypeCode: "ZZCALL",
          taskType: "Test crm_task_type",
          dueOn: asOf,
          notes: "ZZ ring them",
          completedAt: null,
          completionNote: "",
        });
        expect(tasks.recentlyCompleted.rows[0]).toMatchObject({
          completedAt: new Date("2026-06-11T06:59:00Z"),
          completionNote: "ZZ done",
        });

        // `limit` shortens the rows, not the count; a long note is cut.
        yield* sql`UPDATE crm_tasks SET notes = repeat('z', 2000) WHERE id = ${oldest}`;
        const short = (yield* client.operationsBrief({ asOf, limit: 1 }).pipe(as(me))).tasks!;
        expect(ids(short.overdue)).toEqual({ count: 2, ids: [oldest] });
        expect(short.overdue.rows[0]!.notes).toBe(`${"z".repeat(BRIEF_NOTE_LENGTH)}…`);
      }),
    ),
  );

  it.effect("lists the jobs overdue", () =>
    rolledBack(
      Effect.gen(function* () {
        const a = yield* fixtures.machine();
        const b = yield* fixtures.machine();
        const late = addDays(PAST, -3);
        const started = yield* job({
          due: late,
          status: "in_progress",
          steps: [
            { machine: a, on: late, done: true, booked: 900 },
            { machine: b, on: addDays(PAST, 2), booked: 250 },
          ],
        });
        const forStock = yield* job({ due: addDays(PAST, -10), forStock: true });
        yield* job({ due: PAST });
        yield* job({ due: late, status: "complete" });
        yield* job({ due: late, status: "cancelled" });

        const overdue = (yield* brief(PAST)).overdueJobs!;
        expect(overdue.count).toBe(2);
        expect(overdue.rows.map((r) => r.woNo)).toEqual([forStock.woNo, started.woNo]);
        expect(overdue.rows[0]).toMatchObject({
          customerCode: forStock.customerCode,
          orderNo: null,
          customerPo: "",
          daysLate: 10,
          nextMachineCode: null,
          plannedOn: null,
        });
        expect(overdue.rows[1]).toEqual({
          woNo: started.woNo,
          status: "in_progress",
          customerCode: started.customerCode,
          customerName: "Test Customer",
          customerPo: "ZZ-PO-1",
          orderNo: started.orderNo,
          partNo: expect.stringContaining(started.specNo),
          specNo: started.specNo,
          description: "Test RSC",
          quantity: 1000,
          dueOn: late,
          rush: false,
          movableLineId: expect.any(Number),
          dateMove: null,
          daysLate: 3,
          madeQty: 250,
          nextMachineCode: b,
          plannedOn: addDays(PAST, 2),
        });
        // So does the At risk panel.
        const risk = yield* RpcTest.makeClient(BriefRpcs).pipe(
          Effect.flatMap((client) => client.jobsAtRisk({ asOf: PAST })),
        );
        expect(risk.overdue).toEqual(overdue);
        // The Production list's "Late" says the same.
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        expect((yield* production.worksOrderCounts({ asOf: PAST })).late).toBe(2);
      }),
    ),
  );

  it.effect("flags jobs planned to finish after they are due", () =>
    rolledBack(
      Effect.gen(function* () {
        const a = yield* fixtures.machine();
        const b = yield* fixtures.machine();
        const due = addDays(FUTURE, 2);
        const after = (n: number) => addDays(due, n);
        const late = yield* job({
          due,
          steps: [
            { machine: a, on: after(-1) },
            { machine: b, on: after(5) },
            { machine: a, on: null },
          ],
        });
        const later = yield* job({ due, steps: [{ machine: a, on: after(9) }] });
        // Already overdue: after the ones that can still be saved, the longest first. Later than
        // any job other test files leave planned (planning.test.ts goes about 36,000 days).
        const overdue = yield* job({
          due: addDays(FUTURE, -1),
          steps: [{ machine: a, on: addDays(FUTURE, 100_000) }],
        });
        // On the day; done; a supplier's step; bought whole; finished; not planned.
        yield* job({ due, steps: [{ machine: a, on: due }] });
        yield* job({
          due,
          steps: [
            { machine: a, on: after(5), done: true },
            { machine: b, on: after(5), outside: true },
          ],
        });
        const bought = yield* job({ due, steps: [{ machine: a, on: after(5) }] });
        yield* purchase({
          supplierCode: bought.supplierCode,
          due,
          type: "back_to_back",
          category: "bought_in",
          woNo: bought.woNo,
        });
        yield* job({ due, status: "complete", steps: [{ machine: a, on: after(5) }] });
        yield* job({ due, steps: [{ machine: a, on: null }] });

        const { finishingLate } = (yield* brief(FUTURE)).planFlags!;
        const ahead = finishingLate.rows.filter((r) => !r.overdue);
        expect(ahead.map((r) => [r.woNo, r.plannedFinishOn, r.daysAfterDue])).toEqual([
          [later.woNo, after(9), 9],
          [late.woNo, after(5), 5],
        ]);
        expect(ahead[1]).toMatchObject({ lastMachineCode: b, dueOn: due, specNo: late.specNo });
        expect(finishingLate.rows[2]).toMatchObject({ woNo: overdue.woNo, daysAfterDue: 100_001 });
        expect(finishingLate.count).toBeGreaterThanOrEqual(3);

        // The At risk panel has the same rows, with the job already overdue in its own list only.
        const risk = yield* RpcTest.makeClient(BriefRpcs).pipe(
          Effect.flatMap((client) => client.jobsAtRisk({ asOf: FUTURE })),
        );
        expect(risk.willBeLate).toEqual({ count: ahead.length, rows: ahead });
        expect(risk.willBeLate.rows.map((r) => r.woNo)).not.toContain(overdue.woNo);
      }),
    ),
  );

  it.effect("flags machines planned past their hours, as the planning board adds them up", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const press = yield* fixtures.machine();
        const carried = yield* fixtures.machine();
        const other = yield* fixtures.machine();
        yield* sql`UPDATE machines SET planning_resource_code = ${press} WHERE code = ${carried}`;
        // Eight hours a day for the press and the other machine, whatever the plant works.
        for (const code of [press, other]) {
          for (let day = 1; day <= 5; day++) {
            yield* sql`INSERT INTO working_week_days (machine_code, weekday, hours)
                       VALUES (${code}, ${day}, 8)`;
          }
        }
        const due = addDays(FUTURE, 60);
        const tuesday = addDays(FUTURE, 1);
        const saturday = addDays(FUTURE, 5);
        const lastDay = addDays(FUTURE, 13);
        yield* sql`INSERT INTO calendar_days (machine_code, day, hours)
                   VALUES (${other}, ${lastDay}, 2), (${other}, ${addDays(FUTURE, 14)}, 2)`;
        yield* job({
          due,
          steps: [
            // Exactly its hours, and a done step and a supplier's that take none.
            { machine: press, on: FUTURE, hours: 8 },
            { machine: press, on: FUTURE, hours: 5, done: true },
            { machine: press, on: FUTURE, hours: 5, outside: true },
            // Over only with the machine planned on it.
            { machine: press, on: tuesday, hours: 6 },
            { machine: carried, on: tuesday, hours: 3 },
            // Under on its own.
            { machine: other, on: tuesday, hours: 7.5 },
            { machine: other, on: saturday, hours: 1 },
            { machine: other, on: lastDay, hours: 3 },
            // Past the days checked, and before today (Arrears).
            { machine: other, on: addDays(FUTURE, 14), hours: 3 },
            { machine: other, on: addDays(FUTURE, -3), hours: 20 },
          ],
        });
        yield* job({ due, status: "cancelled", steps: [{ machine: press, on: FUTURE, hours: 9 }] });

        const { overloadedDays } = (yield* brief(FUTURE)).planFlags!;
        const flag = { machineName: "Test machine", operationCount: 1, catchUp: false };
        expect(overloadedDays).toEqual({
          count: 3,
          rows: [
            {
              ...flag,
              problem: "over_capacity",
              machineCode: press,
              day: tuesday,
              operationCount: 2,
              plannedHours: 9,
              capacityHours: 8,
              overHours: 1,
            },
            {
              ...flag,
              problem: "closed",
              machineCode: other,
              day: saturday,
              plannedHours: 1,
              capacityHours: 0,
              overHours: 1,
            },
            {
              ...flag,
              problem: "over_capacity",
              machineCode: other,
              day: lastDay,
              plannedHours: 3,
              capacityHours: 2,
              overHours: 1,
            },
          ],
        });

        // The board's own figures (`machineSchedule`), its rows added up by planning resource.
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const schedule = yield* production.machineSchedule({ from: FUTURE, to: lastDay });
        const onPress = schedule.days.filter(
          (d) => d.day === tuesday && (d.machineCode === press || d.machineCode === carried),
        );
        expect(onPress.reduce((sum, d) => sum + d.plannedHours, 0)).toBe(9);
        expect(onPress.find((d) => d.machineCode === press)?.capacityHours).toBe(8);
        const monday = schedule.days.find((d) => d.day === FUTURE && d.machineCode === press);
        expect(monday).toMatchObject({ plannedHours: 8, capacityHours: 8 });
      }),
    ),
  );

  it.effect("lists jobs that run by the next working day without their board", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const machine = yield* fixtures.machine();
        const friday = addDays(FUTURE, 4);
        const tuesday = addDays(FUTURE, 8);
        const due = addDays(FUTURE, 30);
        const planned = (on: IsoDate, board: "stock" | "mill" | undefined, status = "open") =>
          job({ due, status, steps: [{ machine, on }], ...(board ? { board } : {}) });

        const onOrder = yield* planned(friday, "mill");
        const poNo = yield* purchase({
          supplierCode: onOrder.supplierCode,
          due: addDays(friday, -1),
          partId: onOrder.board.partId,
          woNo: onOrder.woNo,
        });
        // The last day looked at, its stock sheet one short.
        const short = yield* planned(tuesday, "stock");
        yield* pallet(short.board.partId, 999);

        yield* planned(addDays(tuesday, 1), "mill");
        yield* planned(addDays(friday, -1), "mill");
        yield* planned(friday, "mill", "complete");
        yield* planned(friday, undefined);
        const enough = yield* planned(friday, "stock");
        yield* pallet(enough.board.partId, 1000);
        const held = yield* planned(friday, "mill");
        yield* pallet(held.board.partId, 1000, held.woNo);
        const issued = yield* planned(friday, "mill");
        const palletId = yield* pallet(issued.board.partId, 0);
        yield* sql`INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity)
                   VALUES (${issued.woNo}, ${palletId}, ${issued.board.partId}, 10)`;
        // Its next step ran here before: the one planned Friday is not the first to do.
        yield* job({
          due,
          board: "mill",
          steps: [
            { machine, on: addDays(friday, -2) },
            { machine, on: friday },
          ],
        });

        const shortages = (yield* brief(friday)).boardShortages!;
        expect(shortages.count).toBe(2);
        expect(shortages.rows.map((r) => [r.woNo, r.plannedOn, r.nextMachineCode])).toEqual([
          [onOrder.woNo, friday, machine],
          [short.woNo, tuesday, machine],
        ]);
        // Its PO is late on the brief's day, whatever today is.
        expect(shortages.rows[0]!.board).toMatchObject({
          state: "late",
          poNo,
          supplierCode: onOrder.supplierCode,
          supplierName: "Test Supplier",
          dueOn: addDays(friday, -1),
          sheetsRequired: 1000,
          onOrderQty: 600,
          heldQty: 0,
        });
        expect(shortages.rows[1]!.board).toMatchObject({
          state: "from_stock",
          source: "stock",
          stockQty: 999,
          sheetsRequired: 1000,
          poNo: null,
        });
      }),
    ),
  );

  it.effect("lists deliveries short of stock or on no trip", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const truck = zz("V");
        yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
                   VALUES (${truck}, 'ZZ Truck', 24, 10000)`;
        const tripNo = number();
        yield* sql`INSERT INTO trips (trip_no, trip_date, truck_code)
                   VALUES (${tripNo}, ${FUTURE}, ${truck})`;
        const delivery = (options: {
          readonly due: IsoDate;
          readonly stock?: number;
          readonly onTrip?: boolean;
          readonly method?: "carrier" | "pickup";
          readonly supplierShips?: boolean;
        }) =>
          Effect.gen(function* () {
            const j = yield* job({ due: options.due });
            if (options.stock) yield* pallet(j.partId, options.stock, j.woNo);
            if (options.onTrip) {
              yield* sql`INSERT INTO trip_order_lines (trip_no, sales_order_line_id, seq)
                         VALUES (${tripNo}, ${j.lineId}, 1)`;
            }
            if (options.method) {
              yield* sql`UPDATE customers SET delivery_method = ${options.method}
                         WHERE code = ${j.customerCode}`;
            }
            if (options.supplierShips) {
              yield* sql`
                UPDATE spec_versions SET bought_in = true, bought_in_type = 'supplier_despatch'
                WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${j.partId})`;
            }
            return j;
          });
        const day = (n: number) => addDays(FUTURE, n);

        const both = yield* delivery({ due: FUTURE, stock: 999 });
        const short = yield* delivery({ due: day(1), onTrip: true });
        const noTrip = yield* delivery({ due: day(2), stock: 1000 });
        const carrierShort = yield* delivery({ due: day(3), method: "carrier" });
        const lastDay = yield* delivery({ due: day(7), stock: 1000 });
        // Called off: a row for the instalment of the week, its stock measured as the delivery
        // schedule does, against the whole line.
        const calledOff = yield* delivery({ due: day(60), stock: 400, onTrip: true });
        yield* sql`
          INSERT INTO sales_order_call_offs (sales_order_line_id, seq, quantity, due_on)
          VALUES (${calledOff.lineId}, 1, 400, ${day(6)}), (${calledOff.lineId}, 2, 600, ${day(60)})`;
        // Covered and on a trip, or never on one of ours; outside the week; shipped or closed.
        yield* delivery({ due: day(2), stock: 1000, onTrip: true });
        yield* delivery({ due: day(2), stock: 1000, method: "carrier" });
        yield* delivery({ due: day(2), stock: 1000, method: "pickup" });
        yield* delivery({ due: day(2), stock: 1000, supplierShips: true });
        yield* delivery({ due: day(8) });
        yield* delivery({ due: day(-1) });
        const shipped = yield* delivery({ due: day(2) });
        yield* sql`UPDATE sales_order_lines SET despatched_qty = 1000 WHERE id = ${shipped.lineId}`;
        const closed = yield* delivery({ due: day(2) });
        yield* sql`UPDATE sales_order_lines SET status = 'cancelled' WHERE id = ${closed.lineId}`;

        const atRisk = (yield* brief(FUTURE)).deliveriesAtRisk!;
        expect(atRisk.count).toBe(6);
        expect(atRisk.rows.map((r) => [r.orderNo, r.problems])).toEqual([
          [both.orderNo, ["short_of_stock", "no_trip"]],
          [short.orderNo, ["short_of_stock"]],
          [noTrip.orderNo, ["no_trip"]],
          [carrierShort.orderNo, ["short_of_stock"]],
          [calledOff.orderNo, ["short_of_stock"]],
          [lastDay.orderNo, ["no_trip"]],
        ]);
        expect(atRisk.rows[0]).toEqual({
          problems: ["short_of_stock", "no_trip"],
          orderNo: both.orderNo,
          lineNo: 1,
          callOffSeq: null,
          dueOn: FUTURE,
          customerCode: both.customerCode,
          customerName: "Test Customer",
          customerPo: "ZZ-PO-1",
          partNo: expect.stringContaining(both.specNo),
          description: "Test RSC",
          quantity: 1000,
          lineOutstandingQty: 1000,
          allocatedStock: 999,
          freeStock: 0,
          deliveryMethod: "own_truck",
          tripNo: null,
          tripDate: null,
          woNo: both.woNo,
          jobStatus: "open",
        });
        expect(atRisk.rows[1]).toMatchObject({ tripNo, tripDate: FUTURE });
        expect(atRisk.rows[4]).toMatchObject({
          callOffSeq: 1,
          dueOn: day(6),
          quantity: 400,
          lineOutstandingQty: 1000,
          allocatedStock: 400,
        });
      }),
    ),
  );

  it.effect("lists overdue purchase order lines", () =>
    rolledBack(
      Effect.gen(function* () {
        const late = addDays(PAST, -2);
        const j = yield* job({ due: addDays(PAST, 20) });
        const { supplierCode } = j;
        const board = yield* purchase({
          supplierCode,
          due: late,
          partId: j.board.partId,
          woNo: j.woNo,
          received: 100,
          status: "part_received",
          acknowledged: true,
        });
        // Bought for the order line: its job and order are the same.
        const forLine = yield* purchase({
          supplierCode,
          due: addDays(PAST, -9),
          type: "back_to_back",
          category: "bought_in",
          partId: j.partId,
          lineId: j.lineId,
        });
        const sundry = yield* purchase({
          supplierCode,
          due: addDays(PAST, -1),
          type: "sundry",
          category: "sundries",
        });
        yield* purchase({ supplierCode, due: PAST });
        yield* purchase({ supplierCode, due: late, status: "complete", received: 600 });
        yield* purchase({ supplierCode, due: late, status: "cancelled" });
        yield* purchase({ supplierCode, due: late, orderStatus: "cancelled" });

        const overdue = (yield* brief(PAST)).overduePurchaseOrders!;
        expect(overdue.count).toBe(3);
        const { woNo, orderNo } = j;
        expect(overdue.rows.map((r) => [r.poNo, r.kind, r.woNo, r.orderNo, r.daysLate])).toEqual([
          [forLine, "finished", woNo, orderNo, 9],
          [board, "board", woNo, orderNo, 2],
          [sundry, "other", null, null, 1],
        ]);
        expect(overdue.rows[1]).toEqual({
          poNo: board,
          lineNo: 1,
          supplierCode,
          supplierName: "Test Supplier",
          kind: "board",
          category: "raw_material",
          partNo: expect.any(String),
          description: "ZZ line",
          unitCode: "EAC",
          quantity: 600,
          outstandingQty: 500,
          dueOn: late,
          daysLate: 2,
          acknowledged: true,
          woNo,
          orderNo,
        });
        expect(overdue.rows[2]).toMatchObject({ partNo: null, acknowledged: false });
        // The dashboard's queue counts the same lines.
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        expect((yield* queues.workQueues({ asOf: PAST })).latePurchaseOrderLines).toBe(3);
      }),
    ),
  );

  it.effect("lists job sheets to print by the next working day", () =>
    rolledBack(
      Effect.gen(function* () {
        const machine = yield* fixtures.machine();
        const friday = addDays(PAST, 4);
        const tuesday = addDays(PAST, 8);
        const far = addDays(PAST, 40);
        const sheet = (due: IsoDate, on: IsoDate | null, rest: object = {}) =>
          job({ due, printed: false, steps: [{ machine, on }], ...rest });

        const dueTuesday = yield* sheet(tuesday, null);
        const startsFriday = yield* sheet(far, friday);
        const overdue = yield* sheet(addDays(PAST, -1), far);
        yield* sheet(addDays(tuesday, 1), null);
        yield* sheet(far, addDays(tuesday, 1));
        yield* sheet(friday, friday, { printed: true });
        yield* sheet(friday, friday, { status: "complete" });
        yield* sheet(friday, friday, { status: "cancelled" });

        const sheets = (yield* brief(friday)).outstandingJobSheets!;
        expect(sheets.count).toBe(3);
        expect(sheets.rows.map((r) => [r.woNo, r.dueOn, r.plannedOn, r.overdue])).toEqual([
          [overdue.woNo, addDays(PAST, -1), far, true],
          [startsFriday.woNo, far, friday, false],
          [dueTuesday.woNo, tuesday, null, false],
        ]);
        expect(sheets.rows[1]).toMatchObject({
          nextMachineCode: machine,
          orderNo: startsFriday.orderNo,
        });
      }),
    ),
  );

  it.effect("blanks the sections a role may not see", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(BriefRpcs);
      const seen = (roles: Parameters<typeof asRoles>[0]) =>
        client.operationsBrief({ asOf: FUTURE }).pipe(
          asRoles(roles),
          Effect.map(({ asOf: _asOf, nextWorkingDay: _next, ...sections }) =>
            Object.entries(sections)
              .filter(([, value]) => value !== null)
              .map(([name]) => name),
          ),
        );
      const everything = [
        "tasks",
        "overdueJobs",
        "planFlags",
        "boardShortages",
        "deliveriesAtRisk",
        "overduePurchaseOrders",
        "outstandingJobSheets",
      ];
      expect(yield* seen(["readonly"])).toEqual(everything);
      expect(yield* seen(["shopfloor"])).toEqual([
        "overdueJobs",
        "planFlags",
        "boardShortages",
        "deliveriesAtRisk",
        "outstandingJobSheets",
      ]);
      // A driver may ask, and sees no section.
      expect(yield* seen(["driver"])).toEqual([]);
    }),
  );
});
