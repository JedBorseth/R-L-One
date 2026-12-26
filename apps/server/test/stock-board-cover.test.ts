import { expect, layer } from "@effect/vitest";
import {
  boardTier,
  coverSettings,
  PurchasingRpcs,
  roundUpToMultiple,
  StockBoardRpcs,
  sheetsPerWeek,
  suggestedLevels,
  suggestedOrderSheets,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { StockBoardHandlers } from "../src/purchasing/stockBoardHandlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const TestLive = testLayer(Layer.mergeAll(StockBoardHandlers, PurchasingHandlers));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * A 48" x 80" stock sheet (26.667 ft²) with 30 sheets free, used 20 a week over the last 13
 * weeks (130 issued a week ago, 130 six weeks ago), 520 more thirty weeks ago, and an issue 60
 * weeks ago so the history is longer than a year. Supplier ZZ…A sells it at $100/MSF under
 * 5,000 ft² and $90/MSF from there, with a 7-day lead time and a $50 small-order premium.
 */
const usedSheet = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* fixtures.referenceCode("location", "WHSE");
  const { materialId, partId } = yield* fixtures.boardPart(zz("G"));
  const supplier = yield* fixtures.supplier();
  yield* sql`
    UPDATE suppliers SET board_lead_days = 7, board_small_order_premium = 50
    WHERE code = ${supplier}
  `.pipe(Effect.orDie);
  const smId = yield* fixtures.supplies(supplier, materialId);
  yield* sql`
    INSERT INTO supplier_material_price_bands
      (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
    VALUES (${smId}, 1, 0, 4999, 100), (${smId}, 2, 5000, 999999, 90)
  `.pipe(Effect.orDie);
  const customer = yield* fixtures.customer();
  const { specVersionId } = yield* fixtures.spec(customer);
  const finished = yield* fixtures.finishedPart(specVersionId, customer);
  const woNo = yield* firstId(sql`
    INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
    VALUES (next_number('sales_order'), ${finished}, 100, current_date + 14)
    RETURNING wo_no AS id
  `);
  const palletId = yield* firstId(sql`
    INSERT INTO pallets (part_id, quantity, works_order_no) VALUES (${partId}, 30, NULL)
    RETURNING id
  `);
  for (const [weeksAgo, quantity] of [
    [1, 130],
    [6, 130],
    [30, 520],
    [60, 999],
  ] as const) {
    yield* sql`
      INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity, issued_at)
      VALUES (${woNo}, ${palletId}, ${partId}, ${quantity}, now() - ${`${weeksAgo} weeks`}::interval)
    `.pipe(Effect.orDie);
  }
  return { materialId, partId, supplier };
});

