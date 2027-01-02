import { expect } from "@effect/vitest";
import { planJobRolls } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { intoStock, jobWithoutSteps, newItem, newOperator } from "./records.ts";
import { fixtures, insert, rpc, suite, zz } from "./support.ts";

/**
 * A job's need of a roll grade against the rolls planned for it: every foot is needed once, held
 * once and used once.
 */

/**
 * A roll grade at 125 lb/MSF stocked in one width (full rolls of 1,000 lb, no minimum), with an
 * open job for `quantity` boxes one up on `sheet` (inches), `across` press sheets on each order
 * sheet, and rolls of `lbs` in stock at $0.40 a pound. One 48" x 40" sheet across a 48" roll,
 * unless given.
 */
const setup = ({
  widthIn = 48,
  sheet = [48, 40],
  across = 1,
  quantity,
  lbs,
}: {
  readonly widthIn?: number;
  readonly sheet?: readonly [number, number];
  readonly across?: number;
  readonly quantity: number;
  readonly lbs: ReadonlyArray<number>;
}) =>
  Effect.gen(function* () {
    const grade = zz("G");
    const supplierCode = yield* fixtures.supplier();
    yield* rpc.upsertRollGrade({
      code: grade,
      lbPerMsf: 125,
      supplierCode,
      widths: [{ widthIn, minRolls: 0, rollLbs: 1000 }],
    });
    const materialId = yield* insert("materials", { grade });
    const { partId, m1 } = yield* newItem({
      machines: 1,
      version: {
        supplierMaterialId: yield* fixtures.supplies(supplierCode, materialId),
        sheetDeckle16ths: sheet[0] * 16,
        sheetChop16ths: sheet[1] * 16,
        orderAcross: across,
      },
    });
    const woNo = yield* jobWithoutSteps(partId, { quantity });
    yield* insert("job_operations", { woNo, seq: 20, machineCode: m1, plannedQty: quantity });
    const roll = yield* rpc.createPart({
      kind: "roll",
      grade,
      rollWidthIn: widthIn,
      lbPerMsf: 125,
    });
    const palletIds = yield* Effect.forEach(lbs, (weight) => intoStock(roll.id, weight));
    const [first, second] = palletIds as [number, number];
    const demand = rpc
      .rollJobDemand()
      .pipe(Effect.map((lines) => lines.find((d) => d.woNo === woNo)!));
    return { woNo, first, second, demand, grade, supplierCode };
  });

