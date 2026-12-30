import { expect, layer } from "@effect/vitest";
import {
  BoardLotRpcs,
  bestRollFit,
  type IsoDate,
  linFtToLbs,
  ProductionRpcs,
  PurchasingRpcs,
  planJobRolls,
  proposeTruck,
  QueueRpcs,
  RollStockRpcs,
  rollFigures,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { BoardLotHandlers } from "../src/stock/boardLotHandlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { RollStockRepo } from "../src/stock/RollStockRepo.ts";
import { jobDemandOf } from "../src/stock/rollDemand.ts";
import { RollStockHandlers, RollStockLive } from "../src/stock/rollStockHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    RollStockHandlers,
    BoardLotHandlers,
    PurchasingHandlers,
    StockHandlers,
    QueueHandlers,
    ProductionHandlers,
  ),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * An open job for `quantity` boxes cut one up from a `widthIn` x `lengthIn` sheet of board grade
 * `grade`, bought from `supplierCode`.
 */
const rollJob = (
  grade: string,
  supplierCode: string,
  widthIn: number,
  lengthIn: number,
  quantity = 100,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const materialId = yield* firstId(sql`
      INSERT INTO materials (grade) VALUES (${grade})
      ON CONFLICT (grade) DO UPDATE SET grade = EXCLUDED.grade
      RETURNING id
    `);
    const supplierMaterialId = yield* firstId(sql`
      INSERT INTO supplier_materials (material_id, supplier_code)
      VALUES (${materialId}, ${supplierCode})
      ON CONFLICT (material_id, supplier_code) DO UPDATE SET supplier_code = EXCLUDED.supplier_code
      RETURNING id
    `);
    yield* sql`
      UPDATE spec_versions
      SET supplier_material_id = ${supplierMaterialId}, sheet_deckle_16ths = ${widthIn * 16},
          sheet_chop_16ths = ${lengthIn * 16}, number_out_deckle = 1, number_out_chop = 1
      WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${quantity}, current_date + 14)
      RETURNING wo_no AS id
    `);
  });

const today = new Date().toISOString().slice(0, 10) as IsoDate;

