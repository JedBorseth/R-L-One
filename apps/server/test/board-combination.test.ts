import { expect, layer } from "@effect/vitest";
import {
  type BoardCombination,
  BoardCombination as BoardCombinationSchema,
  BoardDecisionRpcs,
  combinationText,
  EstimatingRpcs,
  emptyBoardCombination,
  ProductionRpcs,
  PurchasingRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { BoardDecisionHandlers } from "../src/purchasing/boardDecisionHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * A board's linerboard combination (BoardCombination.ts): set on a board grade, or on an item
 * for a special board, and carried to every board PO raised for the item, whichever way it is
 * raised (Board to order, a board decision, or by hand).
 */

const TestLive = testLayer(
  Layer.mergeAll(
    EstimatingHandlers,
    SpecHandlers,
    PurchasingHandlers,
    BoardDecisionHandlers,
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

const gradeCombination: BoardCombination = {
  wall: "single",
  plies: [
    { weightLbs: 42, paper: "kraft", flute: null },
    { weightLbs: 26, paper: null, flute: "c" },
    { weightLbs: 42, paper: "kraft", flute: null },
  ],
  note: "",
};

const itemCombination: BoardCombination = {
  wall: "double",
  plies: [
    { weightLbs: 56, paper: "white", flute: null },
    { weightLbs: 23, paper: "semi_chem", flute: "B" },
    { weightLbs: 35, paper: "kraft", flute: null },
    { weightLbs: 23, paper: "semi_chem", flute: "C" },
    { weightLbs: 56, paper: "wet_strength", flute: null },
  ],
  note: "Board combo based on sample",
};

/**
 * A grade (with the combination given) one supplier sells at $100/MSF, and an open job of 700
 * for an item on it: blank 18 5/16" x 46", two out across a 37 5/8" x 46" sheet.
 */
const setup = (combination: BoardCombination | null, own?: BoardCombination) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const estimating = yield* RpcTest.makeClient(EstimatingRpcs);
    const supplier = yield* fixtures.supplier();
    const material = yield* estimating.createMaterial({
      grade: `${zz("G")} ECT 44 C`,
      boardCombination: combination,
    });
    const supplierMaterialId = yield* firstId(sql`
      INSERT INTO supplier_materials (material_id, supplier_code)
      VALUES (${material.id}, ${supplier}) RETURNING id
    `);
    yield* sql`
      INSERT INTO supplier_material_price_bands
        (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
      VALUES (${supplierMaterialId}, 1, 0, 99999, 100)
    `.pipe(Effect.orDie);
    const customerCode = yield* fixtures.customer();
    const { specVersionId, specNo } = yield* fixtures.spec(customerCode, {
      status: own === undefined ? "approved" : "pending",
    });
    yield* sql`
      UPDATE spec_versions
      SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
          trim_deckle_16ths = 16, blank_width_16ths = 293
      WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    if (own !== undefined) {
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      yield* specs.updateSpecVersion({ specNo: specNo as never, boardCombination: own });
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${specVersionId}`.pipe(
        Effect.orDie,
      );
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const woNo = yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 700, current_date + 14)
      RETURNING wo_no AS id
    `);
    return { supplier, material, specNo, woNo };
  });

layer(TestLive)("linerboard combinations", (it) => {
  it("writes a combination on one line, outside liner first", () => {
    expect(combinationText(gradeCombination)).toBe(
      "42 lb kraft / 26 lb medium, c flute / 42 lb kraft",
    );
    expect(combinationText(itemCombination)).toBe(
      "56 lb white / 23 lb semi-chem medium, B flute / 35 lb kraft / 23 lb semi-chem medium, C flute / 56 lb wet-strength · Board combo based on sample",
    );
    expect(combinationText({ ...emptyBoardCombination("double"), note: "56-23-56 BC" })).toBe(
      "56-23-56 BC",
    );
  });

  it.effect("keeps a grade's combination, cleaned, and clears a blank one", () =>
    Effect.gen(function* () {
      const estimating = yield* RpcTest.makeClient(EstimatingRpcs);
      const material = yield* estimating.createMaterial({
        grade: `${zz("G")} ECT 32 C`,
        boardCombination: gradeCombination,
      });
      // The flute is upper-cased as it is stored.
      expect(material.boardCombination?.plies[1]?.flute).toBe("C");
      // Double wall has five plies, and only a medium has a flute.
      const valid = Schema.is(BoardCombinationSchema);
      expect(valid({ ...gradeCombination, wall: "double" })).toBe(false);
      expect(
        valid({
          ...gradeCombination,
          plies: [{ weightLbs: 42, paper: null, flute: "C" }, ...gradeCombination.plies.slice(1)],
        }),
      ).toBe(false);
      expect(valid(gradeCombination)).toBe(true);
      const cleared = yield* estimating.updateMaterial({
        id: material.id,
        boardCombination: emptyBoardCombination("single"),
      });
      expect(cleared.boardCombination).toBeNull();
      const listed = yield* estimating.listMaterials({ search: material.grade });
      expect(listed[0]?.boardCombination).toBeNull();
    }),
  );

  it.effect(
    "shows an item the grade's combination, and carries its own to new versions and copies",
    () =>
      Effect.gen(function* () {
        const specs = yield* RpcTest.makeClient(SpecRpcs);
        const s = yield* setup(gradeCombination);
        const before = yield* specs.getSpec({ specNo: s.specNo as never });
        expect(before.boardCombination).toBeNull();
        expect(before.gradeBoardCombination?.plies[0]?.weightLbs).toBe(42);
        // Ordered: the item's own combination goes on a new version, as any design change does.
        const ordered = yield* specs
          .updateSpecVersion({ specNo: s.specNo as never, boardCombination: itemCombination })
          .pipe(Effect.flip);
        expect(ordered._tag).toBe("InvalidState");

        const raised = yield* specs.raiseSpecVersion({
          specNo: s.specNo as never,
          versionReason: "Customer change",
        });
        expect(raised.versionNo).toBe(2);
        expect(raised.boardCombination).toBeNull();
        const own = yield* specs.updateSpecVersion({
          specNo: s.specNo as never,
          boardCombination: itemCombination,
        });
        expect(own.boardCombination).toEqual(itemCombination);
        const third = yield* specs.raiseSpecVersion({
          specNo: s.specNo as never,
          versionReason: "Reprint",
        });
        expect(third.boardCombination).toEqual(itemCombination);
        const copy = yield* specs.cloneSpec({ specNo: s.specNo as never });
        expect(copy.boardCombination).toEqual(itemCombination);
      }),
  );

  it.effect("prints the item's own combination on the job sheet, else the grade's", () =>
    Effect.gen(function* () {
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const plain = yield* setup(gradeCombination);
      const own = yield* setup(gradeCombination, itemCombination);
      const gradeSheet = yield* production.getJobSheet({ woNo: plain.woNo });
      expect(gradeSheet.board?.boardCombination?.wall).toBe("single");
      const ownSheet = yield* production.getJobSheet({ woNo: own.woNo });
      expect(ownSheet.board?.boardCombination).toEqual(itemCombination);
    }),
  );

  it.effect("prints the grade's combination on a board PO from Board to order", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const s = yield* setup(gradeCombination);
      const [order] = yield* purchasing.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: s.woNo, supplierCode: s.supplier, quantity: 350 }],
      });
      expect(order!.lines[0]!.boardCombination?.plies[1]?.flute).toBe("C");
      const read = yield* purchasing.getPurchaseOrder({ poNo: order!.poNo });
      expect(read.lines[0]!.boardCombination?.plies[0]?.weightLbs).toBe(42);
    }),
  );

  it.effect("prints the item's own combination on a board PO from a board decision", () =>
    Effect.gen(function* () {
      const decisions = yield* RpcTest.makeClient(BoardDecisionRpcs);
      const s = yield* setup(gradeCombination, itemCombination);
      const sent = yield* decisions.sendForBoardDecision({ woNo: s.woNo });
      yield* decisions.decideBoardSourcing({
        id: sent.id,
        choice: "order",
        supplierCode: s.supplier,
        sheets: 360,
      });
      const { purchaseOrder } = yield* decisions.processBoardDecision({ id: sent.id });
      expect(purchaseOrder!.lines[0]!.boardCombination).toEqual(itemCombination);
    }),
  );

  it.effect("prints it on a board PO raised by hand, for a job or for stock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const s = yield* setup(gradeCombination, itemCombination);
      const sheetId = yield* firstId(sql`
        INSERT INTO parts (part_no, kind, description, material_id, deckle_16ths, chop_16ths)
        VALUES (${zz("B")}, 'board', 'Test sheet', ${s.material.id}, 602, 736)
        RETURNING id
      `);
      const po = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode: s.supplier,
        lines: [
          { partId: sheetId, quantity: 100, price: 100, worksOrderNo: s.woNo },
          { partId: sheetId, quantity: 50, price: 100 },
        ],
      });
      // For the job: the item's own. For stock: the grade's.
      expect(po.lines.map((l) => l.boardCombination?.wall ?? null)).toEqual(["double", "single"]);
      const sundry = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode: s.supplier,
        lines: [{ description: "Tape", quantity: 1, price: 1 }],
      });
      expect(sundry.lines[0]!.boardCombination).toBeNull();
    }),
  );
});
