import { expect, layer } from "@effect/vitest";
import {
  ProductionRpcs,
  planJobRolls,
  RollStockRpcs,
  StockReportRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * A job's need of a roll grade against the rolls planned for it: every foot is needed once, held
 * once and used once.
 */

/**
 * A roll grade at 125 lb/MSF stocked in one width (full rolls of 1,000 lb, no minimum), with an
 * open job for `quantity` boxes one up on `sheet` (inches), `across` press sheets on each order
 * sheet, and rolls of `lbs` in stock at $0.40 a pound.
 */
const setup = (input: {
  readonly widthIn: number;
  readonly sheet: readonly [number, number];
  readonly across?: number;
  readonly quantity: number;
  readonly lbs: ReadonlyArray<number>;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ledger = yield* StockLedger;
    const rolls = yield* RpcTest.makeClient(RollStockRpcs);
    const stock = yield* RpcTest.makeClient(StockRpcs);
    const jobs = yield* RpcTest.makeClient(ProductionRpcs);
    const grade = zz("G");
    const supplierCode = yield* fixtures.supplier();
    yield* rolls.upsertRollGrade({
      code: grade,
      lbPerMsf: 125,
      supplierCode,
      widths: [{ widthIn: input.widthIn, minRolls: 0, rollLbs: 1000 }],
    });
    const [material] = yield* sql<{ id: number }>`
      INSERT INTO materials (grade) VALUES (${grade}) RETURNING id
    `;
    const millBoard = yield* fixtures.supplies(supplierCode, material!.id);
    const customerCode = yield* fixtures.customer();
    const machine = yield* fixtures.machine();
    const { specVersionId } = yield* fixtures.spec(customerCode, { machines: [machine] });
    yield* sql`
      UPDATE spec_versions
      SET supplier_material_id = ${millBoard}, sheet_deckle_16ths = ${input.sheet[0] * 16},
          sheet_chop_16ths = ${input.sheet[1] * 16}, order_across = ${input.across ?? 1}
      WHERE id = ${specVersionId}
    `;
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const [job] = yield* sql<{ woNo: number }>`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${input.quantity}, current_date + 14)
      RETURNING wo_no AS "woNo"
    `;
    const woNo = job!.woNo;
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
      VALUES (${woNo}, 20, ${machine}, ${input.quantity})
    `;
    const roll = yield* stock.createPart({
      kind: "roll",
      grade,
      rollWidthIn: input.widthIn,
      lbPerMsf: 125,
    });
    const palletIds = yield* Effect.forEach(input.lbs, (quantity) =>
      ledger.receive({
        type: "adjustment",
        partId: roll.id,
        quantity,
        unitCost: 0.4,
        reference: "ZZ",
      }),
    );
    const demand = rolls
      .rollJobDemand()
      .pipe(Effect.map((lines) => lines.find((d) => d.woNo === woNo)!));
    return { rolls, jobs, woNo, palletIds, demand, grade, supplierCode };
  });

layer(
  testLayer(
    Layer.mergeAll(RollStockHandlers, StockHandlers, StockReportHandlers, ProductionHandlers),
  ),
)("a job's rolls against its need", (it) => {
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

  it.effect("once one of two rolls is used, the other is planned for the rest only", () =>
    Effect.gen(function* () {
      // 390 sheets 48" x 40", one across: 1,300 ft of 48", 650 lb. Rolls of 800 and 2,000 ft.
      const s = yield* setup({ widthIn: 48, sheet: [48, 40], quantity: 390, lbs: [400, 1000] });
      const [first, second] = s.palletIds as [number, number];
      yield* s.rolls.planJobRoll({ woNo: s.woNo, palletId: first });
      const both = yield* s.rolls.planJobRoll({ woNo: s.woNo, palletId: second });
      expect(both.plans.map((p) => [p.palletId, p.linFt])).toEqual([
        [first, 800],
        [second, 500],
      ]);

      // Use on job on Roll stock: all of the first roll.
      yield* s.jobs.issueMaterial({ woNo: s.woNo, palletId: first, quantity: 400 });
      const after = yield* s.rolls.jobRolls({ woNo: s.woNo });
      expect(after.used.map((p) => p.usedLinFt)).toEqual([800]);
      const { lbs, issuedLbs, heldLbs } = yield* s.demand;

      const job = yield* s.jobs.getWorksOrder({ woNo: s.woNo });
      yield* s.jobs.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty: 390,
        operatorCode: yield* fixtures.referenceCode("operator", "ZZOP1"),
      });
      const booked = yield* s.jobs.getWorksOrder({ woNo: s.woNo });
      expect({
        stillPlanned: after.plans.map((p) => p.linFt),
        need: { lbs, issuedLbs, heldLbs },
        issued: booked.materialIssues.map((i) => i.quantity),
      }).toEqual({
        stillPlanned: [500],
        need: { lbs: 650, issuedLbs: 400, heldLbs: 250 },
        issued: [400, 250],
      });
    }),
  );

  it.effect("the Material stock list requires a job's pounds, planned on a roll or not", () =>
    Effect.gen(function* () {
      // 1,300 ft of 48" at 125 lb/MSF: 650 lb.
      const s = yield* setup({ widthIn: 48, sheet: [48, 40], quantity: 390, lbs: [1000] });
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const figures = reports
        .materialStockList({ search: s.grade, kind: "roll" })
        .pipe(Effect.map(([line]) => [line!.required, line!.available]));
      expect(yield* figures).toEqual([650, 350]);
      yield* s.rolls.planJobRoll({ woNo: s.woNo, palletId: s.palletIds[0]! });
      expect(yield* figures).toEqual([650, 350]);
      yield* s.jobs.issueMaterial({ woNo: s.woNo, palletId: s.palletIds[0]!, quantity: 200 });
      expect(yield* figures).toEqual([450, 350]);
    }),
  );

  it.effect("counts feet used off a roll nobody planned, and gives back feet returned", () =>
    Effect.gen(function* () {
      // 390 sheets 48" x 40": 1,300 ft of 48", 650 lb. 800 ft come off a roll not on the plan.
      const s = yield* setup({ widthIn: 48, sheet: [48, 40], quantity: 390, lbs: [400, 1000] });
      const [first, second] = s.palletIds as [number, number];
      yield* s.rolls.planJobRoll({ woNo: s.woNo, palletId: second });
      const [issue] = yield* s.jobs.issueMaterial({
        woNo: s.woNo,
        palletId: first,
        quantity: 400,
      });
      const feet = s.rolls
        .jobRolls({ woNo: s.woNo })
        .pipe(Effect.map((j) => [j.plans[0]!.linFt, j.choices[0]!.linFt]));
      expect(yield* feet).toEqual([500, 500]);
      // Half of it back: 400 ft used, 120 sheets, so 270 are left to cut.
      yield* s.jobs.reverseMaterialIssue({ issueId: issue!.id, quantity: 200 });
      expect(yield* feet).toEqual([900, 900]);
    }),
  );

  it.effect("planning a roll that is too small leaves the width as short as it was", () =>
    Effect.gen(function* () {
      // 1,800 sheets 48" x 40": 6,000 ft of 48", 3,000 lb, with one 1,000 lb roll in stock.
      const s = yield* setup({ widthIn: 48, sheet: [48, 40], quantity: 1800, lbs: [1000] });
      const figures = Effect.gen(function* () {
        const width = (yield* s.rolls.rollStock()).widths.find((w) => w.grade === s.grade)!;
        const [truck] = yield* s.rolls.rollStockToOrder({ supplierCode: s.supplierCode });
        return {
          demandOverStock: width.demandOverStock,
          demandLbs: truck!.lines[0]!.demandLbs,
          shortLbs: truck!.lines[0]!.shortLbs,
          shortRolls: truck!.lines[0]!.shortRolls,
          shortWidths: truck!.shortWidths,
        };
      });
      const short = {
        demandOverStock: true,
        demandLbs: 3000,
        shortLbs: 2000,
        shortRolls: 2,
        shortWidths: 1,
      };
      expect(yield* figures).toEqual(short);
      const planned = yield* s.rolls.planJobRoll({ woNo: s.woNo, palletId: s.palletIds[0]! });
      expect(planned.plans.map((p) => [p.linFt, p.short])).toEqual([[6000, true]]);
      expect(yield* figures).toEqual(short);
    }),
  );

  it.effect("a job fully planned on a roll needs no more, with two press sheets a sheet", () =>
    Effect.gen(function* () {
      // The same board, bought as 500 sheets 40" x 40": one across 60", 500 x 40" = 1,666.7 ft.
      const plain = yield* setup({ widthIn: 60, sheet: [40, 40], quantity: 500, lbs: [4000] });
      const plan = yield* plain.rolls.planJobRoll({
        woNo: plain.woNo,
        palletId: plain.palletIds[0]!,
      });
      expect(plan.plans[0]!.linFt).toBe(1666.7);
      expect((yield* plain.demand).remainingLbs).toBe(0);

      // 1,000 press sheets 20" x 40", two across each 40" x 40" order sheet.
      const s = yield* setup({
        widthIn: 60,
        sheet: [20, 40],
        across: 2,
        quantity: 1000,
        lbs: [4000],
      });
      expect(yield* s.demand).toMatchObject({ sheets: 500, linFt: 1666.7, lbs: 1041.7 });
      const planned = yield* s.rolls.planJobRoll({ woNo: s.woNo, palletId: s.palletIds[0]! });
      const after = yield* s.demand;
      expect({
        sheets: planned.sheets,
        linFt: planned.plans[0]!.linFt,
        heldLbs: after.heldLbs,
        remainingLbs: after.remainingLbs,
      }).toEqual({ sheets: 500, linFt: 1666.7, heldLbs: 1041.7, remainingLbs: 0 });
    }),
  );
});
