import { expect, layer } from "@effect/vitest";
import {
  EstimatingRpcs,
  type IsoDate,
  jobMisfits,
  ProductionRpcs,
  standardCrew,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it as vit } from "vitest";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { fixtures, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;
const inches = (n: number) => n * 16;

const noLimits = {
  minSheetWidth16ths: null,
  maxSheetWidth16ths: null,
  minSheetLength16ths: null,
  maxSheetLength16ths: null,
  minPanel16ths: null,
  maxPanel16ths: null,
  minChop16ths: null,
  maxChop16ths: null,
  maxOrderQty: null,
  minBoardFt2: null,
};

describe("jobMisfits", () => {
  const fit = {
    sheet: { width16ths: inches(30), length16ths: inches(60) },
    panels: { length16ths: inches(12), width16ths: inches(10) },
    quantity: 1000,
    numberUp: 2,
  };

  vit("is empty without limits", () => {
    expect(jobMisfits(noLimits, fit)).toEqual([]);
  });

  vit("checks the chop, panels, largest order and least board", () => {
    const misfits = jobMisfits(
      {
        ...noLimits,
        maxChop16ths: inches(48),
        minPanel16ths: inches(11),
        maxOrderQty: 500,
        // 500 sheets of 30 x 60 in is 6250 ft2.
        minBoardFt2: 7000,
      },
      fit,
    );
    expect(misfits).toEqual([
      { dimension: "chop", limit: "max", limit16ths: inches(48) },
      { dimension: "panel", limit: "min", limit16ths: inches(11) },
      { dimension: "quantity", limit: "max", limitQty: 500 },
      { dimension: "board", limit: "min", limitFt2: 7000 },
    ]);
    expect(jobMisfits({ ...noLimits, minBoardFt2: 6000 }, fit)).toEqual([]);
  });

  vit("skips the panel check for a job that is not a box", () => {
    expect(
      jobMisfits({ ...noLimits, minPanel16ths: inches(20) }, { ...fit, panels: null }),
    ).toEqual([]);
  });
});

describe("standardCrew", () => {
  const machine = {
    operators: 2,
    extraOperators: 1,
    extraOperatorsWidth16ths: inches(40),
    extraOperatorsLength16ths: null,
  };

  vit("adds the extra crew above the size", () => {
    expect(standardCrew(machine, { width16ths: inches(41), length16ths: inches(10) })).toBe(3);
    expect(standardCrew(machine, { width16ths: inches(40), length16ths: inches(200) })).toBe(2);
    expect(standardCrew(machine, null)).toBe(2);
  });
});

layer(testLayer(Layer.mergeAll(EstimatingHandlers, ProductionHandlers)))(
  "machine limits, the calendar and job routing",
  (it) => {
    it.effect("stores the machine's limits, tooling, crew and day start", () =>
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(EstimatingRpcs);
        const code = yield* fixtures.machine();
        const saved = yield* rpc.updateMachine({
          code,
          minPanel16ths: inches(3),
          maxPanel16ths: inches(40),
          minChop16ths: inches(20),
          maxChop16ths: inches(100),
          deckleTrim16ths: 8,
          chopTrim16ths: 4,
          extraOperators: 1,
          extraOperatorsWidth16ths: inches(50),
          dayStart: "06:00",
          maxTools: 4,
          maxKnives: 12,
          maxReverseTools: 2,
          minBoardFt2: 500,
          maxOrderQty: 50000,
          capabilities: ["slotter", "slit_scorer", "flute_feed_either"],
        });
        expect(saved).toMatchObject({
          minPanel16ths: 48,
          maxPanel16ths: 640,
          minChop16ths: 320,
          maxChop16ths: 1600,
          deckleTrim16ths: 8,
          chopTrim16ths: 4,
          extraOperators: 1,
          extraOperatorsWidth16ths: 800,
          extraOperatorsLength16ths: null,
          dayStart: "06:00",
          maxTools: 4,
          maxKnives: 12,
          maxReverseTools: 2,
          minBoardFt2: 500,
          maxOrderQty: 50000,
          capabilities: ["slotter", "slit_scorer", "flute_feed_either"],
        });
        const bad = yield* rpc
          .updateMachine({ code, minPanel16ths: inches(50), maxPanel16ths: inches(40) })
          .pipe(Effect.flip);
        expect(bad._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("gives a step the extra crew and carries new standards to routes and jobs", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(EstimatingRpcs);
        const client = yield* RpcTest.makeClient(ProductionRpcs);
        const m1 = yield* fixtures.machine();
        const big = yield* fixtures.machine();
        // The fixture spec's sheet is 293/16 x 736/16 in (18.3 x 46 in).
        yield* rpc.updateMachine({
          code: big,
          extraOperators: 2,
          extraOperatorsLength16ths: inches(40),
        });
        const customerCode = yield* fixtures.customer();
        const spec = yield* fixtures.spec(customerCode, { machines: [m1, big] });
        const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
        const job = yield* client.createStockWorksOrder({
          partId,
          quantity: 1000,
          dueOn: day("2040-06-29"),
        });
        expect(job).toMatchObject({
          panelLength16ths: 192,
          panelWidth16ths: 160,
          numberUp: 1,
        });
        // An added step on the big machine takes its crew of 2 and 2 more for the long sheet.
        const added = yield* client.addJobOperation({ woNo: job.woNo, seq: 90, machineCode: big });
        expect(added.operators).toBe(4);

        // A pending spec version that was never ordered takes new standards; the approved one
        // (fixtures.spec) keeps its route.
        const pending = yield* fixtures.spec(customerCode, { machines: [big], status: "pending" });
        yield* rpc.updateMachine({ code: big, setupMinutes: 45, runSpeed: 1500, operators: 3 });
        const result = yield* rpc.applyMachineStandards({ code: big });
        expect(result.specRouteOps).toBe(1);
        // The job's two steps on the big machine: the spec route's and the one added.
        expect(result.jobOperations).toBe(2);
        const routes = yield* sql<{
          versionId: number;
          setup: number;
          speed: number;
          crew: number;
        }>`
          SELECT spec_version_id AS "versionId", setup_minutes AS setup,
                 run_speed::float8 AS speed, operators AS crew
          FROM spec_route_ops WHERE machine_code = ${big} ORDER BY spec_version_id
        `;
        expect(routes).toEqual([
          { versionId: spec.specVersionId, setup: 30, speed: 1000, crew: 2 },
          { versionId: pending.specVersionId, setup: 45, speed: 1500, crew: 3 },
        ]);
        const after = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(
          after.operations
            .filter((o) => o.machineCode === big)
            .map((o) => [o.setupMinutes, o.runSpeed, o.operators]),
        ).toEqual([
          [45, 1500, 5],
          [45, 1500, 5],
        ]);
        // Nothing left to change: a second run changes no route.
        expect((yield* rpc.applyMachineStandards({ code: big })).specRouteOps).toBe(0);
      }),
    );

    it.effect("re-snaps a step moved to another machine onto a day that machine works", () =>
      Effect.gen(function* () {
        const est = yield* RpcTest.makeClient(EstimatingRpcs);
        const client = yield* RpcTest.makeClient(ProductionRpcs);
        const m1 = yield* fixtures.machine();
        const m2 = yield* fixtures.machine();
        const thursdays = yield* fixtures.machine();
        // The third machine does not run Wednesdays.
        yield* client.setWorkingWeekDay({ machineCode: thursdays, weekday: 3, hours: 0 });
        const customerCode = yield* fixtures.customer();
        const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
        const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
        const job = yield* client.createStockWorksOrder({
          partId,
          quantity: 1000,
          dueOn: day("2040-06-29"),
        });
        const [first, second] = job.operations;
        // Wednesday 2040-03-07 and Thursday 2040-03-08.
        yield* client.planOperation({ operationId: first!.id, plannedOn: day("2040-03-07") });
        yield* client.planOperation({ operationId: second!.id, plannedOn: day("2040-03-08") });
        const moved = yield* client.updateJobOperation({
          operationId: first!.id,
          machineCode: thursdays,
        });
        expect(moved.plannedOn).toBe("2040-03-08");
        const after = yield* client.getWorksOrder({ woNo: job.woNo });
        // The next step may run the same day, so it stays.
        expect(after.operations.map((o) => o.plannedOn)).toEqual(["2040-03-08", "2040-03-08"]);
        // A day off on the plant calendar is honoured too.
        yield* est.setCalendarDay({ machineCode: m1, day: day("2040-03-08"), hours: 0 });
        const back = yield* client.updateJobOperation({ operationId: first!.id, machineCode: m1 });
        expect(back.plannedOn).toBe("2040-03-09");
        // The next step is pushed past it: Friday's next working day is Tuesday.
        const pushed = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(pushed.operations.map((o) => o.plannedOn)).toEqual(["2040-03-09", "2040-03-13"]);
      }),
    );

    it.effect("re-plans the job's dates from a start day", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(ProductionRpcs);
        const m1 = yield* fixtures.machine();
        const m2 = yield* fixtures.machine();
        const m3 = yield* fixtures.machine();
        const customerCode = yield* fixtures.customer();
        const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2, m3] });
        const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
        const job = yield* client.createStockWorksOrder({
          partId,
          quantity: 1000,
          dueOn: day("2040-06-29"),
        });
        // Saturday 2040-03-03: the first step goes to Tuesday (Monday is a catch-up day), the
        // rest on following working days.
        const planned = yield* client.replanWorksOrder({
          woNo: job.woNo,
          startOn: day("2040-03-03"),
        });
        expect(planned.map((o) => o.plannedOn)).toEqual(["2040-03-06", "2040-03-07", "2040-03-08"]);

        // A locked step keeps its date, and the steps after follow it.
        yield* client.planOperation({
          operationId: planned[1]!.id,
          plannedOn: day("2040-03-20"),
          lock: true,
        });
        const again = yield* client.replanWorksOrder({
          woNo: job.woNo,
          startOn: day("2040-03-13"),
        });
        expect(again.map((o) => o.plannedOn)).toEqual(["2040-03-13", "2040-03-20", "2040-03-21"]);

        yield* client.cancelWorksOrder({ woNo: job.woNo });
        const refused = yield* client
          .replanWorksOrder({ woNo: job.woNo, startOn: day("2040-03-13") })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }),
    );

    it.effect("sets and clears a range of days, with holidays and short days", () =>
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(EstimatingRpcs);
        const machineCode = yield* fixtures.machine();

        const holiday = yield* rpc.setCalendarDay({
          machineCode,
          day: day("2041-12-25"),
          hours: 0,
          dayClass: "holiday",
          note: "Christmas Day",
        });
        expect(holiday).toMatchObject({ dayClass: "holiday", catchUp: false, hours: 0 });
        const short = yield* rpc.setCalendarDay({
          machineCode,
          day: day("2041-12-24"),
          hours: 4,
          dayClass: "short",
        });
        expect(short.dayClass).toBe("short");
        const closed = yield* rpc.setCalendarDay({ machineCode, day: day("2041-12-27"), hours: 0 });
        expect(closed.dayClass).toBe("closed");
        const wrong = yield* rpc
          .setCalendarDay({ machineCode, day: day("2041-12-26"), hours: 5, dayClass: "holiday" })
          .pipe(Effect.flip);
        expect(wrong._tag).toBe("ValidationFailed");

        // Short Fridays for the first quarter of 2042.
        const set = yield* rpc.setCalendarDays({
          machineCode,
          from: day("2042-01-01"),
          to: day("2042-03-31"),
          weekdays: [5],
          hours: 6,
          dayClass: "short",
          note: "Short Friday",
        });
        expect(set.days).toBe(13);
        const days = yield* rpc.listCalendarDays({
          machineCode,
          from: day("2042-01-01"),
          to: day("2042-03-31"),
        });
        expect(days).toHaveLength(13);
        expect(days.every((d) => d.dayClass === "short" && d.hours === 6)).toBe(true);
        expect(days[0]!.day).toBe("2042-01-03");

        const tooLong = yield* rpc
          .setCalendarDays({
            machineCode,
            from: day("2042-01-01"),
            to: day("2043-01-02"),
            hours: 0,
          })
          .pipe(Effect.flip);
        expect(tooLong._tag).toBe("ValidationFailed");

        const cleared = yield* rpc.clearCalendarDays({
          machineCode,
          from: day("2042-02-01"),
          to: day("2042-03-31"),
        });
        expect(cleared.days).toBe(8);
        const left = yield* rpc.listCalendarDays({
          machineCode,
          from: day("2042-01-01"),
          to: day("2042-03-31"),
        });
        expect(left).toHaveLength(5);
      }),
    );

    it.effect("copies one machine's calendar to every other active machine", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(EstimatingRpcs);
        const client = yield* RpcTest.makeClient(ProductionRpcs);
        const source = yield* fixtures.machine();
        const other = yield* fixtures.machine();
        const idle = yield* fixtures.machine();
        yield* sql`UPDATE machines SET active = false WHERE code = ${idle}`;
        yield* rpc.setCalendarDay({
          machineCode: source,
          day: day("2044-07-04"),
          hours: 0,
          dayClass: "holiday",
        });
        yield* client.setWorkingWeekDay({
          machineCode: source,
          weekday: 1,
          hours: 10,
          catchUp: true,
        });
        // The other machine's own day in the range is replaced.
        yield* rpc.setCalendarDay({ machineCode: other, day: day("2044-07-05"), hours: 3 });

        const copied = yield* rpc.copyMachineCalendar({
          machineCode: source,
          from: day("2044-01-01"),
        });
        expect(copied.machines).toBeGreaterThanOrEqual(1);
        expect(copied).toMatchObject({ days: 1, weekdays: 1 });
        const days = yield* rpc.listCalendarDays({
          machineCode: other,
          from: day("2044-01-01"),
          to: day("2044-12-31"),
        });
        expect(days.map((d) => [d.day, d.dayClass])).toEqual([["2044-07-04", "holiday"]]);
        const week = yield* client.workingWeek({ machineCode: other });
        expect(week.overrides.map((d) => [d.weekday, d.hours, d.catchUp])).toEqual([[1, 10, true]]);
        const idleDays = yield* rpc.listCalendarDays({
          machineCode: idle,
          from: day("2044-01-01"),
          to: day("2044-12-31"),
        });
        expect(idleDays).toEqual([]);
      }),
    );
  },
);
