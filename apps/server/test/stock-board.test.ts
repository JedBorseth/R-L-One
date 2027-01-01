import { expect, layer } from "@effect/vitest";
import {
  EstimatingRpcs,
  QueueRpcs,
  StockBoardRpcs,
  StockReportRpcs,
  StockRpcs,
  stockBoardLevel,
  stockBoardReorderSheets,
  stockBoardSheetsForMsf,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import {
  HAS_SECOND_COMPONENT,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
} from "../src/production/pieces.ts";
import { StockBoardHandlers } from "../src/purchasing/stockBoardHandlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, freeEct, inSnapshot, rolledBack, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    StockBoardHandlers,
    StockHandlers,
    StockReportHandlers,
    QueueHandlers,
    EstimatingHandlers,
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
    // Open jobs need more than there is: due whatever its minimum.
    expect(stockBoardLevel({ available: -1, minStock: 0, reorderLevel: 0 })).toBe("below_min");
    // Back up to the higher of the minimum and the re-order level.
    expect(stockBoardReorderSheets({ available: 30, minStock: 100, reorderLevel: 150 })).toBe(120);
    expect(stockBoardReorderSheets({ available: 150, minStock: 100, reorderLevel: 150 })).toBe(1);
    expect(stockBoardReorderSheets({ available: 200, minStock: 100, reorderLevel: 150 })).toBe(0);
  });

  it.effect("lists a stock sheet's figures against its minimum, with priced suppliers", () =>
    Effect.gen(function* () {
      const { materialId, partId, supplierA, supplierB } = yield* belowMinSheet;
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

      // The grade's preferred supplier (Setup > Board grades) goes before the cheapest.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO board_supplier_rules (material_id, supplier_code, max_length_16ths)
        VALUES (${materialId}, ${supplierA}, 1280)
      `;
      const ruled = yield* lineOf(partId);
      expect(ruled!.supplierCode).toBe(supplierA);
      expect(ruled!.suppliers.filter((s) => s.byRule).map((s) => s.supplierCode)).toEqual([
        supplierA,
      ]);
    }),
  );

  it.effect("is short of a sheet open jobs need more of, on every screen, and can be bought", () =>
    inSnapshot(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const reports = yield* RpcTest.makeClient(StockReportRpcs);
        const boards = yield* RpcTest.makeClient(StockBoardRpcs);
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        const today = new Date().toISOString().slice(0, 10) as never;
        const toReorder = queues
          .workQueues({ asOf: today })
          .pipe(Effect.map((q) => q.stockBoardToReorder));
        const before = (yield* toReorder)!;
        // 434 free sheets, no minimum: nothing to buy until jobs want them.
        const { materialId, partId } = yield* fixtures.boardPart(zz("G"));
        const supplierCode = yield* fixtures.supplier();
        yield* fixtures.supplies(supplierCode, materialId);
        yield* sql`INSERT INTO pallets (part_id, quantity) VALUES (${partId}, 434)`;
        expect(yield* lineOf(partId)).toMatchObject({ available: 434, level: "ok", shortFor: [] });
        expect(yield* toReorder).toBe(before);

        const customer = yield* fixtures.customer();
        const { specVersionId } = yield* fixtures.spec(customer);
        yield* sql`
          UPDATE spec_versions SET stock_board_part_id = ${partId} WHERE id = ${specVersionId}
        `;
        const finished = yield* fixtures.finishedPart(specVersionId, customer);
        const jobs: Array<number> = [];
        for (const quantity of [221, 525]) {
          jobs.push(
            yield* firstId(sql`
              INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
              VALUES (next_number('sales_order'), ${finished}, ${quantity}, current_date + 14)
              RETURNING wo_no AS id
            `),
          );
        }
        const short = { onHand: 434, onOrder: 0, required: 746, available: -312 };
        const line = yield* lineOf(partId);
        expect(line).toMatchObject({
          ...short,
          level: "below_min",
          reorderSheets: 312,
          shortFor: [
            { woNo: jobs[0], sheets: 221 },
            { woNo: jobs[1], sheets: 525 },
          ],
        });
        const report = (yield* reports.materialStockList({ kind: "board" })).find(
          (l) => l.partId === partId,
        );
        expect(report).toMatchObject({ physical: 434, required: 746, available: -312 });
        expect(yield* toReorder).toBe(before + 1);

        // A custom size jobs are cut from is on the same list while they are short of it, and is
        // bought there; covered, it is off it, and refused.
        yield* sql`UPDATE parts SET is_stock_board = false WHERE id = ${partId}`;
        expect(yield* lineOf(partId)).toMatchObject({ ...short, isStockBoard: false });
        expect(yield* toReorder).toBe(before + 1);
        const order = {
          lines: [{ partId, supplierCode, quantity: 312, pricePerMsf: 80 }],
        };
        yield* boards.raiseStockBoardPurchaseOrders(order);
        expect(yield* lineOf(partId)).toBeUndefined();
        expect(yield* toReorder).toBe(before);
        const again = yield* boards.raiseStockBoardPurchaseOrders(order).pipe(Effect.flip);
        expect(again._tag).toBe("InvalidState");
      }),
    ),
  );

  it.effect("shows a custom sheet jobs have bought for them as Board to order does", () =>
    inSnapshot(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const reports = yield* RpcTest.makeClient(StockReportRpcs);
        const boards = yield* RpcTest.makeClient(StockBoardRpcs);
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        const today = new Date().toISOString().slice(0, 10) as never;
        const toReorder = queues
          .workQueues({ asOf: today })
          .pipe(Effect.map((q) => q.stockBoardToReorder));
        const before = (yield* toReorder)!;
        const { materialId, partId } = yield* fixtures.boardPart(zz("G"), 293, 736);
        yield* sql`UPDATE parts SET is_stock_board = false WHERE id = ${partId}`;
        const supplierCode = yield* fixtures.supplier();
        const supplierMaterialId = yield* fixtures.supplies(supplierCode, materialId);
        const customer = yield* fixtures.customer();
        const { specVersionId } = yield* fixtures.spec(customer);
        yield* sql`
          UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
          WHERE id = ${specVersionId}
        `;
        const finished = yield* fixtures.finishedPart(specVersionId, customer);
        const woNo = yield* firstId(sql`
          INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
          VALUES (next_number('sales_order'), ${finished}, 1000, current_date + 14)
          RETURNING wo_no AS id
        `);
        /** The size on both: Board inventory with custom sheets, and the list on Board to order. */
        const both = Effect.gen(function* () {
          const line = (yield* boards.listStockBoard({ includeJobBoard: true })).find(
            (l) => l.partId === partId,
          )!;
          const listed = (yield* reports.materialStockList({ kind: "board", show: "all" })).find(
            (l) => l.partId === partId,
          )!;
          expect([line.onHand, line.onOrder, line.required, line.available]).toEqual([
            listed.physical - listed.setAside,
            listed.onOrder,
            listed.required,
            listed.available,
          ]);
          return line;
        });
        const short = yield* both;
        // Bought for its job on Board to order, so it is no stock size to re-order.
        expect(short).toMatchObject({
          required: 1000,
          available: -1000,
          toBuyForJobs: 1000,
          shortFor: [],
          level: "ok",
          reorderSheets: 0,
        });
        expect(yield* lineOf(partId)).toBeUndefined();
        expect(yield* toReorder).toBe(before);
        const refused = yield* boards
          .raiseStockBoardPurchaseOrders({
            lines: [{ partId, supplierCode, quantity: 1000, pricePerMsf: 80 }],
          })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");

        // 400 in for the job and 50 left over from another: the same on both again.
        yield* sql`
          INSERT INTO pallets (part_id, quantity, works_order_no)
          VALUES (${partId}, 400, ${woNo}), (${partId}, 50, NULL)
        `;
        expect(yield* both).toMatchObject({ onHand: 450, required: 1000, available: -550 });
      }),
    ),
  );

  it.effect("lists the board a two-piece item's second sheet needs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const reports = yield* RpcTest.makeClient(StockReportRpcs);
      const boards = yield* RpcTest.makeClient(StockBoardRpcs);
      const grade = zz("TP");
      const first = yield* fixtures.boardPart(grade, 768, 1280);
      const sheet = (deckle: number, chop: number) =>
        sql<{ id: number }>`
          INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths,
                             is_stock_board, min_stock)
          VALUES (${zz("S2")}, 'board', ${first.materialId}, ${deckle}, ${chop}, true, 50)
          RETURNING id
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]!.id),
        );
      const second = yield* sheet(600, 900);
      // The same sheet turned round, and the same size in another grade, are other boards.
      const turned = yield* sheet(900, 600);
      const otherGrade = yield* fixtures.boardPart(zz("OG"), 600, 900);

      const customer = yield* fixtures.customer();
      /** An open job for 1,000 of an item cut from the first board, 2 out. */
      const job = (blank2: readonly [number, number], out2: readonly [number, number]) =>
        Effect.gen(function* () {
          const { specVersionId } = yield* fixtures.spec(customer);
          yield* sql`
            UPDATE spec_versions
            SET stock_board_part_id = ${first.partId}, number_out_chop = 2,
                blank2_width_16ths = ${blank2[0]}, blank2_length_16ths = ${blank2[1]},
                number_out_deckle2 = ${out2[0]}, number_out_chop2 = ${out2[1]}
            WHERE id = ${specVersionId}
          `.pipe(Effect.orDie);
          const partId = yield* fixtures.finishedPart(specVersionId, customer);
          yield* sql`
            INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
            VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
          `.pipe(Effect.orDie);
        });
      yield* job([200, 450], [3, 2]); // second sheet 600 x 900, 6 out: 167 sheets
      yield* job([600, 900], [1, 1]); // the same sheet, 1 out: 1,000 sheets
      yield* job([768, 1280], [1, 1]); // cut from the first board too: 1,000 more of it
      yield* job([0, 0], [1, 1]); // one piece

      const expected = new Map([
        [first.partId, 4 * 500 + 1000],
        [second, 167 + 1000],
        [turned, 0],
        [otherGrade.partId, 0],
      ]);
      const required = (lines: ReadonlyArray<{ partId: number; required: number }>) =>
        new Map(lines.filter((l) => expected.has(l.partId)).map((l) => [l.partId, l.required]));
      const byPart = (a: readonly [number, number], b: readonly [number, number]) => a[0] - b[0];
      const all = required(yield* reports.materialStockList({ show: "all", kind: "board" }));
      expect([...all].sort(byPart)).toEqual([...expected].sort(byPart));
      const listed = required(yield* boards.listStockBoard({}));
      expect([...listed].sort(byPart)).toEqual([...expected].sort(byPart));
      const minimum = yield* stock.minimumStockList({ mode: "availableLessOrders" });
      expect(minimum.find((l) => l.partId === second)).toMatchObject({
        required: 1167,
        shortfall: 1217,
      });
    }),
  );

  // Postgres uses an expression index only while the query's expressions match it.
  it.effect("finds a second sheet by its index", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* Effect.gen(function* () {
        yield* sql`SET LOCAL enable_seqscan = off`;
        return yield* sql<Record<string, string>>`
          EXPLAIN SELECT v.id FROM spec_versions v
          WHERE ${sql.literal(HAS_SECOND_COMPONENT)}
            AND ${sql.literal(SECOND_SHEET_DECKLE)} = 600
            AND ${sql.literal(SECOND_SHEET_CHOP)} = 900
        `;
      }).pipe(sql.withTransaction, Effect.orDie);
      expect(plan.map((r) => r["QUERY PLAN"]).join("\n")).toContain(
        "spec_versions_second_sheet_idx",
      );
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
    inSnapshot(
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

/**
 * A 48" x 80" stock sheet (26.667 ft²) of a plain grade no other test uses ("ECT n C"), 70
 * sheets short of its minimum, sold by a ZZ mill with no price bands of its own, whose made-up
 * price book lists the grade at $200/MSF under 10 MSF and $180/MSF from there.
 */
const bookPricedSheet = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ect = yield* freeEct;
  const { materialId, partId } = yield* fixtures.boardPart(`ECT ${ect} C`);
  yield* sql`UPDATE parts SET min_stock = 70 WHERE id = ${partId}`.pipe(Effect.orDie);
  const mill = yield* fixtures.supplier();
  yield* fixtures.supplies(mill, materialId);
  const bookCode = zz("PB");
  const body = {
    notes: "ZZ test list",
    tiers: [
      { key: "t1", label: "0–10 MSF", minMsf: 0 },
      { key: "t2", label: "10+ MSF", minMsf: 10 },
    ],
    grades: [
      {
        id: "g1",
        key: `ECT${ect}`,
        label: `ZZ ${ect}`,
        wall: "SW",
        flutes: ["C"],
        liner: "kraft",
        top: "35",
        mediums: 1,
        prices: [200, 180],
      },
    ],
    adders: [],
    surcharges: [],
    sizeAdders: [],
    setup: [],
  };
  yield* sql`
    INSERT INTO board_price_books (code, name, supplier_code, currency, body)
    VALUES (${bookCode}, ${`ZZ Board ${bookCode}`}, ${mill}, 'CAD', ${JSON.stringify(body)}::jsonb)
  `.pipe(Effect.orDie);
  return { materialId, partId, mill, bookCode };
});

