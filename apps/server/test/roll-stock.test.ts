import { expect, layer } from "@effect/vitest";
import {
  bestRollFit,
  type IsoDate,
  linFtToLbs,
  ProductionRpcs,
  PurchasingRpcs,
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
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    RollStockHandlers,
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
const rollJob = (grade: string, supplierCode: string, widthIn: number, lengthIn: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const materialId = yield* firstId(sql`
      INSERT INTO materials (grade) VALUES (${grade}) RETURNING id
    `);
    const supplierMaterialId = yield* firstId(sql`
      INSERT INTO supplier_materials (material_id, supplier_code)
      VALUES (${materialId}, ${supplierCode}) RETURNING id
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
      VALUES (next_number('sales_order'), ${partId}, 100, current_date + 14)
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
});
