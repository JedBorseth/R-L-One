import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { marchOf, newOperator, newStockJob, newStyle } from "./records.ts";
import { refusedAs, rpc, suite, update } from "./support.ts";

/**
 * Reports cover every booking in the database, and tests never clean up, so each test books
 * on fresh machines in a year of its own and reports on those machines only. A past year: a
 * booking can't be dated in the future.
 */
let year = 1950;

/** The test spec's blank: 293 x 736 sixteenths, in square feet. */
const blankSqFt = (293 * 736) / (16 * 16 * 144);
const area = (qty: number) => Math.round(qty * blankSqFt * 10) / 10;

/**
 * A stock job routed over two fresh machines (crew 2, 1000 an hour, 30 min setup, labour
 * 80 an hour), booked on the first machine on two days of a week in March: on Monday by
 * one operator in two bookings (one corrected twice, the second correction on the first),
 * on Tuesday by another.
 */
const bookedWeek = Effect.gen(function* () {
  const week = marchOf(year++);
  const { range, mon, tue, at } = week;
  const job = yield* newStockJob({ dueOn: range.to });
  const operationId = job.op(job.m1);
  const alice = job.operatorCode;
  const bob = yield* newOperator;

  const first = yield* rpc.bookProduction({
    operationId,
    goodQty: 600,
    setupHours: 0.5,
    runHours: 0.75,
    operatorCode: alice,
    bookedAt: at(mon, 9),
  });
  yield* rpc.bookProduction({
    operationId,
    goodQty: 200,
    runHours: 0.25,
    operatorCode: alice,
    bookedAt: at(mon, 14),
  });
  // Booked late in the evening: still Tuesday in Vancouver, Wednesday in UTC.
  yield* rpc.bookProduction({
    operationId,
    goodQty: 200,
    runHours: 0.3,
    downHours: 0.2,
    operatorCode: bob,
    bookedAt: at(tue, 22),
  });
  // Corrected today, long after the week: still counts on Monday under Alice.
  const correction = yield* rpc.correctBooking({ bookingId: first.id, goodQty: -100 });
  yield* rpc.correctBooking({ bookingId: correction.id, scrapQty: 5 });
  return { ...job, ...week, range: { ...range, machineCode: job.m1 }, alice, bob };
});

suite("production report RPCs", (it) => {
  it("lists bookings by day, operator and job, corrections on their day", function* () {
    const { range, m1, m2, woNo, alice, bob, mon, tue, customerCode } = yield* bookedWeek;
    const lines = yield* rpc.productionReport(range);
    expect(
      lines.map((l) => [
        l.day,
        l.operatorCode,
        l.goodQty,
        l.scrapQty,
        l.setupHours,
        l.runHours,
        l.downHours,
      ]),
    ).toEqual([
      [mon, alice, 700, 5, 0.5, 1, 0],
      [tue, bob, 200, 0, 0, 0.3, 0.2],
    ]);
    expect(lines[0]).toMatchObject({
      machineCode: m1,
      machineDescription: "Test machine",
      operatorName: "Test operator",
      woNo,
      orderNo: null,
      customerCode,
      customerName: "Test Customer",
      areaSqFt: area(700),
    });

    // Only the days asked for; the second machine booked nothing.
    const monday = yield* rpc.productionReport({ from: mon, to: mon, machineCode: m1 });
    expect(monday.map((l) => l.day)).toEqual([mon]);
    expect(yield* rpc.productionReport({ ...range, machineCode: m2 })).toEqual([]);

    yield* rpc
      .productionReport({ from: range.from, to: addDays(range.from, 516) })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("sets standard time against booked time, with machine hours available", function* () {
    const { range, m1, mon, tue, workingDays } = yield* bookedWeek;
    const report = yield* rpc.productionEfficiency(range);
    // Setup counts once, on the operation's first booking; run is good qty at 1000/h.
    expect(report.lines.map((l) => [l.day, l.stdSetupHours, l.stdRunHours])).toEqual([
      [mon, 0.5, 0.7],
      [tue, 0, 0.2],
    ]);
    // No calendar rows that year, so the company week applies: Tuesday to Friday at
    // 9.5 hours, and the 8-hour catch-up Monday only counts on the Monday it ran.
    expect(report.machines).toEqual([
      {
        machineCode: m1,
        availableHours: workingDays * 9.5 + 8,
        days: [
          { day: mon, hours: 8 },
          { day: tue, hours: 9.5 },
        ],
      },
    ]);

    const otherCentre = yield* rpc.productionEfficiency({ ...range, costCentreCode: "ZZNONE" });
    expect(otherCentre).toEqual({ lines: [], machines: [] });
  });

  it("values production at standard labour and overhead", function* () {
    const { range, m1, woNo } = yield* bookedWeek;
    const [line, ...rest] = yield* rpc.productionValuation(range);
    expect(rest).toEqual([]);
    // 0.5 h setup + 0.9 h run; crew hours 0.5 x 1 + 0.9 x 2 at 80 an hour.
    expect(line).toMatchObject({
      machineCode: m1,
      woNo,
      goodQty: 900,
      stdMachineHours: 1.4,
      stdLabourHours: 2.3,
      labourValue: 184,
      fixedOverheadValue: 0,
    });
    expect(line!.areaSqFt).toBeCloseTo(area(700) + area(200), 5);
    const fullCrew = yield* rpc.productionValuation({ ...range, fullCrewInSetup: true });
    expect(fullCrew[0]).toMatchObject({ stdLabourHours: 2.8, labourValue: 224 });
  });

  it("counts every blank in a box in the board area made and scrapped", function* () {
    const { range, specVersionId } = yield* bookedWeek;
    // Each box is two of its blank and one 24" x 12" second component.
    const styleId = yield* newStyle("ZZ two-piece and lid", [
      { description: "Half", quantity: 2 },
      { description: "Lid", quantity: 1 },
    ]);
    const lid = { blank2Width16ths: 384, blank2Length16ths: 192 };
    yield* update("spec_versions", { id: specVersionId }, { styleId, ...lid });
    const boxes = (qty: number) => Math.round(qty * (2 * blankSqFt + 2) * 10) / 10;
    const made = yield* rpc.productionReport(range);
    expect(made.map((l) => l.areaSqFt)).toEqual([boxes(700), boxes(200)]);
    const [valued] = yield* rpc.productionValuation(range);
    expect(valued!.areaSqFt).toBeCloseTo(boxes(700) + boxes(200), 5);
    const waste = yield* rpc.productionWaste(range);
    expect(waste.lines.map((l) => l.scrapAreaSqFt)).toEqual([boxes(5)]);
  });

  it("counts setup on the first booking that stands, not one taken back", function* () {
    const { range, m2, op, alice, bob, mon, at } = yield* bookedWeek;
    const book = (operatorCode: string) =>
      rpc.bookProduction({
        operationId: op(m2),
        goodQty: 500,
        setupHours: 0.5,
        runHours: 0.5,
        operatorCode,
        bookedAt: at(mon),
      });
    const mistake = yield* book(alice);
    yield* rpc.correctBooking({
      bookingId: mistake.id,
      goodQty: -500,
      setupHours: -0.5,
      runHours: -0.5,
    });
    yield* book(bob);
    const report = yield* rpc.productionEfficiency({ ...range, machineCode: m2 });
    expect(report.lines.map((l) => [l.operatorCode, l.stdSetupHours, l.stdRunHours])).toEqual([
      [bob, 0.5, 0.5],
    ]);
  });
});
