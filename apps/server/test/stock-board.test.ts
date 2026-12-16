import { expect, layer } from "@effect/vitest";
import {
  EstimatingRpcs,
  QueueRpcs,
  StockBoardRpcs,
  stockBoardLevel,
  stockBoardReorderSheets,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { StockBoardHandlers } from "../src/purchasing/stockBoardHandlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const TestLive = testLayer(Layer.mergeAll(StockBoardHandlers, QueueHandlers, EstimatingHandlers));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * A 48" x 80" stock sheet (26.667 ft²) of a made-up grade with a minimum of 100 sheets, 50 on
 * hand of which 20 are held for a job, and two suppliers: ZZ…A at $100/MSF and ZZ…B at $90/MSF.
 */
const belowMinSheet = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* fixtures.referenceCode("location", "WHSE");
  const { materialId, partId } = yield* fixtures.boardPart(zz("G"));
  yield* sql`UPDATE parts SET min_stock = 100 WHERE id = ${partId}`.pipe(Effect.orDie);
  const supplierA = yield* fixtures.supplier();
  const supplierB = yield* fixtures.supplier();
  for (const [supplier, price] of [
    [supplierA, 100],
    [supplierB, 90],
  ] as const) {
    const id = yield* fixtures.supplies(supplier, materialId);
    yield* sql`
      INSERT INTO supplier_material_price_bands
        (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
      VALUES (${id}, 1, 0, 999999, ${price})
    `.pipe(Effect.orDie);
  }
  // A job to hold 20 of the sheets.
  const customer = yield* fixtures.customer();
  const { specVersionId } = yield* fixtures.spec(customer);
  const finished = yield* fixtures.finishedPart(specVersionId, customer);
  const woNo = yield* firstId(sql`
    INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
    VALUES (next_number('sales_order'), ${finished}, 100, current_date + 14)
    RETURNING wo_no AS id
  `);
  yield* sql`
    INSERT INTO pallets (part_id, quantity, works_order_no)
    VALUES (${partId}, 30, NULL), (${partId}, 20, ${woNo})
  `.pipe(Effect.orDie);
  return { materialId, partId, supplierA, supplierB };
});

const lineOf = (partId: number) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(StockBoardRpcs);
    const lines = yield* client.listStockBoard({});
    return lines.find((l) => l.partId === partId);
  });

layer(TestLive)("board stock", (it) => {
  it("is below its minimum when free sheets plus sheets on order are under it", () => {
    expect(stockBoardLevel({ available: 99, minStock: 100, reorderLevel: 0 })).toBe("below_min");
    expect(stockBoardLevel({ available: 100, minStock: 100, reorderLevel: 0 })).toBe("ok");
    expect(stockBoardLevel({ available: 150, minStock: 100, reorderLevel: 150 })).toBe("reorder");
    expect(stockBoardLevel({ available: 0, minStock: 0, reorderLevel: 0 })).toBe("ok");
    // Back up to the higher of the minimum and the re-order level.
    expect(stockBoardReorderSheets({ available: 30, minStock: 100, reorderLevel: 0 })).toBe(70);
    expect(stockBoardReorderSheets({ available: 30, minStock: 100, reorderLevel: 150 })).toBe(120);
    expect(stockBoardReorderSheets({ available: 150, minStock: 100, reorderLevel: 150 })).toBe(1);
    expect(stockBoardReorderSheets({ available: 200, minStock: 100, reorderLevel: 150 })).toBe(0);
  });

  it.effect("lists a stock sheet's figures against its minimum, with priced suppliers", () =>
    Effect.gen(function* () {
      const { partId, supplierB } = yield* belowMinSheet;
      const line = yield* lineOf(partId);
      expect(line).toMatchObject({
        width16ths: 768,
        length16ths: 1280,
        onHand: 50,
        allocated: 20,
        onOrder: 0,
        available: 30,
        minStock: 100,
        level: "below_min",
        reorderSheets: 70,
        // Never ordered: the cheapest supplier for the 70 sheets.
        supplierCode: supplierB,
      });
      const b = line!.suppliers.find((s) => s.supplierCode === supplierB);
      // 70 sheets of 26.667 ft² = 1.867 MSF at $90.
      expect(b?.value).toBeCloseTo(168, 2);
    }),
  );

  it.effect("hides costs and supplier prices from staff without costs.view", () =>
    Effect.gen(function* () {
      const { partId } = yield* belowMinSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const lines = yield* client.listStockBoard({}).pipe(asRoles(["shopfloor"]));
      const line = lines.find((l) => l.partId === partId);
      expect(line?.level).toBe("below_min");
      expect(line?.sheetCost).toBeNull();
      expect(line?.suppliers).toEqual([]);
    }),
  );

  it.effect("raises a board PO for the stock and counts it as on order", () =>
    Effect.gen(function* () {
      const { partId, supplierA } = yield* belowMinSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const [po, ...more] = yield* client.raiseStockBoardPurchaseOrders({
        lines: [{ partId, supplierCode: supplierA, quantity: 70 }],
      });
      expect(more).toEqual([]);
      expect(po).toMatchObject({ type: "board", supplierCode: supplierA });
      expect(po!.lines).toHaveLength(1);
      expect(po!.lines[0]).toMatchObject({
        partId,
        quantity: 70,
        price: 100,
        priceBasis: "per_msf",
        worksOrderNo: null,
      });
      const line = yield* lineOf(partId);
      expect(line).toMatchObject({ onOrder: 70, available: 100, level: "ok", reorderSheets: 0 });
      // Ordered from A last: A is proposed next time, even though B is cheaper.
      expect(line?.supplierCode).toBe(supplierA);
    }),
  );

  it.effect("refuses job board, and a supplier that does not sell the grade", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { partId, supplierA } = yield* belowMinSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const stranger = yield* fixtures.supplier();
      const wrongSupplier = yield* client
        .raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode: stranger, quantity: 10 }],
        })
        .pipe(Effect.flip);
      expect(wrongSupplier._tag).toBe("ValidationFailed");

      yield* sql`UPDATE parts SET is_stock_board = false WHERE id = ${partId}`.pipe(Effect.orDie);
      const jobBoard = yield* client
        .raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode: supplierA, quantity: 10 }],
        })
        .pipe(Effect.flip);
      expect(jobBoard._tag).toBe("InvalidState");
    }),
  );

  it.effect("counts stock board below its minimum on the purchasing queue", () =>
    rolledBack(
      Effect.gen(function* () {
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        const today = new Date().toISOString().slice(0, 10) as never;
        const before = (yield* queues.workQueues({ asOf: today })).stockBoardToReorder!;
        const { partId, supplierA } = yield* belowMinSheet;
        expect((yield* queues.workQueues({ asOf: today })).stockBoardToReorder).toBe(before + 1);
        const client = yield* RpcTest.makeClient(StockBoardRpcs);
        yield* client.raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode: supplierA, quantity: 70 }],
        });
        expect((yield* queues.workQueues({ asOf: today })).stockBoardToReorder).toBe(before);
      }),
    ),
  );
});

