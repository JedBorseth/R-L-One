import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  type IsoDate,
  ProductionRpcs,
  ReferenceRpcs,
  sheetMisfits,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it as vit } from "vitest";
import { addDays, type CalendarView, isoWeekday } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { suggestJob } from "../src/production/PlanSuggestions.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { fixtures, rolledBack, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** The owner's week: Monday catch-up 8 h, Tuesday to Friday 9.5 h, weekends closed. */
const ownersWeek: CalendarView = {
  day: (_machine, iso) => {
    const dow = isoWeekday(iso);
    if (dow === 1) return { hours: 8, catchUp: true };
    return dow <= 5 ? { hours: 9.5, catchUp: false } : { hours: 0, catchUp: false };
  },
};

describe("suggestJob", () => {
  const op = (
    id: number,
    machineCode: string,
    machineHours: number,
    plannedOn: string | null = null,
  ) => ({
    id,
    seq: id * 10,
    machineCode,
    plannedOn,
    machineHours,
  });

  vit("works back from the due date less the buffer, skipping catch-up Mondays", () => {
    // Due Wednesday 2040-03-07: finish by Tuesday; the first operation ends the working day
    // before, which is Friday (Monday is a catch-up day).
    const out = suggestJob(
      { woNo: 1, dueOn: "2040-03-07", operations: [op(1, "A", 1.5), op(2, "B", 1.5)] },
      ownersWeek,
      day("2040-01-02"),
      1,
    );
    expect(out.map((s) => [s.operationId, s.suggestedOn, s.latestStart, s.late, s.days])).toEqual([
      [1, "2040-03-02", "2040-03-02", false, 1],
      [2, "2040-03-06", "2040-03-06", false, 1],
    ]);
    expect(out.every((s) => !s.finishesAfterDue)).toBe(true);
  });

  vit("spans long operations over several working days", () => {
    // 20 machine hours at 9.5 a day is three days, ending Thursday before a Friday due date
    // with no buffer.
    const [only] = suggestJob(
      { woNo: 2, dueOn: "2040-03-09", operations: [op(1, "A", 20)] },
      ownersWeek,
      day("2040-01-02"),
      0,
    );
    expect(only).toMatchObject({ suggestedOn: "2040-03-07", days: 3, machineHours: 20 });
  });

  vit("keeps planned operations and suggests the rest around them", () => {
    const out = suggestJob(
      {
        woNo: 3,
        dueOn: "2040-03-30",
        operations: [op(1, "A", 2), op(2, "B", 2, "2040-03-15"), op(3, "C", 2)],
      },
      ownersWeek,
      day("2040-01-02"),
      1,
    );
    // Op 1 ends before the planned op 2 (Thursday 15th); op 3 finishes a day before the due.
    expect(out.map((s) => [s.operationId, s.suggestedOn])).toEqual([
      [1, "2040-03-14"],
      [3, "2040-03-29"],
    ]);
  });

  vit("makes a kit's parts before the kit's first step, and the kit after its last part", () => {
    const operations = [op(1, "A", 1.5)];
    const part = { woNo: 5, dueOn: "2040-03-30", operations, neededBefore: "2040-03-15" };
    const [made] = suggestJob(part, ownersWeek, day("2040-01-02"), 1);
    expect(made?.suggestedOn).toBe("2040-03-14");
    // Its parts run past the day the due date alone would give it.
    const kit = { woNo: 6, dueOn: "2040-03-07", operations, partsUntil: "2040-03-08" };
    const [packed] = suggestJob(kit, ownersWeek, day("2040-01-02"), 1);
    expect(packed).toMatchObject({ suggestedOn: "2040-03-09", finishesAfterDue: true });
  });

  vit("flags a job that should already have started and suggests it from today", () => {
    const out = suggestJob(
      { woNo: 4, dueOn: "2040-03-07", operations: [op(1, "A", 1.5), op(2, "B", 12)] },
      ownersWeek,
      day("2040-03-06"),
      1,
    );
    expect(out.map((s) => [s.suggestedOn, s.late])).toEqual([
      ["2040-03-06", true],
      ["2040-03-07", true],
    ]);
    // Op 2 runs Wednesday and Thursday: after the due date.
    expect(out.every((s) => s.finishesAfterDue)).toBe(true);
  });
});

