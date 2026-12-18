import { describe, expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionReportRpcs, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { it as plain } from "vitest";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { machineOee, type OeeLine, plantOee } from "../src/production/ProductionReportRepo.ts";
import { ProductionReportHandlers } from "../src/production/reportHandlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;

const line = (patch: Partial<OeeLine>): OeeLine => ({
  day: day("2300-03-07"),
  machineCode: "ZZM",
  machineDescription: "ZZ machine",
  goodQty: 0,
  scrapQty: 0,
  setupHours: 0,
  runHours: 0,
  downHours: 0,
  runSpeed: 1000,
  ...patch,
});

describe("machineOee", () => {
  plain("multiplies availability, performance and quality over the days worked", () => {
    // A 9.5-hour Tuesday and an 8-hour catch-up Monday worked; Wednesday not worked.
    const calendar = [
      { day: "2300-03-06", hours: 8, catchUp: true },
      { day: "2300-03-07", hours: 9.5, catchUp: false },
      { day: "2300-03-08", hours: 9.5, catchUp: false },
    ];
    const oee = machineOee(
      [
        line({ day: day("2300-03-06"), runHours: 1, goodQty: 900, scrapQty: 100 }),
        line({ setupHours: 0.5, runHours: 2.5, downHours: 2, goodQty: 2200, scrapQty: 200 }),
      ],
      calendar,
    );
    expect(oee).toEqual({
      availableHours: 27,
      daysWorked: 2,
      plannedHours: 17.5,
      setupHours: 0.5,
      runHours: 3.5,
      downHours: 2,
      goodQty: 3100,
      scrapQty: 300,
      standardRunHours: 3.4,
      availability: r4(15.5 / 17.5),
      performance: r4(3.4 / 3.5),
      quality: r4(3100 / 3400),
      oee: r4((15.5 / 17.5) * (3.4 / 3.5) * (3100 / 3400)),
    });
  });

  plain("counts a closed day's booked hours, and caps performance at 100% in OEE", () => {
    // Saturday is closed: its planned time is the 4 hours booked.
    const oee = machineOee(
      [line({ day: day("2300-03-11"), runHours: 3, downHours: 1, goodQty: 4000 })],
      [{ day: "2300-03-11", hours: 0, catchUp: false }],
    );
    expect(oee.plannedHours).toBe(4);
    expect(oee.availability).toBe(0.75);
    expect(oee.performance).toBe(r4(4 / 3));
    expect(oee.quality).toBe(1);
    expect(oee.oee).toBe(0.75);
  });

  plain("has no figures without hours, counts or a run speed", () => {
    // Quantities booked with no hours: nothing planned, so no availability.
    const noHours = machineOee(
      [line({ goodQty: 500 })],
      [{ day: "2300-03-07", hours: 9.5, catchUp: false }],
    );
    expect(noHours).toMatchObject({
      daysWorked: 0,
      plannedHours: 0,
      availability: null,
      performance: null,
      quality: 1,
      oee: null,
    });
    // Hours, but no run speed and nothing made.
    const noSpeed = machineOee([line({ runHours: 2, runSpeed: 0 })], []);
    expect(noSpeed).toMatchObject({
      plannedHours: 2,
      availability: 1,
      performance: null,
      quality: null,
      oee: null,
    });
    // No bookings at all.
    expect(machineOee([], [])).toMatchObject({
      daysWorked: 0,
      plannedHours: 0,
      availability: null,
      performance: null,
      quality: null,
      oee: null,
    });
  });

  plain("weights the plant's OEE by planned hours", () => {
    const base = machineOee([], []);
    expect(
      plantOee([
        { ...base, machineCode: "A", machineDescription: "", plannedHours: 30, oee: 0.6 },
        { ...base, machineCode: "B", machineDescription: "", plannedHours: 10, oee: 0.2 },
        { ...base, machineCode: "C", machineDescription: "", plannedHours: 50, oee: null },
      ]),
    ).toBe(0.5);
    expect(plantOee([])).toBeNull();
  });
});

/** Reports cover every booking, so each test books on fresh machines in a far-off year. */
const randomYear = () => String(2200 + Math.floor(Math.random() * 7000));

/** 10:00 on a business day (Vancouver, PST in March). */
const at = (date: string, hour = 10) =>
  new Date(`${date}T${String(hour).padStart(2, "0")}:00:00-08:00`);

/**
 * A stock job routed over two fresh machines (crew 2, 1000 an hour, labour 80 an hour, no
 * fixed rate), booked on the first on the catch-up Monday and the Tuesday of a week in
 * March, with downtime and waste reasons; one booking is corrected later.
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
    quantity: 10_000,
    dueOn: day(`${y}-03-31`),
  });
  yield* production.markJobSheetPrinted({ woNo: job.woNo });
  const opId = job.operations.find((o) => o.machineCode === m1)!.id;
  const alice = yield* fixtures.referenceCode("operator", zz("OA"));
  let monday = 8;
  while (new Date(Date.UTC(Number(y), 2, monday)).getUTCDay() !== 1) monday++;
  const mon = `${y}-03-${String(monday).padStart(2, "0")}`;
  const tue = `${y}-03-${String(monday + 1).padStart(2, "0")}`;

  yield* production.bookProduction({
    operationId: opId,
    goodQty: 900,
    scrapQty: 100,
    wasteReasonCode: "SETUP",
    runHours: 1,
    operatorCode: alice,
    bookedAt: at(mon, 9),
  });
  const broke = yield* production.bookProduction({
    operationId: opId,
    goodQty: 1800,
    scrapQty: 200,
    wasteReasonCode: "RL",
    setupHours: 0.5,
    runHours: 2,
    downHours: 1,
    downtimeReasonCode: "MACHINE",
    operatorCode: alice,
    bookedAt: at(tue, 9),
  });
  yield* production.bookProduction({
    operationId: opId,
    goodQty: 400,
    runHours: 0.5,
    downHours: 0.5,
    downtimeReasonCode: "FORKLIFT",
    operatorCode: alice,
    bookedAt: at(tue, 14),
  });
  // Corrected today: still Tuesday's, still for the machine-issues reason.
  yield* production.correctBooking({ bookingId: broke.id, downHours: 0.5 });
  return { reports, y, m1, m2, job, alice, mon, tue };
});

layer(testLayer(Layer.mergeAll(ProductionHandlers, ProductionReportHandlers)))(
  "downtime, waste and OEE reports",
  (it) => {
    it.effect("lists down hours by reason with their cost, hidden without costs.view", () =>
      Effect.gen(function* () {
        const { reports, y, m1, m2, job, alice, tue } = yield* bookedWeek;
        const range = { from: day(`${y}-03-01`), to: day(`${y}-03-31`), machineCode: m1 };
        const lines = yield* reports.productionDowntime(range);
        // Down hours x (crew 2 x 80 + no fixed rate).
        expect(
          lines.map((l) => [
            l.day,
            l.reasonCode,
            l.reasonDescription,
            l.downHours,
            l.stops,
            l.downCost,
          ]),
        ).toEqual([
          [tue, "FORKLIFT", "Waiting for forklift", 0.5, 1, 80],
          [tue, "MACHINE", "Machine issues", 1.5, 1, 240],
        ]);
        expect(lines[0]).toMatchObject({ machineCode: m1, woNo: job.woNo, operatorCode: alice });

        const hidden = yield* reports.productionDowntime(range).pipe(asRoles(["production"]));
        expect(hidden.map((l) => l.downCost)).toEqual([null, null]);
        expect(hidden.map((l) => l.downHours)).toEqual([0.5, 1.5]);

        expect(yield* reports.productionDowntime({ ...range, machineCode: m2 })).toEqual([]);
      }),
    );

    it.effect("lists scrap by waste reason, with each machine's good and scrap", () =>
      Effect.gen(function* () {
        const { reports, y, m1, m2, mon, tue } = yield* bookedWeek;
        const range = { from: day(`${y}-03-01`), to: day(`${y}-03-31`), machineCode: m1 };
        const report = yield* reports.productionWaste(range);
        expect(report.lines.map((l) => [l.day, l.reasonCode, l.scrapQty])).toEqual([
          [mon, "SETUP", 100],
          [tue, "RL", 200],
        ]);
        expect(report.lines[1]!.reasonDescription).toBe("Damaged by R&L");
        expect(report.machines).toEqual([
          { machineCode: m1, machineDescription: "Test machine", goodQty: 3100, scrapQty: 300 },
        ]);
        expect(yield* reports.productionWaste({ ...range, machineCode: m2 })).toEqual({
          lines: [],
          machines: [],
        });
      }),
    );

    it.effect("works out each machine's OEE over the working calendar", () =>
      Effect.gen(function* () {
        const { reports, y, m1, m2 } = yield* bookedWeek;
        const range = { from: day(`${y}-03-01`), to: day(`${y}-03-31`) };
        const report = yield* reports.productionOee({ ...range, machineCode: m1 });
        let normalDays = 0;
        for (let d = 1; d <= 31; d++) {
          const dow = new Date(Date.UTC(Number(y), 2, d)).getUTCDay();
          if (dow >= 2 && dow <= 5) normalDays++;
        }
        // The catch-up Monday (8 h) and Tuesday (9.5 h) were worked; 2 h down.
        const availability = 15.5 / 17.5;
        const performance = 3.4 / 3.5;
        const quality = 3100 / 3400;
        expect(report.machines).toEqual([
          {
            machineCode: m1,
            machineDescription: "Test machine",
            availableHours: normalDays * 9.5 + 8,
            daysWorked: 2,
            plannedHours: 17.5,
            setupHours: 0.5,
            runHours: 3.5,
            downHours: 2,
            goodQty: 3100,
            scrapQty: 300,
            standardRunHours: 3.4,
            availability: r4(availability),
            performance: r4(performance),
            quality: r4(quality),
            oee: r4(availability * performance * quality),
          },
        ]);
        expect(report.plantOee).toBe(r4(availability * performance * quality));

        expect(yield* reports.productionOee({ ...range, machineCode: m2 })).toEqual({
          machines: [],
          plantOee: null,
        });
      }),
    );
  },
);
