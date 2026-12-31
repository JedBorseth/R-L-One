import { expect, layer } from "@effect/vitest";
import {
  BoardLotRpcs,
  type BoardProposal,
  BoardSupplierRuleRpcs,
  bandPrice,
  boardLineValue,
  boardOrderHints,
  INNER_SLEEVE_COMPONENT,
  ProductionRpcs,
  PurchasingRpcs,
  SupplierRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { BoardSupplierRuleHandlers } from "../src/purchasing/BoardSupplierRules.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { BoardLotHandlers } from "../src/stock/boardLotHandlers.ts";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { fixtures, freeEct, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    PurchasingHandlers,
    SupplierHandlers,
    ProductionHandlers,
    BoardSupplierRuleHandlers,
    BoardLotHandlers,
  ),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** A board grade with suppliers' area price bands; returns the grade's id. */
const grade = (
  prices: ReadonlyArray<{
    readonly supplierCode: string;
    readonly bands: ReadonlyArray<readonly [number, number, number]>;
  }>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const materialId = yield* firstId(sql`
      INSERT INTO materials (grade, flute_code, description)
      VALUES (${`${zz("G")} ECT 32 C`}, NULL, 'Test board') RETURNING id
    `);
    const supplierMaterialIds: Record<string, number> = {};
    for (const price of prices) {
      const id = yield* firstId(sql`
        INSERT INTO supplier_materials (material_id, supplier_code)
        VALUES (${materialId}, ${price.supplierCode}) RETURNING id
      `);
      supplierMaterialIds[price.supplierCode] = id;
      for (const [i, [from, to, perMsf]] of price.bands.entries()) {
        yield* sql`
          INSERT INTO supplier_material_price_bands
            (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
          VALUES (${id}, ${i + 1}, ${from}, ${to}, ${perMsf})
        `.pipe(Effect.orDie);
      }
    }
    return { materialId, supplierMaterialIds };
  });

/**
 * An open job for a spec on the grade bought from `supplierMaterialId`: blank 18 5/16" x 46",
 * two out across the deckle with 1" trim, so a 37 5/8" x 46" sheet (12.019 ft²) makes two.
 */