describe("sheetMisfits", () => {
  const limits = {
    minSheetWidth16ths: 18 * 16,
    maxSheetWidth16ths: 34 * 16,
    minSheetLength16ths: 35 * 16,
    maxSheetLength16ths: 94 * 16,
  };
  vit("lists each limit a sheet breaks, and nothing when the size is unknown", () => {
    expect(sheetMisfits(limits, { width16ths: 30 * 16, length16ths: 60 * 16 })).toEqual([]);
    expect(sheetMisfits(limits, { width16ths: 40 * 16, length16ths: 30 * 16 })).toEqual([
      { dimension: "width", limit: "max", limit16ths: 544 },
      { dimension: "length", limit: "min", limit16ths: 560 },
    ]);
    expect(sheetMisfits(limits, null)).toEqual([]);
    expect(
      sheetMisfits(
        {
          minSheetWidth16ths: null,
          maxSheetWidth16ths: null,
          minSheetLength16ths: null,
          maxSheetLength16ths: null,
        },
        { width16ths: 9999, length16ths: 9999 },
      ),
    ).toEqual([]);
  });
});

/** A fresh stock job for 1000 over `machines` (1.5 machine hours each), due `dueOn`. */
const stockJob = (machines: ReadonlyArray<string>, dueOn: string) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode, { machines });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const job = yield* client.createStockWorksOrder({ partId, quantity: 1000, dueOn: day(dueOn) });
    return { client, job, ops: job.operations };
  });

