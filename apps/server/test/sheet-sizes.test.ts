import { expect, layer } from "@effect/vitest";
import {
  checkSheet,
  ProductionRpcs,
  PurchasingRpcs,
  SheetSizeRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SheetSizeHandlers } from "../src/sheet-sizes/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Die-cut sheet sizes (Trello card 101): Setup > Supplier sheet limits, the item's die size and
 * order sheet, and the order sheets Board to order and the job sheet count. Supplier limits
 * are company-wide, so tests that change them run `rolledBack`. Suppliers are made up (ZZ).
 */

const TestLive = testLayer(
  Layer.mergeAll(SheetSizeHandlers, SpecHandlers, PurchasingHandlers, ProductionHandlers),
);

/** Inches to sixteenths. */
const s = (inches: number) => Math.round(inches * 16);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** The card's five board suppliers as made-up ZZ suppliers A–E, with their limits (inches). */
const CARD_LIMITS = [
  ["A", 7, 22.5, 109, 200],
  ["B", 13, 30, 96, 200],
  ["C", 11, 31.5, 80, 120],
  ["D", 11, 22, 110, 200],
  ["E", 6, 19.5, 104, 200],
] as const;

const fiveSuppliers = Effect.gen(function* () {
  const rpc = yield* RpcTest.makeClient(SheetSizeRpcs);
  const codes: Record<string, string> = {};
  for (const [letter, minW, minL, maxW, maxL] of CARD_LIMITS) {
    const code = yield* fixtures.supplier(zz(`SUP${letter}`));
    codes[letter] = code;
    yield* rpc.saveSupplierSheetLimit({
      supplierCode: code,
      minWidth16ths: s(minW),
      minLength16ths: s(minL),
      maxWidth16ths: s(maxW),
      maxLength16ths: s(maxL),
    });
  }
  return { rpc, codes };
});

