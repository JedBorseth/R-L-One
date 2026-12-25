import { expect, layer } from "@effect/vitest";
import { StockRpcs, StocktakeRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { StockHandlers, StocktakeHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** A fresh stock location, so a test's stocktake never overlaps another run's. */
const location = () => fixtures.referenceCode("location", zz("L"));

layer(testLayer(Layer.mergeAll(StockHandlers, StocktakeHandlers)))("stocktake RPCs", (it) => {
  it.effect("freezes a count list, takes counts from scans and posts the variances", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const board = yield* fixtures.boardPart();
      const a = board.partId;
      const big = yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: a,
        quantityDelta: 100,
        reasonText: "opening",
        locationCode: where,
      });
      const small = yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: a,
        quantityDelta: 50,
        reasonText: "opening",
        locationCode: where,
      });
      const b = yield* stock.createPart({ kind: "other", partNo: zz("B"), sheetCost: 2 });
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: b.id,
        quantityDelta: 30,
        reasonText: "opening",
        locationCode: where,
      });
      // Stock elsewhere is not on the list.
      const elsewhere = yield* stock.createPart({ kind: "other", partNo: zz("E") });
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: elsewhere.id,
        quantityDelta: 9,
        reasonText: "opening",
      });

      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      expect(take).toMatchObject({
        status: "counting",
        description: "Material stocktake",
        locationCode: where,
        lineCount: 2,
        countedLines: 0,
      });
      const lineA = take.lines.find((l) => l.partId === a)!;
      expect(lineA).toMatchObject({ bookQty: 150, currentQty: 150, countedQty: null, counts: 0 });
      expect(lineA.unitCost).toBeCloseTo(3.22, 4);
      const lineB = take.lines.find((l) => l.partId === b.id)!;
      expect(lineB.bookQty).toBe(30);

      // Only one open stocktake may count a part at a location.
      const overlap = yield* client
        .createStocktake({ scope: "all", locationCode: where })
        .pipe(Effect.flip);
      expect(overlap._tag).toBe("InvalidState");

      // Part number (any case), pallet number, and a line picked from the list.
      const first = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: lineA.partNo.toLowerCase(),
        quantity: 100,
      });
      expect(first.line).toMatchObject({ countedQty: 100, counts: 1, variance: -50 });
      expect(first.count).toMatchObject({ quantity: 100, mine: true, countedBy: "ZZ Test" });
      const second = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: `P${small.id}`,
        quantity: 40,
      });
      expect(second.line).toMatchObject({
        id: lineA.id,
        countedQty: 140,
        counts: 2,
        variance: -10,
      });
      yield* client.recordStocktakeCount({ stocktakeId: take.id, lineId: lineB.id, quantity: 35 });

      // A mistaken count is deleted.
      const mistake = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        lineId: lineB.id,
        quantity: 5,
      });
      expect(mistake.line.countedQty).toBe(40);
      yield* client.deleteStocktakeCount({ id: mistake.count.id });

      // Stock found off the list gets a line of its own with a book of 0.
      const found = yield* stock.createPart({ kind: "other", partNo: zz("F"), sheetCost: 1.5 });
      const foundCount = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: found.partNo,
        quantity: 12,
      });
      expect(foundCount.line).toMatchObject({
        partId: found.id,
        locationCode: where,
        bookQty: 0,
        countedQty: 12,
        addedDuringCount: true,
        unitCost: 1.5,
      });

      // Refused: unknown codes, finished parts on a material count, no code at all.
      const unknown = yield* client
        .recordStocktakeCount({ stocktakeId: take.id, code: "ZZNOSUCHPART", quantity: 1 })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("NotFound");
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      const finished = yield* fixtures.finishedPart(specVersionId, customer);
      const finishedPart = yield* stock.getPart({ id: finished });
      const wrongScope = yield* client
        .recordStocktakeCount({ stocktakeId: take.id, code: finishedPart.partNo, quantity: 1 })
        .pipe(Effect.flip);
      expect(wrongScope._tag).toBe("ValidationFailed");
      const blank = yield* client
        .recordStocktakeCount({ stocktakeId: take.id, code: "  ", quantity: 1 })
        .pipe(Effect.flip);
      expect(blank._tag).toBe("ValidationFailed");

      const counts = yield* client.listStocktakeCounts({ stocktakeId: take.id, mine: true });
      expect(counts.map((c) => c.quantity)).toEqual([12, 35, 40, 100]);

      const before = yield* client.getStocktake({ id: take.id });
      expect(before).toMatchObject({
        lineCount: 3,
        countedLines: 3,
        varianceLines: 3,
        counters: 1,
      });
      expect(before.varianceValue).toBeCloseTo(-10 * 3.22 + 5 * 2 + 12 * 1.5, 2);

      const posted = yield* client.postStocktake({ id: take.id });
      expect(posted.status).toBe("posted");
      expect(posted.postedBy).toBe("ZZ Test");
      expect(posted.lines.find((l) => l.partId === a)?.postedDelta).toBe(-10);

      // The smallest free pallet gives up the shortfall; the surplus joins a free pallet.
      const partA = yield* stock.getPart({ id: a });
      expect(partA.physical).toBe(140);
      expect(partA.pallets.find((p) => p.id === small.id)?.quantity).toBe(40);
      expect(partA.pallets.find((p) => p.id === big.id)?.quantity).toBe(100);
      expect((yield* stock.getPart({ id: b.id })).physical).toBe(35);
      const foundPart = yield* stock.getPart({ id: found.id });
      expect(foundPart.pallets).toMatchObject([
        { quantity: 12, locationCode: where, unitCost: 1.5 },
      ]);
      expect((yield* stock.getPart({ id: elsewhere.id })).physical).toBe(9);

      const movements = yield* stock.listStockMovements({ partId: a, type: "stocktake" });
      expect(movements).toMatchObject([
        {
          quantityDelta: -10,
          reference: `Stocktake ${take.id}`,
          reasonText: "Counted 140, book 150",
        },
      ]);

      const late = yield* client
        .recordStocktakeCount({ stocktakeId: take.id, lineId: lineB.id, quantity: 1 })
        .pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");
      const cancelPosted = yield* client.cancelStocktake({ id: take.id }).pipe(Effect.flip);
      expect(cancelPosted._tag).toBe("InvalidState");

      const listed = yield* client.listStocktakes({ status: "posted" });
      expect(listed.some((s) => s.id === take.id)).toBe(true);
    }),
  );

  it.effect("posts whole and decimal differences together", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const opened = (quantityDelta: number) =>
        Effect.gen(function* () {
          const part = yield* stock.createPart({ kind: "other", partNo: zz("D"), sheetCost: 1 });
          yield* stock.adjustStock({
            confirmSharedStock: true,
            partId: part.id,
            quantityDelta,
            reasonText: "opening",
            locationCode: where,
          });
          return part.id;
        });
      const whole = yield* opened(20);
      const decimal = yield* opened(5);
      const short = yield* opened(8);
      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      const lineOf = (partId: number) => take.lines.find((l) => l.partId === partId)!.id;
      for (const [partId, quantity] of [
        [whole, 30],
        [decimal, 7.5],
        [short, 6.75],
      ] as const) {
        yield* client.recordStocktakeCount({
          stocktakeId: take.id,
          lineId: lineOf(partId),
          quantity,
        });
      }

      const posted = yield* client.postStocktake({ id: take.id });
      expect(posted.status).toBe("posted");
      const delta = (partId: number) => posted.lines.find((l) => l.partId === partId)?.postedDelta;
      expect([delta(whole), delta(decimal), delta(short)]).toEqual([10, 2.5, -1.25]);
      expect((yield* stock.getPart({ id: decimal })).physical).toBe(7.5);
      expect((yield* stock.getPart({ id: short })).physical).toBe(6.75);
    }),
  );

  it.effect("posts against stock now, and waits for moved lines to be confirmed", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const part = yield* stock.createPart({ kind: "other", partNo: zz("M"), sheetCost: 1 });
      const still = yield* stock.createPart({ kind: "other", partNo: zz("S"), sheetCost: 1 });
      const pallets = [];
      for (const p of [part, still]) {
        pallets.push(
          yield* stock.adjustStock({
            confirmSharedStock: true,
            partId: p.id,
            quantityDelta: 100,
            reasonText: "opening",
            locationCode: where,
          }),
        );
      }
      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      const line = take.lines.find((l) => l.partId === part.id)!;

      // Book 100; 40 goes out during the count, and the recount finds the 60 left.
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: part.id,
        palletId: pallets[0]!.id,
        quantityDelta: -40,
        reasonText: "despatched",
      });
      const counted = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        lineId: line.id,
        quantity: 60,
      });
      expect(counted.line).toMatchObject({ bookQty: 100, currentQty: 60, variance: 0 });
      yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: still.partNo,
        quantity: 98,
      });

      // The moved line has to be confirmed before anything posts.
      const refused = yield* client.postStocktake({ id: take.id }).pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      expect(refused.message).toContain(`${part.partNo} at ${where}`);
      expect((yield* client.getStocktake({ id: take.id })).status).toBe("counting");

      const posted = yield* client.postStocktake({ id: take.id, confirmMoved: true });
      expect(posted.lines.find((l) => l.partId === part.id)?.postedDelta).toBe(0);
      expect(posted.lines.find((l) => l.partId === still.id)?.postedDelta).toBe(-2);
      // 60 counted is 60 in stock, not another 40 off.
      expect((yield* stock.getPart({ id: part.id })).physical).toBe(60);
      expect((yield* stock.getPart({ id: still.id })).physical).toBe(98);
    }),
  );

  it.effect("imports counts, asks for a location, zeroes uncounted lines and cancels", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const here = yield* location();
      const there = yield* location();
      const part = yield* stock.createPart({ kind: "other", partNo: zz("I") });
      for (const where of [here, there]) {
        yield* stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: 20,
          reasonText: "opening",
          locationCode: where,
        });
      }
      const other = yield* stock.createPart({ kind: "other", partNo: zz("U") });
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: other.id,
        quantityDelta: 7,
        reasonText: "opening",
        locationCode: here,
      });

      // Each location gets a stocktake of its own; a part at two needs the location.
      const one = yield* client.createStocktake({ scope: "material", locationCode: here });
      const two = yield* client.createStocktake({
        scope: "material",
        locationCode: there,
        description: "ZZ cycle count",
      });
      expect(two.description).toBe("ZZ cycle count");
      const outside = yield* client
        .recordStocktakeCount({
          stocktakeId: one.id,
          code: part.partNo,
          locationCode: there,
          quantity: 1,
        })
        .pipe(Effect.flip);
      expect(outside._tag).toBe("ValidationFailed");

      const nothing = yield* client.postStocktake({ id: one.id }).pipe(Effect.flip);
      expect(nothing._tag).toBe("ValidationFailed");

      const imported = yield* client.importStocktakeCounts({
        stocktakeId: one.id,
        rows: [
          { code: part.partNo, quantity: 18 },
          { code: "ZZNOSUCH", quantity: 1 },
          { code: part.partNo, quantity: 1, locationCode: "ZZNOLOC" },
        ],
      });
      expect(imported.recorded).toBe(1);
      expect(imported.rejected).toMatchObject([
        { row: 2, code: "ZZNOSUCH", message: "No part or pallet ZZNOSUCH" },
        { row: 3, message: "Unknown location ZZNOLOC" },
      ]);

      // The uncounted line is counted as zero when asked.
      const posted = yield* client.postStocktake({ id: one.id, zeroUncounted: true });
      expect(posted.lines.find((l) => l.partId === other.id)?.postedDelta).toBe(-7);
      expect((yield* stock.getPart({ id: other.id })).physical).toBe(0);
      expect((yield* stock.getPart({ id: part.id })).physical).toBe(38);

      const cancelled = yield* client.cancelStocktake({ id: two.id });
      expect(cancelled.status).toBe("cancelled");
      expect((yield* stock.getPart({ id: part.id })).physical).toBe(38);
    }),
  );

  it.effect(
    "blanks stocktake values for staff without costs.view and keeps posting to stock.adjust",
    () =>
      Effect.gen(function* () {
        const stock = yield* RpcTest.makeClient(StockRpcs);
        const client = yield* RpcTest.makeClient(StocktakeRpcs);
        const where = yield* location();
        const part = yield* stock.createPart({ kind: "other", partNo: zz("V"), sheetCost: 2 });
        yield* stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: 10,
          reasonText: "opening",
          locationCode: where,
        });
        const take = yield* client.createStocktake({ scope: "material", locationCode: where });
        expect(take.bookValue).toBeCloseTo(20, 4);

        const readonly = asRoles(["readonly"]);
        const seen = yield* client.getStocktake({ id: take.id }).pipe(readonly);
        expect(seen.bookValue).toBe(0);
        expect(seen.varianceValue).toBe(0);
        expect(seen.lines.map((l) => l.unitCost)).toEqual([0]);
        expect(seen.lines[0]?.bookQty).toBe(10);

        const counting = yield* client
          .recordStocktakeCount({
            stocktakeId: take.id,
            code: zz("V"),
            quantity: 8,
            locationCode: where,
          })
          .pipe(readonly, Effect.flip);
        expect(counting).toMatchObject({ _tag: "Forbidden", permission: "stock.edit" });
        const posting = yield* client
          .postStocktake({ id: take.id })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(posting).toMatchObject({ _tag: "Forbidden", permission: "stock.adjust" });
        yield* client.cancelStocktake({ id: take.id });
      }),
  );
});