layer(TestLive)("re-ordering stock sheets from usage", (it) => {
  it("works out usage, cover, suggestions and price tiers", () => {
    // Over a window longer than the history, usage is averaged over the history.
    expect(sheetsPerWeek(260, 13, 52)).toBe(20);
    expect(sheetsPerWeek(260, 13, 2)).toBe(130);
    expect(roundUpToMultiple(70.2, null)).toBe(71);
    expect(roundUpToMultiple(70, 25)).toBe(75);
    const settings = coverSettings(
      { ownCoverWeeks: null, ownMaxCoverWeeks: 10 },
      { leadDays: 14, coverWeeks: 3, maxCoverWeeks: null },
      0,
    );
    expect(settings).toEqual({ leadDays: 14, coverWeeks: 3, maxCoverWeeks: 10 });
    // 20 a week over 2 + 3 weeks = 100, less 30 available.
    expect(
      suggestedOrderSheets({ weeklySheets: 20, available: 30, settings, orderMultiple: null }),
    ).toBe(70);
    expect(
      suggestedOrderSheets({ weeklySheets: 20, available: 130, settings, orderMultiple: null }),
    ).toBe(0);
    expect(
      suggestedOrderSheets({ weeklySheets: 0, available: 0, settings, orderMultiple: null }),
    ).toBeNull();
    expect(suggestedLevels(20, settings)).toEqual({ minStock: 60, reorderLevel: 100 });
    const bands = [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 9999, pricePerMsf: 90 },
      { fromFt2: 10000, toFt2: 999999, pricePerMsf: 85 },
    ];
    expect(boardTier(bands, 2000)).toMatchObject({
      index: 1,
      count: 3,
      next: { fromFt2: 5000, pricePerMsf: 90 },
    });
    expect(boardTier(bands, 12000)).toMatchObject({ index: 3, next: null });
  });

  it.effect("lists usage, weeks of cover and suggestions with each size", () =>
    Effect.gen(function* () {
      const { partId, supplier } = yield* usedSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const lines = yield* client.listStockBoard({});
      const line = lines.find((l) => l.partId === partId);
      expect(line).toMatchObject({
        available: 30,
        supplierCode: supplier,
        leadDays: 7,
        coverWeeks: 4,
        maxCoverWeeks: 8,
        usage: {
          sheetsPerWeek4: 32.5,
          sheetsPerWeek13: 20,
          sheetsPerWeek52: 15,
          weeklySheets: 20,
          weeksOfCover: 1.5,
        },
        // 20 a week over 1 + 4 weeks = 100, less 30 available.
        suggestedSheets: 70,
        suggestedMinStock: 40,
        suggestedReorderLevel: 100,
      });
    }),
  );

  it.effect("reviews an order: MSF, tier, next break, cover and the supplier's minimum", () =>
    Effect.gen(function* () {
      const { partId, supplier } = yield* usedSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const review = yield* client.reviewStockBoardOrder({
        lines: [{ partId, supplierCode: supplier, quantity: 70 }],
      });
      const [line] = review.lines;
      expect(line).toMatchObject({
        msf: 1.867,
        pricePerMsf: 100,
        tier: { index: 1, count: 2, pricePerMsf: 100 },
        // 5,000 ft² less 1,866.7 = 3,133.3 ft² = 117.5 sheets, rounded up.
        nextBreak: {
          sheets: 188,
          extraSheets: 118,
          extraMsf: 3.133,
          fromMsf: 5,
          pricePerMsf: 90,
          savingPerMsf: 10,
          savingOnOrder: 18.67,
          weeksOfCover: 10.9,
        },
        weeksOfCoverNow: 1.5,
        weeksOfCoverAfter: 5,
        overMaxCover: false,
      });
      expect(line!.options.map((o) => [o.kind, o.sheets, o.overMax])).toEqual([
        ["suggested", 70, false],
        ["next_break", 188, true],
      ]);
      expect(line!.notes.join(" ")).toContain("saves $10.00 / MSF ($18.67 on this order)");
      expect(review.orders).toMatchObject([
        { supplierCode: supplier, msf: 1.867, shortOfMinimumMsf: 3.133, smallOrderPremium: 50 },
      ]);

      const big = yield* client.reviewStockBoardOrder({
        lines: [{ partId, supplierCode: supplier, quantity: 300 }],
      });
      expect(big.lines[0]).toMatchObject({ overMaxCover: true, weeksOfCoverAfter: 16.5 });
      expect(big.lines[0]!.notes[0]).toContain("past its 8 weeks maximum");
    }),
  );

  it.effect("hides money in a review from staff without costs.view", () =>
    Effect.gen(function* () {
      const { partId, supplier } = yield* usedSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const review = yield* client
        .reviewStockBoardOrder({ lines: [{ partId, supplierCode: supplier, quantity: 70 }] })
        .pipe(asRoles(["shopfloor"]));
      const [line] = review.lines;
      expect(line).toMatchObject({ pricePerMsf: null, value: null, tier: { pricePerMsf: null } });
      expect(line!.nextBreak).toMatchObject({ savingOnOrder: null, sheets: 188 });
      expect(JSON.stringify(review)).not.toContain("$");
      const lines = yield* client.listStockBoard({}).pipe(asRoles(["shopfloor"]));
      expect(lines.find((l) => l.partId === partId)?.lastPricePerMsf).toBeNull();
    }),
  );

  it.effect("prices every line at the whole order's area when the supplier's breaks do", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { materialId, partId, supplier } = yield* usedSheet;
      // A second size of the same grade, 48" x 40" (13.333 ft²).
      const other = yield* firstId(sql`
        INSERT INTO parts (part_no, kind, description, material_id, deckle_16ths, chop_16ths,
                           is_stock_board, sheet_cost)
        VALUES (${zz("P")}, 'board', 'Test sheet', ${materialId}, 768, 640, true, 1.5)
        RETURNING id
      `);
      yield* sql`UPDATE suppliers SET board_breaks_per_order = true WHERE code = ${supplier}`.pipe(
        Effect.orDie,
      );
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      // 120 x 26.667 = 3,200 ft² and 150 x 13.333 = 2,000 ft²: 5,200 ft² on the order.
      const lines = [
        { partId, supplierCode: supplier, quantity: 120 },
        { partId: other, supplierCode: supplier, quantity: 150 },
      ];
      const review = yield* client.reviewStockBoardOrder({ lines });
      expect(review.lines.map((l) => [l.pricePerMsf, l.tier?.index])).toEqual([
        [90, 2],
        [90, 2],
      ]);
      expect(review.orders[0]).toMatchObject({ msf: 5.2, breaksPerOrder: true });
      const [po] = yield* client.raiseStockBoardPurchaseOrders({ lines });
      expect(po!.lines.map((l) => l.price)).toEqual([90, 90]);
    }),
  );

  it.effect("counts a board PO's other lines when reviewing a line to add to it", () =>
    Effect.gen(function* () {
      const { partId, supplier } = yield* usedSheet;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const po = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode: supplier,
        lines: [{ partId, quantity: 150, price: 100, priceBasis: "per_msf" }],
      });
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const review = yield* client.reviewStockBoardOrder({
        poNo: po.poNo,
        lines: [{ partId, supplierCode: supplier, quantity: 30 }],
      });
      // 150 + 30 sheets = 4,800 ft² on the order.
      expect(review.orders[0]).toMatchObject({ msf: 4.8, shortOfMinimumMsf: 0.2 });
      const stranger = yield* fixtures.supplier();
      const wrong = yield* client
        .reviewStockBoardOrder({
          poNo: po.poNo,
          lines: [{ partId, supplierCode: stranger, quantity: 30 }],
        })
        .pipe(Effect.flip);
      expect(wrong._tag).toBe("ValidationFailed");
    }),
  );

  // `listStockBoard` lists every stock sheet, and the other test files fill the shared database
  // with a thousand of them: each read takes over a second, so this test outlasts the default 5s.
  it.effect(
    "shows the newest line of the newest order as a size's last price",
    () =>
      Effect.gen(function* () {
        const { partId, supplier } = yield* usedSheet;
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const client = yield* RpcTest.makeClient(StockBoardRpcs);
        const last = client
          .listStockBoard({})
          .pipe(Effect.map((lines) => lines.find((l) => l.partId === partId)));
        expect(yield* last).toMatchObject({ lastOrderedOn: null, lastPricePerMsf: null });

        // Two lines for the size on one order: the later line is the last price.
        const po = yield* purchasing.createPurchaseOrder({
          type: "board",
          supplierCode: supplier,
          lines: [
            { partId, quantity: 150, price: 100, priceBasis: "per_msf" },
            { partId, quantity: 50, price: 95, priceBasis: "per_msf" },
          ],
        });
        const ordered = yield* last;
        expect(ordered).toMatchObject({ lastPricePerMsf: 95 });
        expect(ordered?.lastOrderedOn).not.toBeNull();

        // A cancelled line is not the last price.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
        UPDATE purchase_order_lines SET status = 'cancelled'
        WHERE po_no = ${po.poNo} AND price = 95
      `.pipe(Effect.orDie);
        expect(yield* last).toMatchObject({ lastPricePerMsf: 100 });
      }),
    30_000,
  );

  it.effect("sets a size's cover settings and levels, and refuses staff without stock.edit", () =>
    Effect.gen(function* () {
      const { partId } = yield* usedSheet;
      const client = yield* RpcTest.makeClient(StockBoardRpcs);
      const line = yield* client.setStockBoardSettings({
        partId,
        coverWeeks: 3,
        maxCoverWeeks: 6,
        orderMultiple: 25,
        minStock: 40,
        reorderLevel: 100,
      });
      expect(line).toMatchObject({
        ownCoverWeeks: 3,
        coverWeeks: 3,
        maxCoverWeeks: 6,
        orderMultiple: 25,
        minStock: 40,
        reorderLevel: 100,
        // 20 a week over 1 + 3 weeks = 80, less 30 = 50: two bundles of 25.
        suggestedSheets: 50,
      });
      const cleared = yield* client.setStockBoardSettings({ partId, coverWeeks: null });
      expect(cleared).toMatchObject({ ownCoverWeeks: null, coverWeeks: 4, orderMultiple: 25 });
      const refused = yield* client
        .setStockBoardSettings({ partId, coverWeeks: 2 })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
    }),
  );
});