const job = (
  supplierMaterialId: number,
  quantity: number,
  options: {
    readonly blank?: boolean;
    readonly dieCut?: boolean;
    /** The style's first component quantity: 2 for a two-piece box. */
    readonly piecesPerBox?: number;
    /** A second component's blank and number out, and the style's quantity of it. */
    readonly second?: {
      readonly blank: readonly [number, number];
      readonly out: readonly [number, number];
      readonly pieces: number;
    };
    /**
     * Laminated: an inner sleeve bought from this supplier material, cut to the outer's
     * scores (flap, depth 14 1/16", flap across; glue tab and four panels along the 46"
     * blank), so a 14 1/16" x 46" sleeve sheet a box. `scores: false` records none.
     */
    readonly sleeve?: { readonly supplierMaterialId: number; readonly scores?: boolean };
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId, specNo } = yield* fixtures.spec(customerCode);
    if (options.piecesPerBox !== undefined || options.second !== undefined) {
      yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
      // The style's name says nothing about pieces: only its component counts.
      const styleId = yield* firstId(sql`
        INSERT INTO styles (style_no, flute_code, description)
        VALUES (${zz("ST").slice(0, 10)}, 'ZZF', 'ZZ shipper') RETURNING id
      `);
      yield* sql`
        INSERT INTO style_components (style_id, component_no, description, quantity)
        VALUES (${styleId}, 1, 'Half box', ${options.piecesPerBox ?? 1})
      `.pipe(Effect.orDie);
      if (options.second) {
        yield* sql`
          INSERT INTO style_components (style_id, component_no, description, quantity)
          VALUES (${styleId}, 2, 'Insert', ${options.second.pieces})
        `.pipe(Effect.orDie);
      }
      yield* sql`UPDATE spec_versions SET style_id = ${styleId} WHERE id = ${specVersionId}`.pipe(
        Effect.orDie,
      );
    }
    yield* sql`
      UPDATE spec_versions
      SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
          trim_deckle_16ths = 16, die_cut = ${options.dieCut ?? false},
          blank_width_16ths = ${options.blank === false ? 0 : 293},
          blank2_width_16ths = ${options.second?.blank[0] ?? 0},
          blank2_length_16ths = ${options.second?.blank[1] ?? 0},
          number_out_deckle2 = ${options.second?.out[0] ?? 1},
          number_out_chop2 = ${options.second?.out[1] ?? 1}
      WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    if (options.sleeve) {
      const scored = options.sleeve.scores !== false;
      yield* sql`
        UPDATE spec_versions
        SET inner_sleeve = true, inner_supplier_material_id = ${options.sleeve.supplierMaterialId},
            mill_scores_16ths = ${scored ? "{34,225,34}" : "{}"}::int[],
            cross_scores_16ths = ${scored ? "{20,194,162,194,166}" : "{}"}::int[]
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const woNo = yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, ${quantity}, current_date + 14)
      RETURNING wo_no AS id
    `);
    return { woNo, specNo };
  });

const SHEET_FT2 = (602 * 736) / 256 / 144;

const proposalFor = (woNo: number, component: 1 | 2 | 3 = 1) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(PurchasingRpcs);
    const all = yield* client.listJobBoardProposals({});
    return all.find((p) => p.worksOrderNo === woNo && p.component === component);
  });

/** A job's proposals: [component, sheets, ordered, held] each. */
const proposalsOf = (woNo: number) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(PurchasingRpcs);
    const all = yield* client.listJobBoardProposals({});
    return all
      .filter((p) => p.worksOrderNo === woNo)
      .map((p) => [p.component, p.sheets, p.orderedSheets, p.heldSheets]);
  });

const kinds = (p: BoardProposal | undefined) => p?.hints.map((h) => h.kind) ?? [];

layer(TestLive)("job board proposals", (it) => {
  it("prices an order from the band its area falls in", () => {
    const bands = [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 9999, pricePerMsf: 80 },
    ];
    expect(bandPrice(bands, 0)).toBe(100);
    expect(bandPrice(bands, 4999.5)).toBe(100);
    expect(bandPrice(bands, 5000)).toBe(80);
    expect(bandPrice(bands, 50000)).toBe(80);
    expect(bandPrice([], 10)).toBeNull();
    // 12 sheets of 48 x 80 (26.67 ft²) at $100/MSF = $32.00 (docs/functional 2.6).
    expect(boardLineValue(12, (48 * 80) / 144, 100)).toBe(32);
  });

  it("counts other lines to the same supplier towards its minimum", () => {
    const supplier = {
      supplierCode: "ZZA",
      supplierName: "ZZ A",
      bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
      minMsf: 5,
      smallOrderPremium: 50,
      tolerancePct: 0,
    };
    const base = {
      sheets: 100,
      sheetFt2: 10,
      jobQuantity: 100,
      blankW: 10,
      blankL: 10,
      rotate: false,
      supplier,
      suppliers: [supplier],
      stockSheets: [],
    };
    const alone = boardOrderHints(base);
    const minimum = alone.find((h) => h.kind === "below_minimum");
    // 1 MSF: 400 more sheets reach 5 MSF ($500) against $100 + the $50 premium.
    expect(minimum?.quantity).toBe(500);
    expect(minimum?.saving).toBe(-350);
    expect(minimum?.message).toContain("$50.00 small-order premium");
    expect(boardOrderHints({ ...base, otherMsf: 4 }).map((h) => h.kind)).not.toContain(
      "below_minimum",
    );
  });

  it("names a supplier as cheaper only with its small-order premium counted", () => {
    const supplier = (supplierCode: string, pricePerMsf: number, minMsf: number) => ({
      supplierCode,
      supplierName: supplierCode,
      bands: [{ fromFt2: 0, toFt2: 999_999, pricePerMsf }],
      minMsf,
      smallOrderPremium: minMsf > 0 ? 75 : null,
      tolerancePct: 0,
    });
    // The item's supplier takes any order at $120/MSF. The other sells at $100, and adds $75 to
    // an order under 5 MSF.
    const own = supplier("ZZOWN", 120, 0);
    const suppliers = [own, supplier("ZZOTHER", 100, 5)];
    const cheaper = (sheets: number) =>
      boardOrderHints({
        sheets,
        sheetFt2: 10,
        jobQuantity: sheets,
        blankW: 10,
        blankL: 10,
        rotate: false,
        supplier: own,
        suppliers,
        stockSheets: [],
      }).find((h) => h.kind === "cheaper_supplier");
    // 10 MSF clears the minimum: $1,200 against $1,000.
    expect(cheaper(1000)).toMatchObject({ supplierCode: "ZZOTHER", saving: 200 });
    // 1 MSF: $120 against $100 + $75.
    expect(cheaper(100)).toBeUndefined();
  });

  it.effect("proposes exactly the sheets a job needs from the item's supplier, with hints", () =>
    Effect.gen(function* () {
      const preferred = yield* fixtures.supplier();
      const other = yield* fixtures.supplier();
      const { supplierMaterialIds } = yield* grade([
        {
          supplierCode: preferred,
          bands: [
            [0, 4999, 100],
            [5000, 99999, 80],
          ],
        },
        { supplierCode: other, bands: [[0, 99999, 95]] },
      ]);
      const { woNo } = yield* job(supplierMaterialIds[preferred]!, 700);

      const p = yield* proposalFor(woNo);
      expect(p).toBeDefined();
      expect(p!.problem).toBeNull();
      expect([p!.sheetDeckle16ths, p!.sheetChop16ths, p!.numberUp]).toEqual([602, 736, 2]);
      // 700 off at 2 up: 350 sheets, no waste allowance.
      expect(p!.sheets).toBe(350);
      expect(p!.msf).toBe(Math.round(350 * SHEET_FT2) / 1000);
      expect(p!.supplierCode).toBe(preferred);
      expect(p!.pricePerMsf).toBe(100);
      expect(p!.value).toBe(boardLineValue(350, SHEET_FT2, 100));
      expect(p!.boardPartId).toBeNull();
      expect(
        p!.suppliers.map((s) => [s.supplierCode, s.preferred, s.minMsf, s.tolerancePct]),
      ).toEqual(
        expect.arrayContaining([
          [preferred, true, 5, 10],
          [other, false, 5, 10],
        ]),
      );
      expect(kinds(p)).toEqual(["below_minimum", "price_break", "cheaper_supplier", "tolerance"]);
      const breakHint = p!.hints.find((h) => h.kind === "price_break")!;
      // 4,206.7 ft² ordered; 67 more sheets pass 5,000 ft² at $80.
      expect(breakHint.quantity).toBe(417);
      expect(breakHint.saving).toBe(
        Math.round(
          (boardLineValue(350, SHEET_FT2, 100) - boardLineValue(417, SHEET_FT2, 80)) * 100,
        ) / 100,
      );
      expect(p!.hints.find((h) => h.kind === "cheaper_supplier")!.supplierCode).toBe(other);
      expect(p!.hints.find((h) => h.kind === "tolerance")!.message).toContain("315 to 385");

      // A supplier's own minimum and tolerance.
      const suppliers = yield* RpcTest.makeClient(SupplierRpcs);
      yield* suppliers.updateSupplier({
        code: preferred,
        boardMinMsf: 2,
        boardTolerancePct: 5,
        boardSmallOrderPremium: 40,
      });
      const again = yield* proposalFor(woNo);
      expect(kinds(again)).not.toContain("below_minimum");
      expect(again!.hints.find((h) => h.kind === "tolerance")!.message).toContain("±5%");
    }),
  );

  it.effect("orders two blanks a box for a two-piece style", () =>
    Effect.gen(function* () {
      const supplier = yield* fixtures.supplier();
      const { supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      const { woNo } = yield* job(supplierMaterialIds[supplier]!, 700, { piecesPerBox: 2 });
      const p = yield* proposalFor(woNo);
      // 700 boxes of two half-blanks, 2 up: 700 sheets, no overs.
      expect([p!.numberUp, p!.neededSheets, p!.sheets]).toEqual([2, 700, 700]);
    }),
  );

  it.effect("proposes the grade's preferred supplier, by sheet size, before the item's own", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rules = yield* RpcTest.makeClient(BoardSupplierRuleRpcs);
      const own = yield* fixtures.supplier();
      const usual = yield* fixtures.supplier();
      const wide = yield* fixtures.supplier();
      const stranger = yield* fixtures.supplier();
      const { materialId, supplierMaterialIds } = yield* grade([
        { supplierCode: own, bands: [[0, 99999, 90]] },
        { supplierCode: usual, bands: [[0, 99999, 100]] },
        { supplierCode: wide, bands: [[0, 99999, 110]] },
      ]);
      // A 37 5/8" x 46" sheet.
      const { woNo } = yield* job(supplierMaterialIds[own]!, 700);
      const proposed = Effect.map(proposalFor(woNo), (p) => ({
        supplier: p!.supplierCode,
        price: p!.pricePerMsf,
        byRule: p!.suppliers.filter((s) => s.byRule).map((s) => s.supplierCode as string),
        own: p!.suppliers.filter((s) => s.preferred).map((s) => s.supplierCode as string),
      }));
      expect(yield* proposed).toEqual({ supplier: own, price: 90, byRule: [], own: [own] });

      const anySize = {
        minWidth16ths: null,
        maxWidth16ths: null,
        minLength16ths: null,
        maxLength16ths: null,
        minMsf: null,
        maxMsf: null,
        customerCode: null,
      };
      const save = (
        supplierCode: string,
        sizes: {
          readonly minWidth16ths?: number;
          readonly maxWidth16ths?: number;
          readonly minLength16ths?: number;
          readonly minMsf?: number;
          readonly maxMsf?: number;
          readonly customerCode?: never;
        },
      ) =>
        rules.saveBoardSupplierRule({
          materialId,
          supplierCode: supplierCode as never,
          ...anySize,
          ...sizes,
          notes: "",
        });
      yield* save(usual, {});
      expect(yield* proposed).toEqual({ supplier: usual, price: 100, byRule: [usual], own: [own] });
      // A rule for the sheet's size goes first; one for other sizes does not apply.
      const forWide = yield* save(wide, { minWidth16ths: 602 });
      expect((yield* proposed).supplier).toBe(wide);
      yield* rules.saveBoardSupplierRule({ ...forWide, minWidth16ths: 603 });
      expect((yield* proposed).supplier).toBe(usual);

      // One for the order's MSF goes before the one for every size, and one for the job's
      // customer before them all; a rule for another customer does not apply.
      const forMsf = yield* save(wide, { maxMsf: 100_000 });
      expect((yield* proposed).supplier).toBe(wide);
      const [job1] = yield* sql<{ customerCode: string }>`
        SELECT p.customer_code AS "customerCode" FROM works_orders w
        JOIN parts p ON p.id = w.part_id WHERE w.wo_no = ${woNo}
      `.pipe(Effect.orDie);
      const stranger2 = yield* fixtures.customer();
      yield* save(own, { customerCode: stranger2 as never });
      expect((yield* proposed).supplier).toBe(wide);
      const forThem = yield* save(own, { customerCode: job1!.customerCode as never });
      expect((yield* proposed).supplier).toBe(own);
      expect(forThem.customerName).not.toBeNull();
      expect((yield* Effect.flip(save(own, { minMsf: 5, maxMsf: 5 }))).message).toContain("MSF");
      yield* rules.saveBoardSupplierRule({ ...forMsf, minMsf: 100_000, maxMsf: null });
      yield* rules.removeBoardSupplierRule({ id: forThem.id });
      expect((yield* proposed).supplier).toBe(usual);

      // One rule for a sheet, from a supplier that sells the grade.
      expect((yield* Effect.flip(save(own, {}))).message).toContain("for every size");
      expect((yield* Effect.flip(save(own, { minLength16ths: 100 }))).message).toContain(
        "some of these sheet sizes",
      );
      expect((yield* Effect.flip(save(stranger, { maxWidth16ths: 100 }))).message).toContain(
        "doesn't sell",
      );
      expect(
        (yield* Effect.flip(save(own, { minWidth16ths: 300, maxWidth16ths: 200 }))).message,
      ).toContain("smallest width");

      // A supplier that stops selling the grade is passed over, and the list says so.
      yield* sql`
        UPDATE supplier_materials SET active = false WHERE id = ${supplierMaterialIds[usual]!}
      `.pipe(Effect.orDie);
      expect((yield* proposed).supplier).toBe(own);
      const listed = (yield* rules.listBoardSupplierRules()).filter(
        (r) => r.materialId === materialId,
      );
      expect(
        listed.filter((r) => r.customerCode === null).map((r) => [r.supplierCode, r.sells]),
      ).toEqual([
        [usual, false],
        [wide, true],
        [wide, true],
      ]);
      yield* rules.removeBoardSupplierRule({ id: forWide.id });
      expect(yield* Effect.flip(rules.removeBoardSupplierRule({ id: forWide.id }))).toMatchObject({
        _tag: "NotFound",
      });
    }),
  );

  it.effect("proposes a second component's sheet apart, with its own cover", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplier = yield* fixtures.supplier();
      const { materialId, supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      // A 12 1/2" x 18 3/4" insert, two a box, 3 x 2 out: 700 boxes take 234 sheets of
      // 37 1/2" x 37 1/2" besides the box's 350.
      const second = { blank: [200, 300], out: [3, 2], pieces: 2 } as const;
      const { woNo } = yield* job(supplierMaterialIds[supplier]!, 700, { second });

      const box = yield* proposalFor(woNo, 1);
      const insert = yield* proposalFor(woNo, 2);
      expect([box!.sheetDeckle16ths, box!.sheetChop16ths, box!.numberUp, box!.sheets]).toEqual([
        602, 736, 2, 350,
      ]);
      expect([
        insert!.sheetDeckle16ths,
        insert!.sheetChop16ths,
        insert!.numberUp,
        insert!.neededSheets,
        insert!.sheets,
      ]).toEqual([600, 600, 6, 234, 234]);
      expect([insert!.blankW, insert!.blankL, insert!.grade, insert!.supplierCode]).toEqual([
        12.5,
        18.75,
        box!.grade,
        supplier,
      ]);
      expect(insert!.problem).toBeNull();
      const insertFt2 = (600 * 600) / 256 / 144;
      expect(insert!.value).toBe(boardLineValue(234, insertFt2, 100));

      // Ordering the insert's sheet covers the insert only: the box is still short in full.
      const [po] = yield* client.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: woNo, component: 2, supplierCode: supplier, quantity: 234 }],
      });
      expect(po!.lines.map((l) => [l.worksOrderNo, l.quantity])).toEqual([[woNo, 234]]);
      expect(po!.lines[0]!.partNo).toMatch(/-37\.5x37\.5$/);
      expect(po!.lines[0]!.sheetFt2).toBeCloseTo(insertFt2, 4);
      expect(po!.notes).toContain(`Board for job ${woNo}.`);
      expect(yield* proposalsOf(woNo)).toEqual([[1, 350, 0, 0]]);
      const again = yield* client
        .raiseJobBoardPurchaseOrders({
          lines: [{ worksOrderNo: woNo, component: 2, supplierCode: supplier, quantity: 234 }],
        })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");

      // Board of the box's size held for the job covers the box, not the insert.
      const boxSheet = yield* firstId(sql`
        INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths)
        VALUES (${zz("BX")}, 'board', ${materialId}, 602, 736) RETURNING id
      `);
      yield* sql`
        INSERT INTO pallets (part_id, quantity, works_order_no)
        VALUES (${boxSheet}, 350, ${woNo})
      `.pipe(Effect.orDie);
      expect(yield* proposalsOf(woNo)).toEqual([]);
      // Cancel the insert's line: it is proposed again, in full, the held box board apart.
      yield* sql`
        UPDATE purchase_order_lines SET status = 'cancelled' WHERE po_no = ${po!.poNo}
      `.pipe(Effect.orDie);
      expect(yield* proposalsOf(woNo)).toEqual([[2, 234, 0, 0]]);
    }),
  );

  it.effect(
    "proposes a laminated job's inner sleeve on its own grade, as the job sheet counts it",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(PurchasingRpcs);
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const outerSupplier = yield* fixtures.supplier();
        const sleeveSupplier = yield* fixtures.supplier();
        const outer = yield* grade([{ supplierCode: outerSupplier, bands: [[0, 99999, 100]] }]);
        const inner = yield* grade([{ supplierCode: sleeveSupplier, bands: [[0, 99999, 90]] }]);
        const sleeveSm = inner.supplierMaterialIds[sleeveSupplier]!;
        const { woNo } = yield* job(outer.supplierMaterialIds[outerSupplier]!, 700, {
          sleeve: { supplierMaterialId: sleeveSm },
        });

        // 700 boxes: 350 outer sheets (two up) and 700 sleeve sheets (one a box).
        expect(yield* proposalsOf(woNo)).toEqual([
          [1, 350, 0, 0],
          [INNER_SLEEVE_COMPONENT, 700, 0, 0],
        ]);
        const sleeve = (yield* proposalFor(woNo, INNER_SLEEVE_COMPONENT))!;
        expect(sleeve).toMatchObject({
          materialId: inner.materialId,
          supplierCode: sleeveSupplier,
          sheetDeckle16ths: 225,
          sheetChop16ths: 736,
          numberUp: 1,
          neededSheets: 700,
          pricePerMsf: 90,
          problem: null,
        });
        expect(sleeve.suppliers.map((s) => [s.supplierCode, s.preferred])).toEqual([
          [sleeveSupplier, true],
        ]);

        // The job sheet and the job's board count the same sleeve.
        const sheet = yield* production.getJobSheet({ woNo });
        expect(sheet.innerSleeve?.board).toMatchObject({
          source: "mill",
          grade: sleeve.grade,
          supplierCode: sleeveSupplier,
          sheetDeckle16ths: sleeve.sheetDeckle16ths,
          sheetChop16ths: sleeve.sheetChop16ths,
          sheetsRequired: sleeve.neededSheets,
        });

        // The outer's board does not cover the sleeve, nor the sleeve's the outer.
        yield* client.raiseJobBoardPurchaseOrders({
          lines: [{ worksOrderNo: woNo, supplierCode: outerSupplier, quantity: 350 }],
        });
        expect(yield* proposalsOf(woNo)).toEqual([[INNER_SLEEVE_COMPONENT, 700, 0, 0]]);
        const [po] = yield* client.raiseJobBoardPurchaseOrders({
          lines: [
            {
              worksOrderNo: woNo,
              component: INNER_SLEEVE_COMPONENT,
              supplierCode: sleeveSupplier,
              quantity: 700,
            },
          ],
        });
        expect(po!.supplierCode).toBe(sleeveSupplier);
        expect(po!.lines.map((l) => [l.worksOrderNo, l.quantity, l.price])).toEqual([
          [woNo, 700, 90],
        ]);
        expect(po!.lines[0]!.partNo).toMatch(/x46$/);
        expect(yield* proposalsOf(woNo)).toEqual([]);

        // An outer cut from a stock sheet: only the sleeve bought for the job is proposed.
        const onStock = yield* job(outer.supplierMaterialIds[outerSupplier]!, 100, {
          sleeve: { supplierMaterialId: sleeveSm },
        });
        const stockSheet = yield* fixtures.boardPart();
        yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${stockSheet.partId},
               supplier_material_id = NULL
        WHERE id = (SELECT p.spec_version_id FROM works_orders w JOIN parts p ON p.id = w.part_id
                    WHERE w.wo_no = ${onStock.woNo})
      `.pipe(Effect.orDie);
        expect(yield* proposalsOf(onStock.woNo)).toEqual([[INNER_SLEEVE_COMPONENT, 100, 0, 0]]);

        // A box joined from two sheets has two sleeves, bought and counted alike.
        yield* sql`
        UPDATE spec_versions SET inner_pieces = 2
        WHERE id = (SELECT p.spec_version_id FROM works_orders w JOIN parts p ON p.id = w.part_id
                    WHERE w.wo_no = ${onStock.woNo})
      `.pipe(Effect.orDie);
        expect(yield* proposalsOf(onStock.woNo)).toEqual([[INNER_SLEEVE_COMPONENT, 200, 0, 0]]);
        const two = yield* production.getJobSheet({ woNo: onStock.woNo });
        expect(two.innerSleeve).toMatchObject({ piecesPerBox: 2, board: { sheetsRequired: 200 } });

        // A sleeve with no scores to cut it to cannot be ordered until the item has them.
        const unscored = yield* job(outer.supplierMaterialIds[outerSupplier]!, 100, {
          sleeve: { supplierMaterialId: sleeveSm, scores: false },
        });
        const noSize = yield* proposalFor(unscored.woNo, INNER_SLEEVE_COMPONENT);
        expect(noSize!.problem).toContain(`Item ${unscored.specNo}'s inner sleeve has no size`);

        // A sleeve of its own size (a won quote's inner piece) is ordered at that size, scores
        // or none, and the job sheet counts the same sheet.
        yield* sql`
        UPDATE spec_versions SET inner_blank_width_16ths = 112, inner_blank_length_16ths = 640
        WHERE id = (SELECT p.spec_version_id FROM works_orders w JOIN parts p ON p.id = w.part_id
                    WHERE w.wo_no = ${unscored.woNo})
      `.pipe(Effect.orDie);
        const own = (yield* proposalFor(unscored.woNo, INNER_SLEEVE_COMPONENT))!;
        expect(own).toMatchObject({
          sheetDeckle16ths: 112,
          sheetChop16ths: 640,
          numberUp: 1,
          neededSheets: 100,
          problem: null,
        });
        const ownSheet = yield* production.getJobSheet({ woNo: unscored.woNo });
        expect(ownSheet.innerSleeve?.board).toMatchObject({
          sheetDeckle16ths: 112,
          sheetChop16ths: 640,
          sheetsRequired: 100,
        });
      }),
  );

  it.effect("shares board of one size between two components on the same sheet", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplier = yield* fixtures.supplier();
      const { supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      // A 37 5/8" x 46" sheet, the box's own, takes the second blank 2 x 1.
      const second = { blank: [301, 736], out: [2, 1], pieces: 1 } as const;
      const { woNo } = yield* job(supplierMaterialIds[supplier]!, 700, { second });
      expect(yield* proposalsOf(woNo)).toEqual([
        [1, 350, 0, 0],
        [2, 350, 0, 0],
      ]);
      // The box's sheets cover the box first; the second component is still short in full.
      yield* client.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: woNo, supplierCode: supplier, quantity: 350 }],
      });
      expect(yield* proposalsOf(woNo)).toEqual([[2, 350, 0, 0]]);
      // 500 more on order cover it with 150 to spare: within tolerance, nothing proposed.
      yield* client.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: woNo, component: 2, supplierCode: supplier, quantity: 500 }],
      });
      expect(yield* proposalsOf(woNo)).toEqual([]);
    }),
  );

  it.effect("takes free sheets of a job's own size off what it buys, and holds them for it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplier = yield* fixtures.supplier();
      const { materialId, supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      /** Free sheets of the grade, in the jobs' 37 5/8" x 46" unless given a size. */
      const leftover = (quantity: number, deckle = 602) =>
        Effect.gen(function* () {
          const partId = yield* firstId(sql`
            INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths)
            VALUES (${zz("BX")}, 'board', ${materialId}, ${deckle}, 736) RETURNING id
          `);
          yield* sql`
            INSERT INTO pallets (part_id, quantity, unit_cost, po_ref)
            VALUES (${partId}, ${quantity}, 0.6, 'ZZ-PO')
          `.pipe(Effect.orDie);
          return partId;
        });
      const lots = (partId: number) =>
        sql`
          SELECT quantity::float8 AS quantity, works_order_no AS "woNo", po_ref AS "poRef"
          FROM pallets WHERE part_id = ${partId} AND quantity > 0 ORDER BY id
        `.pipe(Effect.orDie);
      const partId = yield* leftover(450);
      yield* leftover(1000, 640);
      const first = yield* job(supplierMaterialIds[supplier]!, 700);
      const second = yield* job(supplierMaterialIds[supplier]!, 700);
      const free = (woNo: number) =>
        proposalFor(woNo).pipe(Effect.map((p) => p && [p.freeSheets, p.sheets]));

      // Each needs 350 of the 450: they cover the first job, and leave the second 100.
      expect(yield* free(first.woNo)).toEqual([350, 0]);
      expect(yield* free(second.woNo)).toEqual([100, 250]);

      expect(yield* client.holdFreeBoardForJob({ woNo: first.woNo })).toEqual({ sheets: 350 });
      expect(yield* free(first.woNo)).toBeUndefined();
      expect(yield* lots(partId)).toEqual([
        { quantity: 100, woNo: null, poRef: "ZZ-PO" },
        { quantity: 350, woNo: first.woNo, poRef: "ZZ-PO" },
      ]);
      const again = yield* client.holdFreeBoardForJob({ woNo: first.woNo }).pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "InvalidState" });

      // Raising the second job's PO for the rest holds the last 100 for it.
      const [po] = yield* client.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: second.woNo, supplierCode: supplier, quantity: 250 }],
      });
      expect(po!.lines.map((l) => l.quantity)).toEqual([250]);
      expect(yield* free(second.woNo)).toBeUndefined();
      expect((yield* lots(partId)).map((l) => l.woNo)).toEqual([second.woNo, first.woNo]);
    }),
  );

  it.effect("points out a stock sheet on hand that works out cheaper", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const supplier = yield* fixtures.supplier();
      const { materialId, supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      const { woNo } = yield* job(supplierMaterialIds[supplier]!, 700);
      // A 48" x 96" stock sheet takes the 18 5/16" x 46" blank 2 x 2 = 4 up.
      const stockPart = yield* firstId(sql`
        INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths, is_stock_board,
                           sheet_cost)
        VALUES (${zz("SB")}, 'board', ${materialId}, 768, 1536, true, 9)
        RETURNING id
      `);
      yield* sql`
        INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${stockPart}, 500, 0.5)
      `.pipe(Effect.orDie);

      const p = yield* proposalFor(woNo);
      const stock = p!.hints.find((h) => h.kind === "stock_sheet");
      expect(stock?.partId).toBe(stockPart);
      // 175 sheets at $0.50 = $87.50 against $420.67 ordered.
      expect(stock?.saving).toBe(Math.round((p!.value! - 87.5) * 100) / 100);
      expect(stock?.message).toContain("4 up");
      expect(p!.stockSheets.map((s) => [s.partId, s.onHand, s.unitCost])).toEqual([
        [stockPart, 500, 0.5],
      ]);
    }),
  );

  it.effect("suggests trim added by hand to a job it fits, first and at $0", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const lots = yield* RpcTest.makeClient(BoardLotRpcs);
      const supplier = yield* fixtures.supplier();
      const { materialId, supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      const { woNo } = yield* job(supplierMaterialIds[supplier]!, 100);
      const stockPart = yield* firstId(sql`
        INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths, is_stock_board,
                           sheet_cost)
        VALUES (${zz("SB")}, 'board', ${materialId}, 768, 1536, true, 9)
        RETURNING id
      `);
      yield* sql`
        INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${stockPart}, 500, 0.5)
      `.pipe(Effect.orDie);
      // 40" x 48" takes the 18 5/16" x 46" blank 2 up: 50 of the 80 sheets make the 100 boxes.
      const added = yield* lots.addTrimLot({
        materialId,
        width16ths: 640,
        length16ths: 768,
        quantity: 80,
        poRef: null,
        reason: "ZZ opening count",
      });
      const p = yield* proposalFor(woNo);
      expect(p!.stockSheets.map((s) => [s.partId, s.onHand, s.unitCost, s.isTrim])).toEqual([
        [added.partId, 80, 0, true],
        [stockPart, 500, 0.5, false],
      ]);
    }),
  );

  it.effect("raises one board PO per supplier for the lines the buyer confirms", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const a = yield* fixtures.supplier();
      const b = yield* fixtures.supplier();
      const outsider = yield* fixtures.supplier();
      const { supplierMaterialIds } = yield* grade([
        {
          supplierCode: a,
          bands: [
            [0, 4999, 100],
            [5000, 99999, 80],
          ],
        },
        { supplierCode: b, bands: [[0, 99999, 95]] },
      ]);
      const first = yield* job(supplierMaterialIds[a]!, 700);
      const second = yield* job(supplierMaterialIds[a]!, 1000);
      const third = yield* job(supplierMaterialIds[a]!, 400);

      const notSold = yield* client
        .raiseJobBoardPurchaseOrders({
          lines: [{ worksOrderNo: first.woNo, supplierCode: outsider, quantity: 350 }],
        })
        .pipe(Effect.flip);
      expect(notSold._tag).toBe("ValidationFailed");
      const twice = yield* client
        .raiseJobBoardPurchaseOrders({
          lines: [
            { worksOrderNo: first.woNo, supplierCode: a, quantity: 350 },
            { worksOrderNo: first.woNo, supplierCode: b, quantity: 350 },
          ],
        })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("ValidationFailed");

      // The buyer takes the price break on the first job and moves the third to supplier B.
      const orders = yield* client.raiseJobBoardPurchaseOrders({
        lines: [
          { worksOrderNo: first.woNo, supplierCode: a, quantity: 417 },
          { worksOrderNo: second.woNo, supplierCode: a, quantity: 300 },
          { worksOrderNo: third.woNo, supplierCode: b, quantity: 200, pricePerMsf: 90 },
        ],
      });
      expect(orders.map((o) => [o.supplierCode, o.type, o.category, o.lines.length])).toEqual([
        [a, "board", "raw_material", 2],
        [b, "board", "raw_material", 1],
      ]);
      expect(orders[1]!.poNo).toBe(orders[0]!.poNo + 1);
      const [l1, l2] = orders[0]!.lines;
      expect([l1!.worksOrderNo, l1!.quantity, l1!.priceBasis]).toEqual([
        first.woNo,
        417,
        "per_msf",
      ]);
      expect(l1!.sheetFt2).toBeCloseTo(SHEET_FT2, 4);
      // 417 sheets is 5,012 ft²: the $80 band.
      expect(l1!.price).toBe(80);
      expect(l1!.value).toBe(boardLineValue(417, SHEET_FT2, 80));
      expect(l2!.price).toBe(100);
      // One board part for the grade and size, not a stock sheet.
      expect(l2!.partId).toBe(l1!.partId);
      expect(l1!.partNo).toMatch(/-37\.625x46$/);
      expect(l1!.dueOn).not.toBeNull();
      expect(orders[0]!.notes).toContain(`jobs ${first.woNo}, ${second.woNo}`);
      expect(orders[0]!.notes).toContain("±10%");
      expect(orders[1]!.lines[0]!.price).toBe(90);

      const left = yield* client.listJobBoardProposals({});
      expect(left.map((p) => p.worksOrderNo)).not.toContain(first.woNo);

      // A new job of the same size reuses the board part.
      const fourth = yield* job(supplierMaterialIds[a]!, 700);
      expect((yield* proposalFor(fourth.woNo))!.boardPartId).toBe(l1!.partId);
    }),
  );

  it.effect("orders a job's sheets with the item's mill scores unless the buyer says plain", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const a = yield* fixtures.supplier();
      const { supplierMaterialIds } = yield* grade([{ supplierCode: a, bands: [[0, 99999, 90]] }]);
      /** Gives the job's item mill scores of 5 7/8", 4 3/8", 5 7/8". */
      const scored = (woNo: number) =>
        sql`
          UPDATE spec_versions v SET mill_scores_16ths = '{94,70,94}'::int[]
          FROM works_orders w JOIN parts p ON p.id = w.part_id
          WHERE w.wo_no = ${woNo} AND v.id = p.spec_version_id
        `.pipe(Effect.orDie);
      const withScores = yield* job(supplierMaterialIds[a]!, 700);
      const plain = yield* job(supplierMaterialIds[a]!, 700);
      const none = yield* job(supplierMaterialIds[a]!, 700);
      yield* scored(withScores.woNo);
      yield* scored(plain.woNo);

      expect((yield* proposalFor(withScores.woNo))!.millScores16ths).toEqual([94, 70, 94]);
      expect((yield* proposalFor(none.woNo))!.millScores16ths).toEqual([]);

      const [po] = yield* client.raiseJobBoardPurchaseOrders({
        lines: [
          { worksOrderNo: withScores.woNo, supplierCode: a, quantity: 350 },
          { worksOrderNo: plain.woNo, supplierCode: a, quantity: 350, withMillScores: false },
          { worksOrderNo: none.woNo, supplierCode: a, quantity: 350 },
        ],
      });
      const [l1, l2, l3] = po!.lines;
      expect([l1!.millScores16ths, l1!.withMillScores]).toEqual([[94, 70, 94], true]);
      expect([l2!.millScores16ths, l2!.withMillScores]).toEqual([[94, 70, 94], false]);
      expect(l3!.millScores16ths).toEqual([]);

      // Changed on the line while the PO is unprinted; a line with no scores has no choice.
      const changed = yield* client.updatePurchaseOrderLine({ id: l2!.id, withMillScores: true });
      expect(changed.withMillScores).toBe(true);
      const noScores = yield* client
        .updatePurchaseOrderLine({ id: l3!.id, withMillScores: false })
        .pipe(Effect.flip);
      expect(noScores._tag).toBe("ValidationFailed");

      // A board line added by hand for the job, on its own sheet, takes the item's scores.
      const added = yield* client.addPurchaseOrderLine({
        poNo: po!.poNo,
        line: { partId: l1!.partId!, quantity: 50, worksOrderNo: withScores.woNo },
      });
      expect([added.millScores16ths, added.withMillScores]).toEqual([[94, 70, 94], true]);
    }),
  );

  it.effect("flags a job it cannot work out the sheet for, and skips jobs with board", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplier = yield* fixtures.supplier();
      const { supplierMaterialIds } = yield* grade([
        { supplierCode: supplier, bands: [[0, 99999, 100]] },
      ]);
      const noBlank = yield* job(supplierMaterialIds[supplier]!, 700, { blank: false });
      const p = yield* proposalFor(noBlank.woNo);
      expect(p!.problem).toContain(`Item ${noBlank.specNo} has no blank size`);
      expect(p!.hints).toEqual([]);
      const refused = yield* client
        .raiseJobBoardPurchaseOrders({
          lines: [{ worksOrderNo: noBlank.woNo, supplierCode: supplier, quantity: 10 }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      // Board ordered by hand on a PO (within the supplier's tolerance of the 350 sheets the
      // job needs), or the job closed: no longer proposed.
      const ordered = yield* job(supplierMaterialIds[supplier]!, 700);
      const { partId, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplier, materialId);
      yield* client.createPurchaseOrder({
        type: "board",
        supplierCode: supplier,
        lines: [{ partId, quantity: 340, worksOrderNo: ordered.woNo }],
      });
      const closed = yield* job(supplierMaterialIds[supplier]!, 700);
      yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${closed.woNo}`.pipe(
        Effect.orDie,
      );
      const all = (yield* client.listJobBoardProposals({})).map((x) => x.worksOrderNo);
      expect(all).not.toContain(ordered.woNo);
      expect(all).not.toContain(closed.woNo);
    }),
  );

  it.effect(
    "prices a job's board from the price book linked to its supplier, once there is one",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const supplier = yield* fixtures.supplier();
        const { materialId, supplierMaterialIds } = yield* grade([
          { supplierCode: supplier, bands: [] },
        ]);
        const ect = yield* freeEct;
        yield* sql`UPDATE materials SET grade = ${`ECT ${ect} C`} WHERE id = ${materialId}`;
        const { woNo } = yield* job(supplierMaterialIds[supplier]!, 700);
        const noPrice = Effect.map(proposalFor(woNo), (p) => ({
          price: p?.suppliers.find((s) => s.supplierCode === supplier)?.bands[0]?.pricePerMsf,
          hint: p?.hints.find((h) => h.kind === "no_price")?.message,
        }));
        const unlinked = yield* noPrice;
        expect(unlinked.price).toBeUndefined();
        expect(unlinked.hint).toContain(
          "no price book is linked to it: set it on Setup › Board prices",
        );

        const book = (gradeKey: string) =>
          JSON.stringify({
            notes: "ZZ test list",
            tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
            grades: [
              {
                id: "g1",
                key: gradeKey,
                label: "ZZ grade",
                wall: "SW",
                flutes: ["C"],
                liner: "kraft",
                top: "35",
                mediums: 1,
                prices: [87],
              },
            ],
            adders: [],
            surcharges: [],
            sizeAdders: [],
            setup: [],
          });
        const code = zz("PB");
        yield* sql`
        INSERT INTO board_price_books (code, name, supplier_code, currency, effective_date, body)
        VALUES (${code}, 'ZZ mill list', ${supplier}, 'CAD', current_date,
                ${book(`ECT${ect}9`)}::jsonb)`;
        expect((yield* noPrice).hint).toContain(`its price book (${code}) doesn't sell it`);

        yield* sql`
        UPDATE board_price_books SET body = ${book(`ECT${ect}`)}::jsonb WHERE code = ${code}`;
        expect(yield* noPrice).toEqual({ price: 87, hint: undefined });
      }),
  );

  it.effect("prices a board line from the supplier's bands when no price is given", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplier = yield* fixtures.supplier();
      const { materialId, partId } = yield* fixtures.boardPart();
      const smId = yield* firstId(sql`
        INSERT INTO supplier_materials (material_id, supplier_code)
        VALUES (${materialId}, ${supplier}) RETURNING id
      `);
      yield* sql`
        INSERT INTO supplier_material_price_bands
          (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
        VALUES (${smId}, 1, 0, 999, 120), (${smId}, 2, 1000, 99999, 110)
      `.pipe(Effect.orDie);
      // 48" x 80" sheets are 26.67 ft²: 30 sheets = 800 ft², 40 sheets = 1,067 ft².
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode: supplier,
        lines: [
          { partId, quantity: 30 },
          { partId, quantity: 40 },
          { partId, quantity: 40, price: 99 },
        ],
      });
      expect(po.lines.map((l) => l.price)).toEqual([120, 110, 99]);
      const added = yield* client.addPurchaseOrderLine({
        poNo: po.poNo,
        line: { partId, quantity: 10 },
      });
      expect(added.price).toBe(120);
    }),
  );
});