suite("a job's rolls against its need", (it) => {
  it.prop(
    "takes the same feet in all, however much of the run a first roll has done",
    [
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2000 })),
      Schema.Int.check(Schema.isBetween({ minimum: 7, maximum: 48 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 })),
    ],
    ([sheets, sheetLengthIn, permille, wasteLinFt]) => {
      const job = { sheetWidthIn: 24, sheetLengthIn, sheets, directional: true, wasteLinFt };
      const roll = { widthIn: 50, availableLinFt: 1e6, linFt: null };
      const whole = planJobRolls({ ...job, rolls: [roll] }).rolls[0]!;
      const cutsRun = Math.floor((whole.cuts * permille) / 1000);
      // Feet are kept to a tenth.
      const usedLinFt = Math.round((wasteLinFt + (cutsRun * sheetLengthIn) / 12) * 10) / 10;
      const rest = planJobRolls({
        ...job,
        used: [{ widthIn: 50, linFt: usedLinFt }],
        rolls: [roll],
      });
      expect(rest.shortSheets).toBe(0);
      expect(Math.abs(usedLinFt + rest.rolls[0]!.linFt - whole.linFt)).toBeLessThan(0.1);
    },
  );

  it("once one of two rolls is used, the other is planned for the rest only", function* () {
    // 390 sheets 48" x 40", one across: 1,300 ft of 48", 650 lb. Rolls of 800 and 2,000 ft.
    const { woNo, first, second, demand } = yield* setup({ quantity: 390, lbs: [400, 1000] });
    yield* rpc.planJobRoll({ woNo, palletId: first });
    const both = yield* rpc.planJobRoll({ woNo, palletId: second });
    expect(both.plans.map((p) => [p.palletId, p.linFt])).toEqual([
      [first, 800],
      [second, 500],
    ]);

    // Use on job on Roll stock: all of the first roll.
    yield* rpc.issueMaterial({ woNo, palletId: first, quantity: 400 });
    const after = yield* rpc.jobRolls({ woNo });
    expect(after.used.map((p) => p.usedLinFt)).toEqual([800]);
    const { lbs, issuedLbs, heldLbs } = yield* demand;

    const job = yield* rpc.getWorksOrder({ woNo });
    yield* rpc.bookProduction({
      operationId: job.operations[0]!.id,
      goodQty: 390,
      operatorCode: yield* newOperator,
    });
    const booked = yield* rpc.getWorksOrder({ woNo });
    expect({
      stillPlanned: after.plans.map((p) => p.linFt),
      need: { lbs, issuedLbs, heldLbs },
      issued: booked.materialIssues.map((i) => i.quantity),
    }).toEqual({
      stillPlanned: [500],
      need: { lbs: 650, issuedLbs: 400, heldLbs: 250 },
      issued: [400, 250],
    });
  });

  it("the Material stock list requires a job's pounds, planned on a roll or not", function* () {
    // 1,300 ft of 48" at 125 lb/MSF: 650 lb.
    const { woNo, first, grade } = yield* setup({ quantity: 390, lbs: [1000] });
    const figures = rpc
      .materialStockList({ search: grade, kind: "roll" })
      .pipe(Effect.map(([line]) => [line!.required, line!.available]));
    expect(yield* figures).toEqual([650, 350]);
    yield* rpc.planJobRoll({ woNo, palletId: first });
    expect(yield* figures).toEqual([650, 350]);
    yield* rpc.issueMaterial({ woNo, palletId: first, quantity: 200 });
    expect(yield* figures).toEqual([450, 350]);
  });

  it("counts feet used off a roll nobody planned, and gives back feet returned", function* () {
    // 390 sheets 48" x 40": 1,300 ft of 48", 650 lb. 800 ft come off a roll not on the plan.
    const { woNo, first, second } = yield* setup({ quantity: 390, lbs: [400, 1000] });
    yield* rpc.planJobRoll({ woNo, palletId: second });
    const [issue] = yield* rpc.issueMaterial({ woNo, palletId: first, quantity: 400 });
    const feet = rpc
      .jobRolls({ woNo })
      .pipe(Effect.map((j) => [j.plans[0]!.linFt, j.choices[0]!.linFt]));
    expect(yield* feet).toEqual([500, 500]);
    // Half of it back: 400 ft used, 120 sheets, so 270 are left to cut.
    yield* rpc.reverseMaterialIssue({ issueId: issue!.id, quantity: 200 });
    expect(yield* feet).toEqual([900, 900]);
  });

  it("planning a roll that is too small leaves the width as short as it was", function* () {
    // 1,800 sheets 48" x 40": 6,000 ft of 48", 3,000 lb, with one 1,000 lb roll in stock.
    const { woNo, first, grade, supplierCode } = yield* setup({ quantity: 1800, lbs: [1000] });
    const figures = Effect.gen(function* () {
      const { demandOverStock } = (yield* rpc.rollStock()).widths.find((w) => w.grade === grade)!;
      const [truck] = yield* rpc.rollStockToOrder({ supplierCode });
      const { demandLbs, shortLbs, shortRolls } = truck!.lines[0]!;
      return { demandOverStock, demandLbs, shortLbs, shortRolls, shortWidths: truck!.shortWidths };
    });
    const short = {
      demandOverStock: true,
      demandLbs: 3000,
      shortLbs: 2000,
      shortRolls: 2,
      shortWidths: 1,
    };
    expect(yield* figures).toEqual(short);
    const planned = yield* rpc.planJobRoll({ woNo, palletId: first });
    expect(planned.plans.map((p) => [p.linFt, p.short])).toEqual([[6000, true]]);
    expect(yield* figures).toEqual(short);
  });

  it("a job fully planned on a roll needs no more, with two press sheets a sheet", function* () {
    // 1,000 press sheets 20" x 40", two across each 40" x 40" order sheet: 500 order sheets,
    // 500 x 40" = 1,666.7 ft.
    const { woNo, first, demand } = yield* setup({
      widthIn: 60,
      sheet: [20, 40],
      across: 2,
      quantity: 1000,
      lbs: [4000],
    });
    expect(yield* demand).toMatchObject({ sheets: 500, linFt: 1666.7, lbs: 1041.7 });
    expect(yield* rpc.planJobRoll({ woNo, palletId: first })).toMatchObject({
      sheets: 500,
      plans: [{ linFt: 1666.7 }],
    });
    expect(yield* demand).toMatchObject({ heldLbs: 1041.7, remainingLbs: 0 });
  });
});
