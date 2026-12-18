import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionReportRpcs, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionReportHandlers } from "../src/production/reportHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

/**
 * Reports cover every booking in the database, and tests never clean up, so each test books
 * on fresh machines in a random year far ahead and reports on those machines only.
 */
const randomYear = () => String(2200 + Math.floor(Math.random() * 7000));

/** 10:00 on a business day (Vancouver, PST in March). */
const at = (date: string, hour = 10) =>
  new Date(`${date}T${String(hour).padStart(2, "0")}:00:00-08:00`);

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
  const production = yield* RpcTest.makeClient(ProductionRpcs);
  const reports = yield* RpcTest.makeClient(ProductionReportRpcs);
  const y = randomYear();
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const job = yield* production.createStockWorksOrder({
    partId,
    quantity: 1000,
    dueOn: day(`${y}-03-31`),
  });
  yield* production.markJobSheetPrinted({ woNo: job.woNo });
  const opId = job.operations.find((o) => o.machineCode === m1)!.id;
  const alice = yield* fixtures.referenceCode("operator", zz("OA"));
  const bob = yield* fixtures.referenceCode("operator", zz("OB"));
  // Find the Monday of the second week of March.
  let monday = 8;
  while (new Date(Date.UTC(Number(y), 2, monday)).getUTCDay() !== 1) monday++;
  const mon = `${y}-03-${String(monday).padStart(2, "0")}`;
  const tue = `${y}-03-${String(monday + 1).padStart(2, "0")}`;

  const first = yield* production.bookProduction({
    operationId: opId,
    goodQty: 600,
    setupHours: 0.5,
    runHours: 0.75,
    operatorCode: alice,
    bookedAt: at(mon, 9),
  });
  yield* production.bookProduction({
    operationId: opId,
    goodQty: 200,
    runHours: 0.25,
    operatorCode: alice,
    bookedAt: at(mon, 14),
  });
  // Booked late in the evening: still Tuesday in Vancouver, Wednesday in UTC.
  yield* production.bookProduction({
    operationId: opId,
    goodQty: 200,
    runHours: 0.3,
    downHours: 0.2,
    operatorCode: bob,
    bookedAt: at(tue, 22),
  });
  // Corrected today, long after the week: still counts on Monday under Alice.
  const correction = yield* production.correctBooking({ bookingId: first.id, goodQty: -100 });
  yield* production.correctBooking({ bookingId: correction.id, scrapQty: 5 });
  return { reports, y, m1, m2, job, alice, bob, mon, tue, customerCode };
});

layer(testLayer(Layer.mergeAll(ProductionHandlers, ProductionReportHandlers)))(
  "production report RPCs",
  (it) => {
    it.effect("lists bookings by day, operator and job, corrections on their day", () =>
      Effect.gen(function* () {
        const { reports, y, m1, m2, job, alice, bob, mon, tue, customerCode } = yield* bookedWeek;
        const lines = yield* reports.productionReport({
          from: day(`${y}-03-01`),
          to: day(`${y}-03-31`),
          machineCode: m1,
        });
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
          woNo: job.woNo,
          orderNo: null,
          customerCode,
          customerName: "Test Customer",
          areaSqFt: area(700),
        });

        // Only the days asked for; the second machine booked nothing.
        const monday = yield* reports.productionReport({
          from: day(mon),
          to: day(mon),
          machineCode: m1,
        });
        expect(monday.map((l) => l.day)).toEqual([mon]);
        const none = yield* reports.productionReport({
          from: day(`${y}-03-01`),
          to: day(`${y}-03-31`),
          machineCode: m2,
        });
        expect(none).toEqual([]);

        const backwards = yield* reports
          .productionReport({ from: day(`${y}-03-31`), to: day(`${y}-03-01`) })
          .pipe(Effect.flip);
        expect(backwards._tag).toBe("ValidationFailed");
        const tooLong = yield* reports
          .productionReport({ from: day(`${y}-01-01`), to: day(`${Number(y) + 1}-06-01`) })
          .pipe(Effect.flip);
        expect(tooLong._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("sets standard time against booked time, with machine hours available", () =>
      Effect.gen(function* () {
        const { reports, y, m1, mon, tue } = yield* bookedWeek;
        const from = `${y}-03-01`;
        const to = `${y}-03-31`;
        const report = yield* reports.productionEfficiency({
          from: day(from),
          to: day(to),
          machineCode: m1,
        });
        // Setup counts once, on the operation's first booking; run is good qty at 1000/h.
        expect(report.lines.map((l) => [l.day, l.stdSetupHours, l.stdRunHours])).toEqual([
          [mon, 0.5, 0.7],
          [tue, 0, 0.2],
        ]);
        // No calendar rows that year, so the company week applies: Tuesday to Friday at
        // 9.5 hours, and the 8-hour catch-up Monday only counts on the Monday it ran.
        let normalDays = 0;
        for (let d = 1; d <= 31; d++) {
          const dow = new Date(Date.UTC(Number(y), 2, d)).getUTCDay();
          if (dow >= 2 && dow <= 5) normalDays++;
        }
        expect(report.machines).toEqual([
          {
            machineCode: m1,
            availableHours: normalDays * 9.5 + 8,
            days: [
              { day: mon, hours: 8 },
              { day: tue, hours: 9.5 },
            ],
          },
        ]);

        const otherCentre = yield* reports.productionEfficiency({
          from: day(from),
          to: day(to),
          machineCode: m1,
          costCentreCode: "ZZNONE",
        });
        expect(otherCentre).toEqual({ lines: [], machines: [] });
      }),
    );

    it.effect("values production at standard labour and overhead", () =>
      Effect.gen(function* () {
        const { reports, y, m1, job } = yield* bookedWeek;
        const range = { from: day(`${y}-03-01`), to: day(`${y}-03-31`), machineCode: m1 };
        const [line, ...rest] = yield* reports.productionValuation(range);
        expect(rest).toEqual([]);
        // 0.5 h setup + 0.9 h run; crew hours 0.5 x 1 + 0.9 x 2 at 80 an hour.
        expect(line).toMatchObject({
          machineCode: m1,
          woNo: job.woNo,
          goodQty: 900,
          stdMachineHours: 1.4,
          stdLabourHours: 2.3,
          labourValue: 184,
          fixedOverheadValue: 0,
        });
        expect(line!.areaSqFt).toBeCloseTo(area(700) + area(200), 5);
        const fullCrew = yield* reports.productionValuation({ ...range, fullCrewInSetup: true });
        expect(fullCrew[0]).toMatchObject({ stdLabourHours: 2.8, labourValue: 224 });
      }),
    );
  },
);