layer(TestLive)("stock sheet re-order: MSF, price and standard order", (it) => {
  it("turns MSF into sheets, rounded up to whole sheets or bundles", () => {
    // 26.667 ft² a sheet: 1 MSF is 37.5 sheets, so 38.
    expect(stockBoardSheetsForMsf(1, 26.6667)).toBe(38);
    expect(stockBoardSheetsForMsf(1, 26.6667, 25)).toBe(50);
    // Exactly 40 sheets' worth stays 40.
    expect(stockBoardSheetsForMsf(1.066668, 26.6667)).toBe(40);
    expect(stockBoardSheetsForMsf(0, 26.6667)).toBe(0);
  });

  // Rolled back: an active price book is seen by every quote on this shared database.
  it.effect("prices a supplier with no price bands from its linked price book", () =>
    rolledBack(
      Effect.gen(function* () {
        const { partId, mill, bookCode } = yield* bookPricedSheet;
        const line = yield* lineOf(partId);
        expect(line?.supplierCode).toBe(mill);
        const option = line!.suppliers.find((s) => s.supplierCode === mill);
        expect(option).toMatchObject({ priceBook: bookCode, pricePerMsf: 200 });
        // One band per tier of the book.
        expect(option?.bands.map((b) => [b.fromFt2, b.pricePerMsf])).toEqual([
          [0, 200],
          [10000, 180],
        ]);
        // 70 sheets of 26.667 ft² = 1.867 MSF at $200.
        expect(option?.value).toBeCloseTo(373.33, 2);

        // The review and the PO price from it too, and see the next break.
        const client = yield* RpcTest.makeClient(StockBoardRpcs);
        const review = yield* client.reviewStockBoardOrder({
          lines: [{ partId, supplierCode: mill, quantity: 400 }],
        });
        expect(review.lines[0]).toMatchObject({ pricePerMsf: 180 });
        const [po] = yield* client.raiseStockBoardPurchaseOrders({
          lines: [{ partId, supplierCode: mill, quantity: 70 }],
        });
        expect(po!.lines[0]).toMatchObject({ quantity: 70, price: 200, priceBasis: "per_msf" });
      }),
    ),
  );

  it.effect("has no price when the supplier has no bands and no price book", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { materialId, partId } = yield* fixtures.boardPart(zz("G"));
      yield* sql`UPDATE parts SET min_stock = 10 WHERE id = ${partId}`.pipe(Effect.orDie);
      const mill = yield* fixtures.supplier();
      yield* fixtures.supplies(mill, materialId);
      const line = yield* lineOf(partId);
      const option = line!.suppliers.find((s) => s.supplierCode === mill);
      expect(option).toMatchObject({ pricePerMsf: null, value: null });
      expect(option?.priceBook).toBeUndefined();
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const review = yield* client.reviewStockBoardOrder({
        lines: [{ partId, supplierCode: mill, quantity: 10 }],
      });
      expect(review.lines[0]?.notes.join(" ")).toContain("no price on file");

      // Once bought at a price, the next order takes the last one paid, unless one is typed.
      const order = { partId, supplierCode: mill, quantity: 5 };
      const unpriced = yield* client
        .raiseStockBoardPurchaseOrders({ lines: [order] })
        .pipe(Effect.flip);
      expect(unpriced._tag).toBe("ValidationFailed");
      const [first] = yield* client.raiseStockBoardPurchaseOrders({
        lines: [{ ...order, pricePerMsf: 92 }],
      });
      const paid = (yield* lineOf(partId))!.suppliers.find((s) => s.supplierCode === mill);
      expect(paid?.lastPaid).toMatchObject({ pricePerMsf: 92, poNo: first!.poNo });
      const again = yield* client.reviewStockBoardOrder({ lines: [order] });
      expect(again.lines[0]?.pricePerMsf).toBe(92);
      expect(again.lines[0]?.notes.join(" ")).toContain("the last price paid is used: $92.00");
      const [second] = yield* client.raiseStockBoardPurchaseOrders({ lines: [order] });
      expect(second!.lines[0]!.price).toBe(92);
    }),
  );

  it.effect("keeps a size's standard order: sheets and a supplier that sells the grade", () =>
    Effect.gen(function* () {
      const { partId, supplierA } = yield* belowMinSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const saved = yield* client.setStockBoardSettings({
        partId,
        standardOrderSheets: 500,
        standardOrderSupplierCode: supplierA,
      });
      expect(saved).toMatchObject({
        standardOrderSheets: 500,
        standardOrderSupplierCode: supplierA,
        // The other settings stay as they were.
        minStock: 100,
      });

      const stranger = yield* fixtures.supplier();
      const refused = yield* client
        .setStockBoardSettings({ partId, standardOrderSupplierCode: stranger })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");

      const cleared = yield* client.setStockBoardSettings({
        partId,
        standardOrderSheets: null,
        standardOrderSupplierCode: null,
      });
      expect(cleared).toMatchObject({ standardOrderSheets: null, standardOrderSupplierCode: null });
    }),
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