layer(TestLive)("die-cut sheet sizes", (it) => {
  it.effect("starts with a 40 x 48 target and a 1in die trim", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(SheetSizeRpcs);
      const setup = yield* rpc.getSheetSizeSetup();
      expect([setup.targetWidth16ths, setup.targetLength16ths, setup.dieTrim16ths]).toEqual([
        640, 768, 16,
      ]);
    }),
  );

  it.effect("checks a 19 x 23.5 sheet against the limits, and a change in Setup clears B", () =>
    rolledBack(
      Effect.gen(function* () {
        const { rpc, codes } = yield* fiveSuppliers;
        const setup = yield* rpc.getSheetSizeSetup();
        const ours = setup.limits.filter((l) => Object.values(codes).includes(l.supplierCode));
        expect(ours).toHaveLength(5);
        // Records who changed it.
        expect(ours[0]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

        const sheet = { width16ths: s(19), length16ths: s(23.5) };
        const check = checkSheet(sheet, ours, codes.B!);
        expect(check.chosen?.misses).toEqual([{ side: "length", bound: "min", limit16ths: s(30) }]);
        expect(check.cannotMake.map((l) => l.supplierCode).toSorted()).toEqual(
          [codes.B!, codes.C!].toSorted(),
        );
        expect(check.canMake.map((l) => l.supplierCode).toSorted()).toEqual(
          [codes.A!, codes.D!, codes.E!].toSorted(),
        );
        // The 38 x 47 order sheet is fine for all five.
        expect(
          checkSheet({ width16ths: s(38), length16ths: s(47) }, ours, null).canMake,
        ).toHaveLength(5);

        // B's minimum length drops from 30 to 23 in Setup: no warning, no developer.
        const changed = yield* rpc.saveSupplierSheetLimit({
          supplierCode: codes.B!,
          minWidth16ths: s(13),
          minLength16ths: s(23),
          maxWidth16ths: s(96),
          maxLength16ths: s(200),
        });
        expect(checkSheet(sheet, changed.limits, codes.B!).chosen?.misses).toEqual([]);

        // A supplier comes off.
        const removed = yield* rpc.removeSupplierSheetLimit({ supplierCode: codes.E! });
        expect(removed.limits.some((l) => l.supplierCode === codes.E)).toBe(false);
        const gone = yield* rpc
          .removeSupplierSheetLimit({ supplierCode: codes.E! })
          .pipe(Effect.flip);
        expect(gone._tag).toBe("NotFound");
      }),
    ),
  );

  it.effect("refuses a minimum over the maximum, and a supplier that does not exist", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(SheetSizeRpcs);
      const code = yield* fixtures.supplier();
      const over = yield* rpc
        .saveSupplierSheetLimit({
          supplierCode: code,
          minWidth16ths: s(50),
          minLength16ths: 0,
          maxWidth16ths: s(40),
          maxLength16ths: s(100),
        })
        .pipe(Effect.flip);
      expect(over._tag).toBe("ValidationFailed");
      const unknown = yield* rpc
        .saveSupplierSheetLimit({
          supplierCode: zz("NO"),
          minWidth16ths: 0,
          minLength16ths: 0,
          maxWidth16ths: s(40),
          maxLength16ths: s(100),
        })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("UnknownReference");
    }),
  );

  it.effect("changes the target order sheet and the starting die trim", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(SheetSizeRpcs);
        const saved = yield* rpc.saveSheetSizeSettings({
          targetWidth16ths: s(48),
          targetLength16ths: s(40),
          dieTrim16ths: s(0.5),
        });
        expect([saved.targetWidth16ths, saved.targetLength16ths, saved.dieTrim16ths]).toEqual([
          768, 640, 8,
        ]);
      }),
    ),
  );

  it.effect("keeps an item's die-cut type, die size and order sheet; a die size is whole", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(SpecRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      const before = yield* rpc.getSpec({ specNo: spec.specNo });
      // An item saved before the card orders its sheet as it is.
      expect([before.orderAcross, before.orderAlong, before.dieCutType]).toEqual([1, 1, null]);

      const saved = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        dieCut: true,
        dieCutType: "partial",
        dieWidth16ths: s(18),
        dieLength16ths: s(22.5),
        trimDeckle16ths: 0,
        trimChop16ths: s(1),
        sheetDeckle16ths: s(18),
        sheetChop16ths: s(23.5),
        orderAcross: 2,
        orderAlong: 2,
        orderTrimWidth16ths: s(0.5),
      });
      expect(saved).toMatchObject({
        dieCutType: "partial",
        dieWidth16ths: 288,
        dieLength16ths: 360,
        trimDeckle16ths: 0,
        trimChop16ths: 16,
        orderAcross: 2,
        orderAlong: 2,
        orderTrimWidth16ths: 8,
        orderTrimLength16ths: 0,
      });

      const half = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, dieLength16ths: 0 })
        .pipe(Effect.flip);
      expect(half).toMatchObject({
        _tag: "ValidationFailed",
        message: "A die size has both a width and a length, or neither",
      });

      // Not die cut: no die-cut type.
      const plain = yield* rpc.updateSpecVersion({ specNo: spec.specNo, dieCut: false });
      expect(plain.dieCutType).toBeNull();
    }),
  );

  it.effect("orders 625 sheets of 38 x 47 for 10,000 on a nested 4-up die, 2 x 2 a sheet", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const supplierCode = yield* fixtures.supplier();
      const materialId = yield* firstId(sql`
        INSERT INTO materials (grade, flute_code, description)
        VALUES (${`${zz("G")} ECT 32 C`}, NULL, 'ZZ test board') RETURNING id
      `);
      const supplierMaterialId = yield* firstId(sql`
        INSERT INTO supplier_materials (material_id, supplier_code)
        VALUES (${materialId}, ${supplierCode}) RETURNING id
      `);
      yield* sql`
        INSERT INTO supplier_material_price_bands
          (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
        VALUES (${supplierMaterialId}, 1, 0, 999999, 100)
      `.pipe(Effect.orDie);
      const customerCode = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      // A nested 4-up die, 18 x 22.5: not the 8 x 10 blank times the number up.
      yield* sql`
        UPDATE spec_versions
        SET supplier_material_id = ${supplierMaterialId}, die_cut = true, die_cut_type = 'full',
            blank_width_16ths = ${s(8)}, blank_length_16ths = ${s(10)},
            number_out_deckle = 2, number_out_chop = 2,
            die_width_16ths = ${s(18)}, die_length_16ths = ${s(22.5)},
            trim_deckle_16ths = 16, trim_chop_16ths = 16,
            sheet_deckle_16ths = ${s(19)}, sheet_chop_16ths = ${s(23.5)},
            order_across = 2, order_along = 2
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const woNo = yield* firstId(sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${partId}, 10000, current_date + 14)
        RETURNING wo_no AS id
      `);

      // Board to order: the order sheet, 625 of them.
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const proposal = (yield* purchasing.listJobBoardProposals({})).find(
        (p) => p.worksOrderNo === woNo && p.component === 1,
      );
      expect(proposal).toBeDefined();
      expect([proposal!.sheetDeckle16ths, proposal!.sheetChop16ths]).toEqual([s(38), s(47)]);
      expect(proposal!.sheets).toBe(625);
      // 4 up on each of 4 press sheets.
      expect(proposal!.numberUp).toBe(16);

      // The job sheet: 2,500 press sheets of 19 x 23.5, from 625 order sheets of 38 x 47.
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const sheet = yield* production.getJobSheet({ woNo });
      expect(sheet.board).toMatchObject({
        sheetDeckle16ths: s(19),
        sheetChop16ths: s(23.5),
        numberUp: 4,
        sheetsRequired: 2500,
        orderSheet: {
          sheetDeckle16ths: s(38),
          sheetChop16ths: s(47),
          across: 2,
          along: 2,
          sheets: 625,
        },
      });
    }),
  );
});
