import { expect, layer } from "@effect/vitest";
import { IsoDate, StaffUser, StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { StockHandlers } from "../src/stock/handlers.ts";
import { as, asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

const decodeWo = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ woNo: Schema.Int })));

/** A stock job (no order line) for a part; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS "woNo"
    `.pipe(Effect.flatMap(decodeWo), Effect.orDie);
    return rows[0]!.woNo;
  });

layer(testLayer(StockHandlers))("stock RPCs", (it) => {
  it.effect("finds board by its size however it is typed, whatever its part number says", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const sql = yield* SqlClient.SqlClient;
      const board = yield* fixtures.boardPart();
      // As imported: the size in sixteenths in the number, and none in the description.
      const partNo = `${zz("B")}-0773x1547`;
      yield* sql`UPDATE parts SET part_no = ${partNo}, description = 'ZZ sheet',
                                  deckle_16ths = 773, chop_16ths = 1547 WHERE id = ${board.partId}`;
      const found = (search: string) =>
        Effect.map(client.listParts({ search }), (parts) => parts.some((p) => p.partNo === partNo));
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
      const graded = yield* client.listParts({ search: `${sizeLike} 48.3125 x 96.6875` });
      expect(graded.map((p) => p.partNo)).toEqual([`${sizeLike}-0773x1547`]);
      expect(yield* found("ZZNOTIT 48.3125 x 96.6875")).toBe(false);
      expect(yield* found("48.3125 x 90")).toBe(false);
      expect(yield* found("99999999999 x 1")).toBe(false);
      // A finished box by the size in its description, joined another way.
      const pad = yield* client.createPart({
        kind: "other",
        partNo: zz("PAD"),
        description: "ZZ pad 48x96",
      });
      const pads = yield* client.listParts({ search: "zz pad 48 X 96" });
      expect(pads.map((p) => p.id)).toContain(pad.id);
    }),
  );

  it.effect("creates board parts with a derived part number and refuses bad parts", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const { materialId } = yield* fixtures.boardPart();
      const grade = zz("G");
      const sql = yield* SqlClient.SqlClient;
      const [material] = yield* sql<{ id: number }>`
        INSERT INTO materials (grade, description) VALUES (${grade}, 'Test board') RETURNING id
      `.pipe(Effect.orDie);

      const part = yield* client.createPart({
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

      const duplicate = yield* client
        .createPart({ kind: "board", materialId: material!.id, deckle16ths: 768, chop16ths: 1280 })
        .pipe(Effect.flip);
      expect(duplicate._tag).toBe("AlreadyExists");

      const finished = yield* client
        .createPart({ kind: "finished", partNo: zz("P") })
        .pipe(Effect.flip);
      expect(finished._tag).toBe("ValidationFailed");

      const noSize = yield* client.createPart({ kind: "board", materialId }).pipe(Effect.flip);
      expect(noSize._tag).toBe("ValidationFailed");

      const noMaterial = yield* client
        .createPart({ kind: "board", materialId: 999_999_999, deckle16ths: 16, chop16ths: 16 })
        .pipe(Effect.flip);
      expect(noMaterial._tag).toBe("NotFound");

      const otherNo = zz("O");
      const other = yield* client.createPart({ kind: "other", partNo: otherNo, unitCode: "EAC" });
      expect(other.partNo).toBe(otherNo);
      const badUnit = yield* client
        .createPart({ kind: "other", partNo: zz("O"), unitCode: "ZZNOPE" })
        .pipe(Effect.flip);
      expect(badUnit._tag).toBe("UnknownReference");

      const updated = yield* client.updatePart({ id: other.id, minStock: 50, description: "Glue" });
      expect(updated.minStock).toBe(50);
      expect(updated.description).toBe("Glue");

      const listed = yield* client.listParts({ search: otherNo });
      expect(listed.map((p) => p.id)).toEqual([other.id]);
    }),
  );

  it.effect("adjusts stock with a reason and keeps the audit", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const { partId } = yield* fixtures.boardPart();

      const noReason = yield* client
        .adjustStock({ confirmSharedStock: true, partId, quantityDelta: 10, reasonText: "  " })
        .pipe(Effect.flip);
      expect(noReason._tag).toBe("ValidationFailed");

      const pallet = yield* client.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: 400,
        reasonText: "found",
      });
      expect(pallet.quantity).toBe(400);
      expect(pallet.unitCost).toBe(3.22); // the part's sheet cost
      expect(pallet.worksOrderNo).toBeNull();

      const noPallet = yield* client
        .adjustStock({
          confirmSharedStock: true,
          partId,
          quantityDelta: -10,
          reasonText: "damaged",
        })
        .pipe(Effect.flip);
      expect(noPallet._tag).toBe("ValidationFailed");

      const tooMuch = yield* client
        .adjustStock({
          confirmSharedStock: true,
          partId,
          quantityDelta: -401,
          palletId: pallet.id,
          reasonText: "damaged",
        })
        .pipe(Effect.flip);
      expect(tooMuch._tag).toBe("InsufficientStock");

      const after = yield* client.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: -150,
        palletId: pallet.id,
        reasonText: "damaged",
      });
      expect(after.quantity).toBe(250);
      const added = yield* client.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: 50,
        palletId: pallet.id,
        reasonText: "recount",
      });
      expect(added.quantity).toBe(300);

      const second = yield* client.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: 100,
        unitCost: 4,
        reasonText: "new pallet",
      });
      const part = yield* client.getPart({ id: partId });
      expect(part.physical).toBe(400);
      expect(part.free).toBe(400);
      expect(part.pallets.map((p) => p.id)).toEqual([pallet.id, second.id]);

      const movements = yield* client.listStockMovements({ partId });
      expect(movements.map((m) => m.quantityDelta)).toEqual([100, 50, -150, 400]);
      expect(movements[0]!.stockAfter).toBe(400);
      expect(movements[2]!.reasonText).toBe("damaged");
      expect(movements.every((m) => m.type === "adjustment")).toBe(true);

      const valuation = yield* client.stockValuation({ partId });
      expect(valuation.lines).toHaveLength(1);
      expect(valuation.lines[0]!.quantity).toBe(400);
      expect(valuation.lines[0]!.value).toBeCloseTo(300 * 3.22 + 100 * 4, 2);

      const twoDaysAgo = Schema.decodeSync(IsoDate)(
        new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
      );
      const before = yield* client.stockValuation({ partId, asAt: twoDaysAgo });
      expect(before).toMatchObject({ asAt: twoDaysAgo, totalValue: 0 });
      expect(before.lines).toHaveLength(0);
      // Without a date it values to the database's today.
      const sql = yield* SqlClient.SqlClient;
      const [today] = yield* sql<{ today: string }>`SELECT current_date::text AS today`;
      expect(valuation.asAt).toBe(today!.today);
    }),
  );

  it.effect("allocates pallets and transfers only free stock", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const { partId } = yield* fixtures.boardPart();
      const { partId: toPartId } = yield* fixtures.boardPart();
      const woNo = yield* worksOrder(partId);
      const pallet = yield* client.adjustStock({
        confirmSharedStock: true,
        partId,
        quantityDelta: 200,
        reasonText: "count",
      });

      const allocated = yield* client.allocatePallet({ palletId: pallet.id, worksOrderNo: woNo });
      expect(allocated.worksOrderNo).toBe(woNo);
      const part = yield* client.getPart({ id: partId });
      expect(part.allocated).toBe(200);
      expect(part.free).toBe(0);
      const free = yield* client.listPallets({ partId, freeOnly: true });
      expect(free).toHaveLength(0);

      const refused = yield* client
        .transferStock({ palletId: pallet.id, quantity: 50, toPartId })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      const missingJob = yield* client
        .allocatePallet({ palletId: pallet.id, worksOrderNo: 1 })
        .pipe(Effect.flip);
      expect(missingJob._tag).toBe("NotFound");

      yield* client.allocatePallet({ palletId: pallet.id, worksOrderNo: null });
      const moved = yield* client.transferStock({ palletId: pallet.id, quantity: 50, toPartId });
      expect(moved.from.quantity).toBe(150);
      expect(moved.to.quantity).toBe(50);
      expect(moved.to.partId).toBe(toPartId);
      expect(moved.to.unitCost).toBe(pallet.unitCost);

      const out = yield* client.listStockMovements({ partId, type: "transfer_out" });
      expect(out[0]!.quantityDelta).toBe(-50);
      const into = yield* client.listStockMovements({ partId: toPartId });
      expect(into[0]!.type).toBe("transfer_in");
      expect(into[0]!.reference).toContain("FROM");

      const other = yield* client.createPart({ kind: "other", partNo: zz("O") });
      const wrongKind = yield* client
        .transferStock({ palletId: pallet.id, quantity: 1, toPartId: other.id })
        .pipe(Effect.flip);
      expect(wrongKind._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("lists parts below their minimum", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const part = yield* client.createPart({ kind: "other", partNo: zz("M"), minStock: 100 });
      const below = yield* client.minimumStockList({ kind: "other" });
      const line = below.find((l) => l.partId === part.id);
      expect(line?.shortfall).toBe(100);
    }),
  );
  it.effect("blanks costs for staff without costs.view and keeps them on a patch", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const partNo = zz("C");
      const part = yield* client.createPart({ kind: "other", partNo, sheetCost: 1.25 });
      const pallet = yield* client.adjustStock({
        confirmSharedStock: true,
        partId: part.id,
        quantityDelta: 100,
        reasonText: "count",
      });
      expect(pallet.unitCost).toBe(1.25);

      const readonly = asRoles(["readonly"]);
      const [listed] = yield* client.listParts({ search: partNo }).pipe(readonly);
      expect(listed?.sheetCost).toBeNull();
      const detail = yield* client.getPart({ id: part.id }).pipe(readonly);
      expect(detail.sheetCost).toBeNull();
      expect(detail.physical).toBe(100);
      expect(detail.pallets.map((p) => p.unitCost)).toEqual([null]);
      const pallets = yield* client.listPallets({ partId: part.id }).pipe(readonly);
      expect(pallets.map((p) => p.unitCost)).toEqual([null]);
      const moves = yield* client.listStockMovements({ partId: part.id }).pipe(readonly);
      expect(moves.map((m) => m.unitCost)).toEqual([null]);
      yield* client.minimumStockList({}).pipe(readonly);
      const valuation = yield* client
        .stockValuation({ partId: part.id })
        .pipe(readonly, Effect.flip);
      expect(valuation).toMatchObject({ _tag: "Forbidden", permission: "costs.view" });

      const purchasing = asRoles(["purchasing"]);
      const seen = yield* client.getPart({ id: part.id }).pipe(purchasing);
      expect(seen.sheetCost).toBe(1.25);
      expect(seen.pallets.map((p) => p.unitCost)).toEqual([1.25]);
      const [move] = yield* client.listStockMovements({ partId: part.id }).pipe(purchasing);
      expect(move?.unitCost).toBe(1.25);

      // Production edits parts without seeing costs; leaving the cost out keeps it.
      const production = asRoles(["production"]);
      const patched = yield* client.updatePart({ id: part.id, minStock: 20 }).pipe(production);
      expect(patched.minStock).toBe(20);
      expect(patched.sheetCost).toBeNull();
      const kept = yield* client.getPart({ id: part.id });
      expect(kept.sheetCost).toBe(1.25);
    }),
  );

  it.effect("refuses writes to view-only staff and adjustments to stock.edit alone", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(StockRpcs);
      const part = yield* client.createPart({ kind: "other", partNo: zz("W") });

      const create = yield* client
        .createPart({ kind: "other", partNo: zz("W") })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(create).toMatchObject({ _tag: "Forbidden", permission: "stock.edit" });

      const adjust = yield* client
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
          Effect.flip,
        );
      expect(adjust).toMatchObject({ _tag: "Forbidden", permission: "stock.adjust" });

      const added = yield* client
        .adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: 5,
          reasonText: "count",
        })
        .pipe(asRoles(["purchasing"]));
      expect(added.quantity).toBe(5);
    }),
  );
});
