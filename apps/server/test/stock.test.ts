import { expect } from "@effect/vitest";
import { IsoDate, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { StockHandlers } from "../src/stock/handlers.ts";
import {
  as,
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

const decodeWo = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ woNo: Schema.Int })));

/** A stock job (no order line) for a part; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const rows = yield* sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.flatMap(decodeWo), Effect.orDie);
    return rows[0]!.woNo;
  });

layer(testLayer(StockHandlers))("stock RPCs", (it) => {
  it("finds board by its size however it is typed, whatever its part number says", function* () {
    const board = yield* fixtures.boardPart();
    // As imported: the size in sixteenths in the number, and none in the description.
    const partNo = `${zz("B")}-0773x1547`;
    yield* sql`UPDATE parts SET part_no = ${partNo}, description = 'ZZ sheet',
                                  deckle_16ths = 773, chop_16ths = 1547 WHERE id = ${board.partId}`;
    const found = (search: string) =>
      Effect.map(rpc.listParts({ search }), (parts) => parts.some((p) => p.partNo === partNo));
    for (const typed of [
      "48.3125 x 96.6875",
      "48.3125X96.6875",
      "48 5/16 × 96 11/16",
      "48.3125 x",
    ]) {
      expect(yield* found(typed), typed).toBe(true);
    }
    const grade = partNo.slice(0, -"-0773x1547".length);
    expect(yield* found(`${grade} 48.3125 x 96.6875`)).toBe(true);
    // A grade that reads like a size itself is still the grade.
    const sizeLike = `${zz("B")}4X7`;
    yield* fixtures.boardPart(sizeLike, 773, 1547);
    const graded = yield* rpc.listParts({ search: `${sizeLike} 48.3125 x 96.6875` });
    expect(graded.map((p) => p.partNo)).toEqual([`${sizeLike}-0773x1547`]);
    expect(yield* found("ZZNOTIT 48.3125 x 96.6875")).toBe(false);
    expect(yield* found("48.3125 x 90")).toBe(false);
    expect(yield* found("99999999999 x 1")).toBe(false);
    // A finished box by the size in its description, joined another way.
    const pad = yield* rpc.createPart({
      kind: "other",
      partNo: zz("PAD"),
      description: "ZZ pad 48x96",
    });
    const pads = yield* rpc.listParts({ search: "zz pad 48 X 96" });
    expect(pads.map((p) => p.id)).toContain(pad.id);
  });

  it("creates board parts with a derived part number and refuses bad parts", function* () {
    const { materialId } = yield* fixtures.boardPart();
    const grade = zz("G");
    const [material] = yield* sql<{ id: number }>`
        INSERT INTO materials (grade, description) VALUES (${grade}, 'Test board') RETURNING id
      `;

    const part = yield* rpc.createPart({
      kind: "board",
      materialId: material!.id,
      deckle16ths: 768,
      chop16ths: 1280,
      sheetCost: 2.5,
    });
    expect(part.partNo).toBe(`${grade}-48x80`);
    expect(part.kind).toBe("board");
    expect(part.sheetFt2).toBeCloseTo(26.6667, 3);
    expect(part.isStockBoard).toBe(true);
    expect(part.physical).toBe(0);

    yield* rpc
      .createPart({ kind: "board", materialId: material!.id, deckle16ths: 768, chop16ths: 1280 })
      .pipe(refusedAs("AlreadyExists"));

    yield* rpc
      .createPart({ kind: "finished", partNo: zz("P") })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc.createPart({ kind: "board", materialId }).pipe(refusedAs("ValidationFailed"));

    yield* rpc
      .createPart({ kind: "board", materialId: 999_999_999, deckle16ths: 16, chop16ths: 16 })
      .pipe(refusedAs("NotFound"));

    const otherNo = zz("O");
    const other = yield* rpc.createPart({ kind: "other", partNo: otherNo, unitCode: "EAC" });
    expect(other.partNo).toBe(otherNo);
    yield* rpc
      .createPart({ kind: "other", partNo: zz("O"), unitCode: "ZZNOPE" })
      .pipe(refusedAs("UnknownReference"));

    const updated = yield* rpc.updatePart({ id: other.id, minStock: 50, description: "Glue" });
    expect(updated.minStock).toBe(50);
    expect(updated.description).toBe("Glue");

    const listed = yield* rpc.listParts({ search: otherNo });
    expect(listed.map((p) => p.id)).toEqual([other.id]);
  });

  it("adjusts stock with a reason and keeps the audit", function* () {
    const { partId } = yield* fixtures.boardPart();

    yield* rpc
      .adjustStock({ confirmSharedStock: true, partId, quantityDelta: 10, reasonText: "  " })
      .pipe(refusedAs("ValidationFailed"));

    const pallet = yield* rpc.adjustStock({
      confirmSharedStock: true,
      partId,
      quantityDelta: 400,
      reasonText: "found",
    });
    expect(pallet.quantity).toBe(400);
    expect(pallet.unitCost).toBe(3.22); // the part's sheet cost
    expect(pallet.worksOrderNo).toBeNull();

    yield* rpc
      .adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: -10,
        reasonText: "damaged",
      })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc
      .adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: -401,
        palletId: pallet.id,
        reasonText: "damaged",
      })
      .pipe(refusedAs("InsufficientStock"));

    const after = yield* rpc.adjustStock({
      confirmSharedStock: true,
      partId,
      quantityDelta: -150,
      palletId: pallet.id,
      reasonText: "damaged",
    });
    expect(after.quantity).toBe(250);
    const added = yield* rpc.adjustStock({
      confirmSharedStock: true,
      partId,
      quantityDelta: 50,
      palletId: pallet.id,
      reasonText: "recount",
    });
    expect(added.quantity).toBe(300);

    const second = yield* rpc.adjustStock({
      confirmSharedStock: true,
      partId,
      quantityDelta: 100,
      unitCost: 4,
      reasonText: "new pallet",
    });
    const part = yield* rpc.getPart({ id: partId });
    expect(part.physical).toBe(400);
    expect(part.free).toBe(400);
    expect(part.pallets.map((p) => p.id)).toEqual([pallet.id, second.id]);

    const movements = yield* rpc.listStockMovements({ partId });
    expect(movements.map((m) => m.quantityDelta)).toEqual([100, 50, -150, 400]);
    expect(movements[0]!.stockAfter).toBe(400);
    expect(movements[2]!.reasonText).toBe("damaged");
    expect(movements.every((m) => m.type === "adjustment")).toBe(true);

    const valuation = yield* rpc.stockValuation({ partId });
    expect(valuation.lines).toHaveLength(1);
    expect(valuation.lines[0]!.quantity).toBe(400);
    expect(valuation.lines[0]!.value).toBeCloseTo(300 * 3.22 + 100 * 4, 2);

    const twoDaysAgo = Schema.decodeSync(IsoDate)(
      new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
    );
    const before = yield* rpc.stockValuation({ partId, asAt: twoDaysAgo });
    expect(before).toMatchObject({ asAt: twoDaysAgo, totalValue: 0 });
    expect(before.lines).toHaveLength(0);
    // Without a date it values to the database's today.
    const [today] = yield* sql<{ today: string }>`SELECT current_date::text AS today`;
    expect(valuation.asAt).toBe(today!.today);
  });

  it("allocates pallets and transfers only free stock", function* () {
    const { partId } = yield* fixtures.boardPart();
    const { partId: toPartId } = yield* fixtures.boardPart();
    const woNo = yield* worksOrder(partId);
    const pallet = yield* rpc.adjustStock({
      confirmSharedStock: true,
      partId,
      quantityDelta: 200,
      reasonText: "count",
    });

    const allocated = yield* rpc.allocatePallet({ palletId: pallet.id, worksOrderNo: woNo });
    expect(allocated.worksOrderNo).toBe(woNo);
    const part = yield* rpc.getPart({ id: partId });
    expect(part.allocated).toBe(200);
    expect(part.free).toBe(0);
    const free = yield* rpc.listPallets({ partId, freeOnly: true });
    expect(free).toHaveLength(0);

    yield* rpc
      .transferStock({ palletId: pallet.id, quantity: 50, toPartId })
      .pipe(refusedAs("InvalidState"));

    yield* rpc.allocatePallet({ palletId: pallet.id, worksOrderNo: 1 }).pipe(refusedAs("NotFound"));

    yield* rpc.allocatePallet({ palletId: pallet.id, worksOrderNo: null });
    const moved = yield* rpc.transferStock({ palletId: pallet.id, quantity: 50, toPartId });
    expect(moved.from.quantity).toBe(150);
    expect(moved.to.quantity).toBe(50);
    expect(moved.to.partId).toBe(toPartId);
    expect(moved.to.unitCost).toBe(pallet.unitCost);

    const out = yield* rpc.listStockMovements({ partId, type: "transfer_out" });
    expect(out[0]!.quantityDelta).toBe(-50);
    const into = yield* rpc.listStockMovements({ partId: toPartId });
    expect(into[0]!.type).toBe("transfer_in");
    expect(into[0]!.reference).toContain("FROM");

    const other = yield* rpc.createPart({ kind: "other", partNo: zz("O") });
    yield* rpc
      .transferStock({ palletId: pallet.id, quantity: 1, toPartId: other.id })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("lists parts below their minimum", function* () {
    const part = yield* rpc.createPart({ kind: "other", partNo: zz("M"), minStock: 100 });
    const below = yield* rpc.minimumStockList({ kind: "other" });
    const line = below.find((l) => l.partId === part.id);
    expect(line?.shortfall).toBe(100);
  });
  it("blanks costs for staff without costs.view and keeps them on a patch", function* () {
    const partNo = zz("C");
    const part = yield* rpc.createPart({ kind: "other", partNo, sheetCost: 1.25 });
    const pallet = yield* rpc.adjustStock({
      confirmSharedStock: true,
      partId: part.id,
      quantityDelta: 100,
      reasonText: "count",
    });
    expect(pallet.unitCost).toBe(1.25);

    const readonly = asRoles(["readonly"]);
    const [listed] = yield* rpc.listParts({ search: partNo }).pipe(readonly);
    expect(listed?.sheetCost).toBeNull();
    const detail = yield* rpc.getPart({ id: part.id }).pipe(readonly);
    expect(detail.sheetCost).toBeNull();
    expect(detail.physical).toBe(100);
    expect(detail.pallets.map((p) => p.unitCost)).toEqual([null]);
    const pallets = yield* rpc.listPallets({ partId: part.id }).pipe(readonly);
    expect(pallets.map((p) => p.unitCost)).toEqual([null]);
    const moves = yield* rpc.listStockMovements({ partId: part.id }).pipe(readonly);
    expect(moves.map((m) => m.unitCost)).toEqual([null]);
    yield* rpc.minimumStockList({}).pipe(readonly);
    yield* rpc
      .stockValuation({ partId: part.id })
      .pipe(readonly, refusedAs("Forbidden", { permission: "costs.view" }));

    const purchasing = asRoles(["purchasing"]);
    const seen = yield* rpc.getPart({ id: part.id }).pipe(purchasing);
    expect(seen.sheetCost).toBe(1.25);
    expect(seen.pallets.map((p) => p.unitCost)).toEqual([1.25]);
    const [move] = yield* rpc.listStockMovements({ partId: part.id }).pipe(purchasing);
    expect(move?.unitCost).toBe(1.25);

    // Production edits parts without seeing costs; leaving the cost out keeps it.
    const production = asRoles(["production"]);
    const patched = yield* rpc.updatePart({ id: part.id, minStock: 20 }).pipe(production);
    expect(patched.minStock).toBe(20);
    expect(patched.sheetCost).toBeNull();
    const kept = yield* rpc.getPart({ id: part.id });
    expect(kept.sheetCost).toBe(1.25);
  });

  it("refuses writes to view-only staff and adjustments to stock.edit alone", function* () {
    const part = yield* rpc.createPart({ kind: "other", partNo: zz("W") });

    yield* rpc
      .createPart({ kind: "other", partNo: zz("W") })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "stock.edit" }));

    yield* rpc
      .adjustStock({
        confirmSharedStock: true,
        partId: part.id,
        quantityDelta: 5,
        reasonText: "count",
      })
      .pipe(
        as(
          new StaffUser({
            ...testUser,
            roles: ["readonly"],
            permissions: ["stock.view", "stock.edit"],
          }),
        ),
        refusedAs("Forbidden", { permission: "stock.adjust" }),
      );

    const added = yield* rpc
      .adjustStock({
        confirmSharedStock: true,
        partId: part.id,
        quantityDelta: 5,
        reasonText: "count",
      })
      .pipe(asRoles(["purchasing"]));
    expect(added.quantity).toBe(5);
  });
});