layer(TestLive)("roll stock", (it) => {
  it("turns a roll's weight into tons, square feet and linear feet at its grade's basis weight", () => {
    // 2,350 lb of a 42" roll at 125 lb per 1,000 sq ft: 1.175 t, 18,800 sq ft, 18,800 ÷ 3.5 ft.
    const f = rollFigures(2350, 42, 125);
    expect(f.tons).toBe(1.175);
    expect(f.msf * 1000).toBeCloseTo(18800, 9);
    expect(f.linFt).toBeCloseTo(18800 / 3.5, 9);
    // And back: 125 lin ft of a 42" roll at 125 lb/MSF is 437.5 sq ft, 54.6875 lb.
    expect(linFtToLbs(125, 42, 125)).toBeCloseTo(54.6875, 9);
  });

  it("finds the roll width a sheet comes off with least waste, both ways round", () => {
    // 100 sheets 20" x 30": two across a 42" roll (2" trim), 50 rows of 30" = 125 lin ft.
    const fit = bestRollFit({
      sheetWidthIn: 20,
      sheetLengthIn: 30,
      sheets: 100,
      widthsIn: [36, 42, 48],
      directional: false,
    })!;
    expect([fit.widthIn, fit.across, fit.turned, fit.rows]).toEqual([42, 2, false, 50]);
    expect(fit.linFt).toBe(125);
    expect(fit.sqFt).toBe(437.5);
    expect(fit.trimIn).toBe(2);
    expect(fit.wastePct).toBeCloseTo(1 - (100 * 600) / 144 / 437.5, 9);

    // A 30" x 20" sheet is better turned (20" across, two up on 42") unless it is directional,
    // when it can only go 30" across: one up, so the narrowest roll it fits wastes least.
    const turned = bestRollFit({
      sheetWidthIn: 30,
      sheetLengthIn: 20,
      sheets: 100,
      widthsIn: [36, 42, 48],
      directional: false,
    })!;
    expect([turned.widthIn, turned.across, turned.turned, turned.linFt]).toEqual([
      42,
      2,
      true,
      125,
    ]);
    const directional = bestRollFit({
      sheetWidthIn: 30,
      sheetLengthIn: 20,
      sheets: 100,
      widthsIn: [36, 42, 48],
      directional: true,
    })!;
    expect([directional.widthIn, directional.across, directional.turned]).toEqual([36, 1, false]);
    expect(directional.linFt).toBeCloseTo(2000 / 12, 9);

    // Nothing fits a sheet wider than every roll either way; no widths, no fit.
    expect(
      bestRollFit({
        sheetWidthIn: 50,
        sheetLengthIn: 60,
        sheets: 10,
        widthsIn: [36, 42, 48],
        directional: false,
      }),
    ).toBeNull();
    expect(
      bestRollFit({
        sheetWidthIn: 20,
        sheetLengthIn: 30,
        sheets: 10,
        widthsIn: [],
        directional: false,
      }),
    ).toBeNull();
  });

  it("proposes a full truck: shortages first, then the most-used widths, within its limits", () => {
    const widths = [
      // Short 3,000 lb of demand plus 2 rolls of minimum: 7,000 lb = 3.5 rolls, so 4.
      {
        key: "A",
        rollLbs: 2000,
        onHandLbs: 0,
        onOrderLbs: 0,
        demandLbs: 3000,
        minRolls: 2,
        usageLbs: 5000,
      },
      // Covered by what is on hand.
      {
        key: "B",
        rollLbs: 2500,
        onHandLbs: 10000,
        onOrderLbs: 0,
        demandLbs: 0,
        minRolls: 2,
        usageLbs: 1000,
      },
      // Short its one-roll minimum; never used, so never topped up.
      {
        key: "C",
        rollLbs: 3000,
        onHandLbs: 0,
        onOrderLbs: 1000,
        demandLbs: 0,
        minRolls: 1,
        usageLbs: 0,
      },
    ];
    const full = proposeTruck(widths, { minRolls: 10, maxRolls: null, maxLbs: null });
    expect(full.lines.map((l) => [l.key, l.shortRolls, l.topUpRolls, l.rolls])).toEqual([
      ["A", 4, 4, 8],
      ["B", 0, 1, 1],
      ["C", 1, 0, 1],
    ]);
    expect(full.rolls).toBe(10);
    expect(full.lbs).toBe(8 * 2000 + 2500 + 3000);
    expect(full.warnings).toEqual([]);

    // A 20,000 lb truck stops topping up at 19,500 lb: short of a full truck.
    const heavy = proposeTruck(widths, { minRolls: 10, maxRolls: null, maxLbs: 20000 });
    expect(heavy.lines.map((l) => l.rolls)).toEqual([7, 1, 1]);
    expect(heavy.lbs).toBe(19500);
    expect(heavy.warnings).toEqual(["below_full_truck"]);

    // Shortages are never cut: five rolls short on a four-roll truck says so.
    const small = proposeTruck(widths, { minRolls: 3, maxRolls: 4, maxLbs: null });
    expect(small.rolls).toBe(5);
    expect(small.lines.map((l) => l.topUpRolls)).toEqual([0, 0, 0]);
    expect(small.warnings).toEqual(["over_max_rolls"]);

    // Nothing used anywhere: the top-up shares the truck out evenly.
    const even = proposeTruck(
      [
        {
          key: "X",
          rollLbs: 1000,
          onHandLbs: 0,
          onOrderLbs: 0,
          demandLbs: 0,
          minRolls: 0,
          usageLbs: 0,
        },
        {
          key: "Y",
          rollLbs: 1000,
          onHandLbs: 0,
          onOrderLbs: 0,
          demandLbs: 0,
          minRolls: 0,
          usageLbs: 0,
        },
      ],
      { minRolls: 4, maxRolls: null, maxLbs: null },
    );
    expect(even.lines.map((l) => l.rolls)).toEqual([2, 2]);
  });

  it.effect("keeps roll grades with their widths, and copies the basis weight to roll parts", () =>
    Effect.gen(function* () {
      const rolls = yield* RpcTest.makeClient(RollStockRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const supplierCode = yield* fixtures.supplier();
      const code = zz("G");
      const part = yield* stock.createPart({
        kind: "roll",
        grade: code,
        rollWidthIn: 42,
        lbPerMsf: 100,
      });

      const grade = yield* rolls.upsertRollGrade({
        code,
        description: "ZZ test chipboard",
        lbPerMsf: 125,
        caliperPt: 18,
        supplierCode,
        widths: [
          { widthIn: 42, minRolls: 1, rollLbs: 2400 },
          { widthIn: 36, minRolls: 2, rollLbs: 2000 },
        ],
      });
      expect(grade.widths.map((w) => [w.widthIn, w.minRolls, w.rollLbs])).toEqual([
        [36, 2, 2000],
        [42, 1, 2400],
      ]);
      expect([grade.caliperPt, grade.directional, grade.supplierCode, grade.rollParts]).toEqual([
        18,
        false,
        supplierCode,
        1,
      ]);
      expect((yield* stock.getPart({ id: part.id })).lbPerMsf).toBe(125);

      const clash = yield* rolls
        .upsertRollGrade({ code: code.toLowerCase(), lbPerMsf: 100 })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("AlreadyExists");
      const twice = yield* rolls
        .upsertRollGrade({
          id: grade.id,
          code,
          lbPerMsf: 125,
          widths: [
            { widthIn: 36, minRolls: 0, rollLbs: 2000 },
            { widthIn: 36, minRolls: 1, rollLbs: 2000 },
          ],
        })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("ValidationFailed");

      // A truck is 22 rolls until the supplier's rule says otherwise.
      const before = (yield* rolls.listRollSupplierRules()).find(
        (r) => r.supplierCode === supplierCode,
      )!;
      expect([before.minRolls, before.maxRolls, before.maxLbs, before.saved]).toEqual([
        22,
        null,
        null,
        false,
      ]);
      expect(before.widths).toEqual([`${code} 36"`, `${code} 42"`]);
      const rule = yield* rolls.setRollSupplierRule({ supplierCode, minRolls: 20, maxLbs: 44000 });
      expect([rule.minRolls, rule.maxLbs, rule.saved]).toEqual([20, 44000, true]);
      const tooFew = yield* rolls
        .setRollSupplierRule({ supplierCode, minRolls: 20, maxRolls: 10 })
        .pipe(Effect.flip);
      expect(tooFew._tag).toBe("ValidationFailed");

      yield* rolls.deleteRollGrade({ id: grade.id });
      expect((yield* rolls.listRollGrades()).some((g) => g.id === grade.id)).toBe(false);
      // Its roll part and stock stay.
      expect((yield* stock.getPart({ id: part.id })).lbPerMsf).toBe(125);
    }),
  );

  it.effect("stocks each roll, works out job demand, proposes the truck and raises its PO", () =>
    Effect.gen(function* () {
      const rolls = yield* RpcTest.makeClient(RollStockRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const queues = yield* RpcTest.makeClient(QueueRpcs);
      const supplierCode = yield* fixtures.supplier();
      const code = zz("G");
      yield* rolls.upsertRollGrade({
        code,
        lbPerMsf: 125,
        supplierCode,
        widths: [
          { widthIn: 36, minRolls: 1, rollLbs: 2000 },
          { widthIn: 42, minRolls: 0, rollLbs: 2400 },
        ],
      });
      yield* rolls.setRollSupplierRule({ supplierCode, minRolls: 4 });

      // One 42" roll bought at $800 a ton comes in at 2,350 lb.
      const first = yield* rolls.raiseRollStockOrder({
        supplierCode,
        lines: [{ grade: code, widthIn: 42, rolls: 1 }],
        pricePerTon: 800,
      });
      const [line] = first.lines;
      expect([line!.priceBasis, line!.quantity, line!.price]).toEqual(["per_ton", 2400, 800]);
      expect(line!.partNo).toBe(`ROLL ${code} 42"`);
      expect(line!.description).toContain("1 roll");
      yield* purchasing.receiveGoods({
        poNo: first.poNo,
        lines: [
          { poLineId: line!.id, quantity: 2350, markComplete: true, pallets: [{ quantity: 2350 }] },
        ],
      });

      // A job of 100 sheets 20" x 30" on the grade: two across the 42" roll, 125 lin ft.
      const woNo = yield* rollJob(code, supplierCode, 20, 30);
      const demand = (yield* rolls.rollJobDemand()).find((d) => d.woNo === woNo)!;
      expect([demand.grade, demand.sheets, demand.widthIn, demand.across, demand.turned]).toEqual([
        code,
        100,
        42,
        2,
        false,
      ]);
      expect([demand.linFt, demand.sqFt, demand.problem]).toEqual([125, 437.5, null]);
      expect(demand.remainingLinFt).toBe(125);

      // 50 lin ft used on the job comes off the roll and leaves 75 to use.
      const stocked = yield* rolls.rollStock();
      const roll = stocked.rolls.find((r) => r.grade === code)!;
      expect([roll.widthIn, roll.lbs, roll.tons, roll.sqFt]).toEqual([42, 2350, 1.175, 18800]);
      const used = linFtToLbs(50, 42, 125);
      const [issue] = yield* production.issueMaterial({
        woNo,
        palletId: roll.palletId,
        quantity: Math.round(used * 100) / 100,
      });
      expect(issue!.unitCost).toBe(0.4);
      // Issued (so returned) by the pound, not the sheet.
      expect(issue!.unitCode).toBe("LB");

      // The roll traces from its PO to the job that used it, in pounds, and to what is left.
      expect(roll.poRef).toBe(String(first.poNo));
      const lots = yield* RpcTest.makeClient(BoardLotRpcs);
      const trace = yield* lots.traceBoardPo({ poRef: String(first.poNo) });
      expect(trace.jobs.map((j) => [j.woNo, j.use, j.sheets])).toEqual([
        [woNo, "rolls", issue!.quantity],
      ]);
      expect(trace.inStock.map((l) => [l.isRoll, l.sheets])).toEqual([
        [true, 2350 - issue!.quantity],
      ]);
      const after = (yield* rolls.rollJobDemand()).find((d) => d.woNo === woNo)!;
      expect(after.remainingLinFt).toBeCloseTo(75, 0);

      const widths = (yield* rolls.rollStock()).widths.filter((w) => w.grade === code);
      expect(widths.map((w) => [w.widthIn, w.rolls, w.belowMin, w.demandOverStock])).toEqual([
        [36, 0, true, false],
        [42, 1, false, false],
      ]);
      expect(widths[1]!.lbs).toBeCloseTo(2350 - used, 1);
      expect(widths[1]!.demandLinFt).toBeCloseTo(75, 0);
      expect((yield* queues.workQueues({ asOf: today })).rollStockToOrder).toBeGreaterThan(0);

      // The 36" is a roll short of its minimum; the truck fills up with the 42" the job uses.
      const [proposal] = yield* rolls.rollStockToOrder({ supplierCode });
      expect([proposal!.minRolls, proposal!.shortWidths, proposal!.rolls]).toEqual([4, 1, 4]);
      expect(
        proposal!.lines.map((l) => [l.widthIn, l.shortRolls, l.topUpRolls, l.rolls, l.lbs]),
      ).toEqual([
        [36, 1, 0, 1, 2000],
        [42, 0, 3, 3, 7200],
      ]);
      expect(proposal!.lines[1]!.lastPricePerTon).toBe(800);

      // Raised as edited: the 36" roll gets a roll part, the 42" the last price paid.
      const po = yield* rolls.raiseRollStockOrder({
        supplierCode,
        lines: proposal!.lines.map((l) => ({ grade: l.grade, widthIn: l.widthIn, rolls: l.rolls })),
      });
      expect(po.lines.map((l) => [l.partNo, l.quantity, l.price])).toEqual([
        [`ROLL ${code} 36"`, 2000, 0],
        [`ROLL ${code} 42"`, 7200, 800],
      ]);
      expect(po.notes).toContain("4 rolls");

      // On order now, nothing is short.
      const [reordered] = yield* rolls.rollStockToOrder({ supplierCode });
      expect(reordered!.shortWidths).toBe(0);

      const otherSupplier = yield* fixtures.supplier();
      const wrong = yield* rolls
        .raiseRollStockOrder({
          supplierCode: otherSupplier,
          lines: [{ grade: code, widthIn: 36, rolls: 1 }],
        })
        .pipe(Effect.flip);
      expect(wrong._tag).toBe("ValidationFailed");
    }),
  );
  it('fills in a job\'s linear feet off a roll: Mike\'s 1,000 sheets 24" x 30" off a 48" roll', () => {
    // 24" across: 2 across, 500 cuts x 30" = 1,250 lin ft, no trim.
    const [best] = planJobRolls({
      sheetWidthIn: 24,
      sheetLengthIn: 30,
      sheets: 1000,
      directional: false,
      wasteLinFt: 0,
      rolls: [{ widthIn: 48, availableLinFt: 5000, linFt: null }],
    }).rolls;
    expect([best!.across, best!.turned, best!.cuts, best!.cutIn, best!.trimIn]).toEqual([
      2,
      false,
      500,
      30,
      0,
    ]);
    expect(best!.linFt).toBe(1250);

    // Set-up waste goes on the first roll; a roll too short gives what it has and the next roll
    // takes the rest.
    const two = planJobRolls({
      sheetWidthIn: 24,
      sheetLengthIn: 30,
      sheets: 1000,
      directional: false,
      wasteLinFt: 50,
      rolls: [
        { widthIn: 48, availableLinFt: 800, linFt: null },
        { widthIn: 48, availableLinFt: 4000, linFt: null },
      ],
    });
    expect(two.rolls.map((r) => [r.linFt, r.sheets, r.short])).toEqual([
      [800, 600, false],
      [500, 400, false],
    ]);
    expect(two.shortSheets).toBe(0);
    // One roll alone is short of the feet, and feet typed short leave sheets uncovered.
    const one = planJobRolls({
      sheetWidthIn: 24,
      sheetLengthIn: 30,
      sheets: 1000,
      directional: false,
      wasteLinFt: 0,
      rolls: [{ widthIn: 48, availableLinFt: 800, linFt: null }],
    });
    expect([one.rolls[0]!.linFt, one.rolls[0]!.short]).toEqual([1250, true]);
    const typed = planJobRolls({
      sheetWidthIn: 24,
      sheetLengthIn: 30,
      sheets: 1000,
      directional: false,
      wasteLinFt: 0,
      rolls: [{ widthIn: 48, availableLinFt: 4000, linFt: 1000 }],
    });
    expect(typed.shortSheets).toBe(200);
  });

  it.effect("plans a job's roll, holds its feet, and uses them when the run is booked", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rolls = yield* RpcTest.makeClient(RollStockRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const supplierCode = yield* fixtures.supplier();
      const code = zz("G");
      yield* rolls.upsertRollGrade({
        code,
        lbPerMsf: 125,
        supplierCode,
        widths: [
          { widthIn: 42, minRolls: 0, rollLbs: 2000 },
          { widthIn: 48, minRolls: 0, rollLbs: 2000 },
        ],
      });
      // Two 48" rolls (2,000 lb = 4,000 lin ft and 400 lb = 800 lin ft) and a 42" roll.
      const po = yield* rolls.raiseRollStockOrder({
        supplierCode,
        lines: [
          { grade: code, widthIn: 48, rolls: 2 },
          { grade: code, widthIn: 42, rolls: 1 },
        ],
        pricePerTon: 800,
      });
      const line48 = po.lines.find((l) => l.partNo === `ROLL ${code} 48"`)!;
      const line42 = po.lines.find((l) => l.partNo === `ROLL ${code} 42"`)!;
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [
          {
            poLineId: line48.id,
            quantity: 2400,
            markComplete: true,
            pallets: [{ quantity: 2000 }, { quantity: 400 }],
          },
          {
            poLineId: line42.id,
            quantity: 2000,
            markComplete: true,
            pallets: [{ quantity: 2000 }],
          },
        ],
      });
      const onHand = (yield* rolls.rollStock()).rolls.filter((r) => r.grade === code);
      const big = onHand.find((r) => r.widthIn === 48 && r.lbs === 2000)!;
      const small = onHand.find((r) => r.widthIn === 48 && r.lbs === 400)!;
      expect([big.linFt, small.linFt]).toEqual([4000, 800]);

      // Mike's job: 1,000 sheets 24" x 30". The 48" wastes least; the big roll has the feet.
      const woNo = yield* rollJob(code, supplierCode, 24, 30, 1000);
      const machine = yield* fixtures.machine();
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
        VALUES (${woNo}, 10, ${machine}, 1000)
      `.pipe(Effect.orDie);
      const before = yield* rolls.jobRolls({ woNo });
      expect([before.onRoll, before.grade, before.sheets, before.problem]).toEqual([
        true,
        code,
        1000,
        null,
      ]);
      expect(before.suggestedPalletId).toBe(big.palletId);
      expect(before.choices[0]!.linFt).toBe(1250);

      // Planned on the big roll: 1,250 lin ft filled in, held on the roll, not job demand.
      const planned = yield* rolls.planJobRoll({ woNo, palletId: big.palletId });
      const [plan] = planned.plans;
      expect([plan!.palletId, plan!.linFt, plan!.typed, plan!.across, plan!.cuts]).toEqual([
        big.palletId,
        1250,
        false,
        2,
        500,
      ]);
      const held = (yield* rolls.rollStock()).rolls.find((r) => r.palletId === big.palletId)!;
      expect([held.heldLinFt, held.heldFor]).toEqual([1250, [woNo]]);
      const demand = (yield* rolls.rollJobDemand()).find((d) => d.woNo === woNo)!;
      expect(demand.remainingLinFt).toBe(0);
      expect(demand.plannedRolls).toEqual([`#${big.palletId} 48"`]);
      const width48 = (yield* rolls.rollStock()).widths.find(
        (w) => w.grade === code && w.widthIn === 48,
      )!;
      expect([width48.heldLinFt, width48.demandLinFt]).toEqual([1250, 0]);

      // Set-up waste adds on; a bigger quantity recalculates; feet typed are kept.
      expect((yield* rolls.setJobRollWaste({ woNo, wasteLinFt: 50 })).plans[0]!.linFt).toBe(1300);
      yield* sql`UPDATE works_orders SET quantity = 1200 WHERE wo_no = ${woNo}`.pipe(Effect.orDie);
      expect((yield* rolls.jobRolls({ woNo })).plans[0]!.linFt).toBe(1550);
      const typed = yield* rolls.planJobRoll({
        woNo,
        palletId: big.palletId,
        planId: plan!.id,
        linFt: 1400,
      });
      expect([
        typed.plans[0]!.linFt,
        typed.plans[0]!.typed,
        typed.plans[0]!.calculatedLinFt,
      ]).toEqual([1400, true, 1550]);
      expect(typed.shortSheets).toBe(120);
      yield* sql`UPDATE works_orders SET quantity = 1000 WHERE wo_no = ${woNo}`.pipe(Effect.orDie);
      yield* rolls.planJobRoll({ woNo, palletId: big.palletId, planId: plan!.id, linFt: null });

      // Moved onto the short roll it is too short; a second roll takes the rest.
      const moved = yield* rolls.planJobRoll({ woNo, palletId: small.palletId, planId: plan!.id });
      expect([moved.plans[0]!.linFt, moved.plans[0]!.short]).toEqual([1300, true]);
      const both = yield* rolls.planJobRoll({ woNo, palletId: big.palletId });
      expect(both.plans.map((p) => [p.palletId, p.linFt, p.sheets, p.short])).toEqual([
        [small.palletId, 800, 600, false],
        [big.palletId, 500, 400, false],
      ]);
      const back = yield* rolls.removeJobRoll({ planId: both.plans[0]!.id });
      expect(back.plans.map((p) => [p.palletId, p.linFt])).toEqual([[big.palletId, 1300]]);

      // Another grade's roll, or a job not on a roll, is refused.
      const otherGrade = zz("G");
      const elsewhere = yield* rollJob(otherGrade, supplierCode, 24, 30, 10);
      expect((yield* rolls.jobRolls({ woNo: elsewhere })).onRoll).toBe(false);
      const refused = yield* rolls
        .planJobRoll({ woNo: elsewhere, palletId: big.palletId })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      // A cancelled job's hold is released.
      const second = yield* rollJob(code, supplierCode, 24, 30, 100);
      yield* rolls.planJobRoll({ woNo: second, palletId: big.palletId });
      const twoHolds = (yield* rolls.rollStock()).rolls.find((r) => r.palletId === big.palletId)!;
      expect([...twoHolds.heldFor].sort()).toEqual([woNo, second].sort());
      yield* sql`UPDATE works_orders SET status = 'cancelled' WHERE wo_no = ${second}`.pipe(
        Effect.orDie,
      );
      const oneHold = (yield* rolls.rollStock()).rolls.find((r) => r.palletId === big.palletId)!;
      expect(oneHold.heldFor).toEqual([woNo]);

      // Booking the run takes the feet actually used off the roll: no entry on Roll stock.
      const job = yield* production.getWorksOrder({ woNo });
      const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
      yield* production.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty: 500,
        operatorCode,
        rollUsed: [{ planId: back.plans[0]!.id, linFt: 1280 }],
      });
      const after = yield* rolls.jobRolls({ woNo });
      expect(after.plans).toEqual([]);
      expect(after.used.map((u) => [u.palletId, u.usedLinFt])).toEqual([[big.palletId, 1280]]);
      const used = (yield* rolls.rollStock()).rolls.find((r) => r.palletId === big.palletId)!;
      expect(used.lbs).toBeCloseTo(2000 - linFtToLbs(1280, 48, 125), 2);
      expect(used.linFt).toBe(4000 - 1280);
      expect(used.heldLinFt).toBe(0);
      // A used roll can't be taken off the plan.
      const late = yield* rolls.removeJobRoll({ planId: after.used[0]!.id }).pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");
    }),
  );

  it.effect("counts each job's demand and held feet once, reading grades and holds once", () =>
    Effect.gen(function* () {
      const rolls = yield* RpcTest.makeClient(RollStockRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const code = zz("G");
      const grade = yield* rolls.upsertRollGrade({
        code,
        lbPerMsf: 125,
        supplierCode,
        widths: [
          { widthIn: 42, minRolls: 1, rollLbs: 2000 },
          { widthIn: 48, minRolls: 0, rollLbs: 2000 },
        ],
      });
      const po = yield* rolls.raiseRollStockOrder({
        supplierCode,
        lines: [{ grade: code, widthIn: 48, rolls: 1 }],
        pricePerTon: 800,
      });
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [
          {
            poLineId: po.lines[0]!.id,
            quantity: 2000,
            markComplete: true,
            pallets: [{ quantity: 2000 }],
          },
        ],
      });
      const roll = (yield* rolls.rollStock()).rolls.find((r) => r.grade === code)!;

      // 1,000 sheets 24" x 30" are two across a 48" roll: 1,250 lin ft, 625 lb at 125 lb/MSF.
      // One job's feet are held on the roll; the other two jobs' are demand, 1,250 lb in all.
      const planned = yield* rollJob(code, supplierCode, 24, 30, 1000);
      yield* rolls.planJobRoll({ woNo: planned, palletId: roll.palletId });
      const waiting = [
        yield* rollJob(code, supplierCode, 24, 30, 1000),
        yield* rollJob(code, supplierCode, 24, 30, 1000),
      ];
      const demand = (yield* rolls.rollJobDemand()).filter((d) => d.grade === code);
      expect(demand.map((d) => [d.woNo, d.lbs, d.heldLbs, d.remainingLbs])).toEqual([
        [planned, 625, 625, 0],
        ...waiting.map((woNo) => [woNo, 625, 0, 625]),
      ]);
      const widths = (yield* rolls.rollStock()).widths.filter((w) => w.grade === code);
      expect(
        widths.map((w) => [
          w.widthIn,
          w.lbs,
          w.heldLbs,
          w.demandLbs,
          w.belowMin,
          w.demandOverStock,
        ]),
      ).toEqual([
        [42, 0, 0, 0, true, false],
        [48, 2000, 625, 1250, false, false],
      ]);
      const [truck] = yield* rolls.rollStockToOrder({ supplierCode });
      expect(truck!.shortWidths).toBe(1);
      expect(truck!.lines.map((l) => [l.widthIn, l.onHandLbs, l.demandLbs])).toEqual([
        [42, 0, 0],
        [48, 2000, 1875],
      ]);

      // Grades, roll parts, rolls, plans, planned jobs' sheets and jobs: one read each.
      let reads = 0;
      const counting = Tracer.make({
        span: (options) => {
          if (options.kind === "client") reads += 1;
          return new Tracer.NativeSpan(options);
        },
      });
      const repo = yield* RollStockRepo;
      expect(yield* repo.countToOrder().pipe(Effect.withTracer(counting))).toBeGreaterThan(0);
      expect(reads).toBe(6);

      // A job on a grade added since the grades were read is left out, not a crash.
      const job = {
        woNo: planned,
        status: "open",
        customerName: null,
        partNo: "ZZ",
        description: "",
        dueOn: null,
        gradeId: grade.id,
        sheetWidth16ths: 24 * 16,
        sheetLength16ths: 30 * 16,
        sheets: 1000,
        issuedLbs: 0,
      };
      expect(jobDemandOf([job], [grade], new Map()).map((d) => d.lbs)).toEqual([625]);
      expect(jobDemandOf([job], [], new Map())).toEqual([]);
    }).pipe(Effect.provide(RollStockLive)),
  );
});