/** Takes a job's steps back to the drawer, as a job made before auto-planning would be. */
const unplan = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${woNo}`;
  });

layer(testLayer(Layer.mergeAll(ProductionHandlers, ReferenceHandlers)))(
  "working week and suggestions",
  (it) => {
    it.effect("resolves days from the working week, machine overrides and dated rows", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(ProductionRpcs);
        const plain = yield* fixtures.machine();
        const long = yield* fixtures.machine();

        const company = yield* client.workingWeek({});
        expect(company.company.map((d) => [d.weekday, d.hours, d.catchUp])).toEqual([
          [1, 8, true],
          [2, 9.5, false],
          [3, 9.5, false],
          [4, 9.5, false],
          [5, 9.5, false],
          [6, 0, false],
          [7, 0, false],
        ]);

        // A few machines run 10-hour Mondays.
        const week = yield* client.setWorkingWeekDay({
          machineCode: long,
          weekday: 1,
          hours: 10,
          catchUp: true,
        });
        expect(week.overrides.map((d) => [d.machineCode, d.weekday, d.hours, d.catchUp])).toEqual([
          [long, 1, 10, true],
        ]);
        const bad = yield* client
          .setWorkingWeekDay({ machineCode: long, weekday: 6, hours: 0, catchUp: true })
          .pipe(Effect.flip);
        expect(bad._tag).toBe("ValidationFailed");
        const missing = yield* client.workingWeek({ machineCode: "ZZNONE" }).pipe(Effect.flip);
        expect(missing._tag).toBe("NotFound");

        // A Saturday overtime shift on one machine, marked catch-up.
        yield* sql`
        INSERT INTO calendar_days (machine_code, day, hours, catch_up)
        VALUES (${long}, '2033-03-12', 5, true)
      `;
        const schedule = yield* client.machineSchedule({
          from: day("2033-03-07"),
          to: day("2033-03-13"),
        });
        const days = (code: string) =>
          schedule.days
            .filter((d) => d.machineCode === code)
            .map((d) => [d.capacityHours, d.catchUp]);
        expect(days(plain)).toEqual([
          [8, true],
          [9.5, false],
          [9.5, false],
          [9.5, false],
          [9.5, false],
          [0, false],
          [0, false],
        ]);
        expect(days(long)).toEqual([
          [10, true],
          [9.5, false],
          [9.5, false],
          [9.5, false],
          [9.5, false],
          [5, true],
          [0, false],
        ]);

        const cleared = yield* client.clearWorkingWeekDay({ machineCode: long, weekday: 1 });
        expect(cleared.overrides).toEqual([]);
      }),
    );

    it.effect("plans by hand onto a catch-up Monday, but pushes later operations past it", () =>
      Effect.gen(function* () {
        const m1 = yield* fixtures.machine();
        const m2 = yield* fixtures.machine();
        const { client, ops } = yield* stockJob([m1, m2], "2033-03-31");
        yield* client.planOperation({ operationId: ops[1]!.id, plannedOn: day("2033-03-04") });
        const planned = yield* client.planOperation({
          operationId: ops[0]!.id,
          plannedOn: day("2033-03-07"),
        });
        // m1 stays on the catch-up Monday it was put on; m2 is pushed to Tuesday.
        expect(planned.map((o) => o.plannedOn)).toEqual(["2033-03-07", "2033-03-08"]);
      }),
    );

    it.effect("suggests plan dates back from the due date and plans them when accepted", () =>
      Effect.gen(function* () {
        const m1 = yield* fixtures.machine();
        const m2 = yield* fixtures.machine();
        // Due Wednesday 2040-03-07 (see the suggestJob tests). A new job is planned on its
        // suggestions straight away; taken back to the drawer, they are offered to accept.
        const { job, ops } = yield* stockJob([m1, m2], "2040-03-07");
        expect(ops.map((o) => o.plannedOn)).toEqual(["2040-03-02", "2040-03-06"]);
        yield* unplan(job.woNo);

        // The planning buffer is company-wide, and other test files read it (order-status ETAs)
        // while this one runs: the rest runs in a transaction that is always rolled back.
        yield* rolledBack(
          Effect.gen(function* () {
            const client = yield* RpcTest.makeClient(ProductionRpcs);
            const settings = yield* client.updatePlanningSettings({ bufferDays: 1 });
            expect(settings.bufferDays).toBe(1);

            expect(job.sheetWidth16ths).toBe(293);
            expect(job.sheetLength16ths).toBe(736);
            const unplanned = (yield* client.unplannedOperations()).filter(
              (o) => o.woNo === job.woNo,
            );
            expect(unplanned.map((o) => [o.sheetWidth16ths, o.sheetLength16ths])).toEqual([
              [293, 736],
              [293, 736],
            ]);

            const suggested = yield* client.planSuggestions({ woNo: job.woNo });
            expect(
              suggested.map((s) => [s.operationId, s.machineCode, s.suggestedOn, s.late]),
            ).toEqual([
              [ops[0]!.id, m1, "2040-03-02", false],
              [ops[1]!.id, m2, "2040-03-06", false],
            ]);
            expect(suggested[0]).toMatchObject({
              machineHours: 1.5,
              days: 1,
              finishesAfterDue: false,
            });
            const all = yield* client.planSuggestions({});
            expect(all.filter((s) => s.woNo === job.woNo)).toHaveLength(2);

            // A bigger buffer moves the suggestion earlier.
            yield* client.updatePlanningSettings({ bufferDays: 2 });
            const buffered = yield* client.planSuggestions({ woNo: job.woNo });
            expect(buffered.map((s) => s.suggestedOn)).toEqual(["2040-03-01", "2040-03-02"]);
            yield* client.updatePlanningSettings({ bufferDays: 1 });

            // Accept the first only, then the rest.
            const first = yield* client.acceptPlanSuggestions({ operationIds: [ops[0]!.id] });
            expect(first.map((s) => s.operationId)).toEqual([ops[0]!.id]);
            const rest = yield* client.planSuggestions({ woNo: job.woNo });
            expect(rest.map((s) => [s.operationId, s.suggestedOn])).toEqual([
              [ops[1]!.id, "2040-03-06"],
            ]);
            yield* client.acceptPlanSuggestions({ operationIds: [ops[1]!.id] });
            const after = yield* client.getWorksOrder({ woNo: job.woNo });
            expect(after.operations.map((o) => o.plannedOn)).toEqual(["2040-03-02", "2040-03-06"]);
            expect(yield* client.planSuggestions({ woNo: job.woNo })).toEqual([]);
            // Accepting again changes nothing.
            expect(yield* client.acceptPlanSuggestions({ operationIds: [ops[0]!.id] })).toEqual([]);
          }),
        );
      }),
    );

    it.effect("proposes due dates over the plant's closures, on a day it is open", () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const client = yield* RpcTest.makeClient(ReferenceRpcs);
          const proposed = (from: string, days?: number) =>
            client
              .proposedDueDate({ from: day(from), ...(days === undefined ? {} : { days }) })
              .pipe(Effect.map((p) => p.dueOn));
          // Friday 2040-03-02. Weekends count as days, but nothing is due on one.
          expect(yield* proposed("2040-03-02", 0)).toBe("2040-03-02");
          expect(yield* proposed("2040-03-02", 1)).toBe("2040-03-05");
          expect(yield* proposed("2040-03-02", 5)).toBe("2040-03-07");

          // Shut Monday to Wednesday, and one machine down on Thursday, which is no closure.
          const machine = yield* fixtures.machine();
          yield* sql`
          INSERT INTO calendar_days (machine_code, day, hours)
          VALUES (NULL, '2040-03-05', 0), (NULL, '2040-03-06', 0), (NULL, '2040-03-07', 0),
                 (${machine}, '2040-03-08', 0)
        `;
          expect(yield* proposed("2040-03-02", 1)).toBe("2040-03-08");
          // Five days on is three more for the closure: Saturday, so Monday.
          expect(yield* proposed("2040-03-02", 5)).toBe("2040-03-12");

          // With no days given, the sales lead time.
          yield* client.setLeadTimes({ salesDays: 4, purchaseDays: 0 });
          expect(yield* proposed("2040-03-02")).toBe("2040-03-09");
        }),
      ),
    );

    it.effect("takes a holiday put on every machine as the plant's", () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const client = yield* RpcTest.makeClient(ReferenceRpcs);
          const proposed = (from: string, days: number) =>
            client.proposedDueDate({ from: day(from), days }).pipe(Effect.map((p) => p.dueOn));
          const boardBy = (due: string) =>
            sql<{ day: string }>`
              SELECT plant_working_days_before(${due}::date, 1)::text AS day
            `.pipe(Effect.map(([row]) => row!.day));
          // Wednesday 2040-04-04, as the import brings a holiday over: machine by machine.
          yield* fixtures.machine();
          expect(yield* proposed("2040-04-04", 0)).toBe("2040-04-04");
          expect(yield* boardBy("2040-04-05")).toBe("2040-04-04");
          yield* sql`
            INSERT INTO calendar_days (machine_code, day, hours, day_class)
            SELECT code, '2040-04-04', 0, 'holiday' FROM machines WHERE active
          `;
          expect(yield* proposed("2040-04-04", 0)).toBe("2040-04-05");
          // Nor is it counted in a lead time.
          expect(yield* proposed("2040-04-03", 1)).toBe("2040-04-05");
          expect(yield* boardBy("2040-04-05")).toBe("2040-04-03");
          // A machine added since has no holiday of its own, and the plant is still shut.
          yield* fixtures.machine();
          expect(yield* proposed("2040-04-04", 0)).toBe("2040-04-05");
          // The plant's own row says otherwise.
          yield* sql`INSERT INTO calendar_days (machine_code, day, hours)
                     VALUES (NULL, '2040-04-04', 8)`;
          expect(yield* proposed("2040-04-04", 0)).toBe("2040-04-04");
        }),
      ),
    );

    it.effect("plans several accepted suggestions in one call", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(ProductionRpcs);
        const before = yield* client.planningSettings();
        yield* client.updatePlanningSettings({ bufferDays: 1 });
        const m1 = yield* fixtures.machine();
        const m2 = yield* fixtures.machine();
        const { job, ops } = yield* stockJob([m1, m2], "2040-03-07");
        yield* unplan(job.woNo);

        const accepted = yield* client.acceptPlanSuggestions({
          operationIds: [ops[0]!.id, ops[1]!.id],
        });
        expect(accepted.map((s) => [s.operationId, s.suggestedOn])).toEqual([
          [ops[0]!.id, "2040-03-02"],
          [ops[1]!.id, "2040-03-06"],
        ]);
        const after = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(after.operations.map((o) => o.plannedOn)).toEqual(["2040-03-02", "2040-03-06"]);

        yield* client.updatePlanningSettings({ bufferDays: before.bufferDays });
      }),
    );

    it.effect("flags a job whose suggested start has passed and suggests it from today", () =>
      Effect.gen(function* () {
        const m1 = yield* fixtures.machine();
        const { client, job } = yield* stockJob([m1], "2020-01-07");
        const today = businessDate();
        // Made behind, it is planned from today.
        const planned = job.operations[0]!.plannedOn!;
        expect(planned >= today && planned <= addDays(today, 7)).toBe(true);
        yield* unplan(job.woNo);
        const [only] = yield* client.planSuggestions({ woNo: job.woNo });
        expect(only!.late).toBe(true);
        expect(only!.finishesAfterDue).toBe(true);
        expect(only!.latestStart < today).toBe(true);
        expect(only!.suggestedOn >= today).toBe(true);
        expect(only!.suggestedOn <= addDays(today, 7)).toBe(true);
      }),
    );
  },
);