layer(TestLive)("board grade tests", (it) => {
  it.effect("reads a new grade's test from its name, and keeps one typed in", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(EstimatingRpcs);
      const tag = zz("").slice(2, 7);
      const ect = yield* client.createMaterial({ grade: `ECT 44 C ${tag}` });
      expect(ect).toMatchObject({ ect: 44, burstLbs: null });
      const burst = yield* client.createMaterial({ grade: `200# C ${tag}` });
      expect(burst).toMatchObject({ ect: null, burstLbs: 200 });
      const typed = yield* client.createMaterial({ grade: `ZZ KRAFT ${tag}`, ect: 29 });
      expect(typed).toMatchObject({ ect: 29, burstLbs: null });
      const changed = yield* client.updateMaterial({ id: typed.id, ect: null, burstLbs: 125 });
      expect(changed).toMatchObject({ ect: null, burstLbs: 125 });
    }),
  );

  it.effect("adds rl-erp's standard grades in a flute, leaving existing ones alone", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // A made-up single flute, so the grade names are new.
      const flute = "ZQ";
      yield* sql`INSERT INTO flutes (code) VALUES (${flute}) ON CONFLICT (code) DO NOTHING`;
      yield* sql`DELETE FROM materials WHERE flute_code = ${flute}
                 AND NOT EXISTS (SELECT 1 FROM supplier_materials sm WHERE sm.material_id = materials.id)
                 AND NOT EXISTS (SELECT 1 FROM parts p WHERE p.material_id = materials.id)`.pipe(
        Effect.orDie,
      );
      const client = yield* RpcTest.makeClient(EstimatingRpcs);
      // Two letters make double wall: ZQ is double wall, so ECT 51 is one of its tests.
      const added = yield* client.addStandardMaterials({
        fluteCode: flute,
        keys: ["ECT51", "275#"],
      });
      expect(added.map((m) => [m.grade, m.ect, m.burstLbs, m.boardType])).toEqual([
        [`ECT 51 ${flute}`, 51, null, "double"],
        [`275# ${flute}`, null, 275, "double"],
      ]);
      const again = yield* client.addStandardMaterials({ fluteCode: flute, keys: ["ECT51"] });
      expect(again).toEqual([]);
      const wrongWall = yield* client
        .addStandardMaterials({ fluteCode: flute, keys: ["ECT20"] })
        .pipe(Effect.flip);
      expect(wrongWall._tag).toBe("ValidationFailed");
    }),
  );
});
