import { expect, layer } from "@effect/vitest";
import { type PartStocktake, StockRpcs, StocktakeRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { StockHandlers, StocktakeHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** A fresh stock location, so a test's stocktake never overlaps another run's. */
const location = () => fixtures.referenceCode("location", zz("L"));

layer(testLayer(Layer.mergeAll(StockHandlers, StocktakeHandlers)))("stocktake RPCs", (it) => {
  it.effect("names finished stock on the count list by the customer's reference", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const sql = yield* SqlClient.SqlClient;
      const where = yield* location();
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      yield* sql`UPDATE spec_versions SET customer_ref = 'ZZ-REF-9' WHERE id = ${specVersionId}`;
      const finished = yield* fixtures.finishedPart(specVersionId, customer);
      yield* stock.adjustStock({
        partId: finished,
        quantityDelta: 40,
        reasonText: "opening",
        locationCode: where,
      });
      // Material, and an item the customer has no reference for, have none.
      const plain = yield* stock.createPart({ kind: "other", partNo: zz("R") });
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: plain.id,
        quantityDelta: 5,
        reasonText: "opening",
        locationCode: where,
      });
      const other = yield* fixtures.spec(customer);
      const noRef = yield* fixtures.finishedPart(other.specVersionId, customer);
      yield* stock.adjustStock({
        partId: noRef,
        quantityDelta: 7,
        reasonText: "opening",
        locationCode: where,
      });

      const take = yield* client.createStocktake({ scope: "all", locationCode: where });
      const refs = new Map(take.lines.map((l) => [l.partId, l.customerRef]));
      expect([refs.get(finished), refs.get(plain.id), refs.get(noRef)]).toEqual([
        "ZZ-REF-9",
        null,
        null,
      ]);
      const counted = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        lineId: take.lines.find((l) => l.partId === finished)!.id,
        quantity: 40,
      });
      expect(counted.line.customerRef).toBe("ZZ-REF-9");
    }),
  );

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
      expect(overlap).toMatchObject({
        _tag: "StocktakeOverlap",
        lineCount: 2,
        open: [{ id: take.id, description: "Material stocktake", lines: 2 }],
      });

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
        // The 100 counted by part number is the other pallet.
        ifCounted: "add",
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
        ifCounted: "add",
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

      // Found on a pallet the books have as empty: it is worth what posting fills it at.
      const refilled = yield* stock.createPart({ kind: "other", partNo: zz("G") });
      const emptied = yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: refilled.id,
        quantityDelta: 4,
        unitCost: 2.5,
        locationCode: where,
        reasonText: "ZZ opening",
      });
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: refilled.id,
        palletId: emptied.id,
        quantityDelta: -4,
        reasonText: "ZZ used",
      });
      const again = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: `P${emptied.id}`,
        quantity: 3,
      });
      expect(again.line).toMatchObject({
        bookQty: 0,
        unitCost: 2.5,
        countedValue: 7.5,
        varianceValue: 7.5,
      });
      yield* client.deleteStocktakeCount({ id: again.count.id });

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
        // The refilled pallet's line stays on the list, its count deleted.
        lineCount: 4,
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
          reasonText: "Counted 140, book 150; this pallet counted 40, had 50",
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
      const pallets: Array<{ readonly id: number }> = [];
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

      const ship = (quantity: number) =>
        stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          palletId: pallets[0]!.id,
          quantityDelta: -quantity,
          reasonText: "despatched",
        });
      const count = (quantity: number) =>
        client.recordStocktakeCount({
          stocktakeId: take.id,
          lineId: line.id,
          quantity,
          ifCounted: "replace",
        });
      const now = Effect.map(
        client.getStocktake({ id: take.id }),
        (s) => s.lines.find((l) => l.partId === part.id)!,
      );
      // 10 left before the count, which found the other 90: nothing to ask about.
      yield* ship(10);
      expect((yield* now).movedSince).toMatchObject({ before: 100 });
      const counted = yield* count(90);
      expect(counted.line).toMatchObject({ bookQty: 100, currentQty: 90, variance: 0 });
      expect(counted.line.movedSince).toBeNull();
      // 30 more leave after it: posting the 90 would put them back.
      yield* ship(30);
      expect(yield* now).toMatchObject({ currentQty: 60, movedSince: { before: 90 } });
      yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: still.partNo,
        quantity: 98,
      });

      // The moved line has to be confirmed before anything posts.
      const refused = yield* client.postStocktake({ id: take.id }).pipe(Effect.flip);
      const confirm = (currentQty: number) =>
        client.postStocktake({ id: take.id, confirmMoved: [{ lineId: line.id, currentQty }] });
      expect(refused._tag).toBe("InvalidState");
      expect(refused.message).toContain(`${part.partNo} at ${where}`);
      expect((yield* client.getStocktake({ id: take.id })).status).toBe("counting");
      // Saying so of another figure than the stock there now doesn't count.
      expect((yield* confirm(90).pipe(Effect.flip))._tag).toBe("InvalidState");

      // Counted again it needs no confirming, until stock moves once more.
      yield* count(60);
      expect((yield* now).movedSince).toBeNull();
      yield* ship(5);
      expect((yield* client.postStocktake({ id: take.id }).pipe(Effect.flip))._tag).toBe(
        "InvalidState",
      );

      const posted = yield* confirm(55);
      expect(posted.lines.find((l) => l.partId === part.id)?.postedDelta).toBe(5);
      expect(posted.lines.find((l) => l.partId === still.id)?.postedDelta).toBe(-2);
      // 60 counted, and said to be right, is 60 in stock.
      expect((yield* stock.getPart({ id: part.id })).physical).toBe(60);
      expect((yield* stock.getPart({ id: still.id })).physical).toBe(98);
    }),
  );

  it.effect("counts the rest around an open stocktake, sizes board, and says what was missed", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const board = yield* fixtures.boardPart();
      const stocked = (partId: number, quantityDelta: number) =>
        stock.adjustStock({
          confirmSharedStock: true,
          partId,
          quantityDelta,
          reasonText: "opening",
          locationCode: where,
        });
      const pallets = [yield* stocked(board.partId, 100), yield* stocked(board.partId, 60)];
      const first = yield* client.createStocktake({ scope: "material", locationCode: where });
      const { deckle16ths, chop16ths } = yield* stock.getPart({ id: board.partId });
      expect(deckle16ths).toBeGreaterThan(0);
      expect(first.lines).toMatchObject([
        { width16ths: deckle16ths, length16ths: chop16ths, missedPallets: 0 },
      ]);

      // More stock arrives after the first list is frozen: the second says which count has what.
      const other = yield* stock.createPart({ kind: "other", partNo: zz("O") });
      yield* stocked(other.id, 5);
      const all = { scope: "material", locationCode: where } as const;
      const refused = yield* client.createStocktake(all).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "StocktakeOverlap",
        lineCount: 2,
        open: [{ id: first.id, lines: 1 }],
      });
      const rest = yield* client.createStocktake({ ...all, leaveOutCounting: true });
      expect(rest.lines).toMatchObject([{ partId: other.id, sheetNo: 1, width16ths: null }]);
      // With every line counted elsewhere there is nothing to freeze.
      const none = yield* client
        .createStocktake({ ...all, leaveOutCounting: true })
        .pipe(Effect.flip);
      expect(none._tag).toBe("StocktakeOverlap");

      // One of the two pallets counted by its number: posting would empty the other.
      const count = (code: string, quantity: number) =>
        client.recordStocktakeCount({ stocktakeId: first.id, code, quantity });
      const one = yield* count(`P${pallets[0]!.id}`, 100);
      expect(one.line).toMatchObject({ missedPallets: 1, variance: -60 });
      const both = yield* count(`P${pallets[1]!.id}`, 60);
      expect(both.line).toMatchObject({ missedPallets: 0, variance: 0 });
      yield* client.cancelStocktake({ id: rest.id });
      yield* client.cancelStocktake({ id: first.id });
    }),
  );

  it.effect("sets the pallet that was counted, and moves the value by the figure shown", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const sql = yield* SqlClient.SqlClient;
      const where = yield* location();
      const part = yield* stock.createPart({ kind: "other", partNo: zz("P"), sheetCost: 1 });
      // Three pallets at different costs; the smallest is the one a shortage used to come off.
      const pallet = (quantity: number, unitCost: number) =>
        Effect.gen(function* () {
          const made = yield* stock.adjustStock({
            confirmSharedStock: true,
            partId: part.id,
            quantityDelta: quantity,
            reasonText: "opening",
            locationCode: where,
          });
          yield* sql`UPDATE pallets SET unit_cost = ${unitCost} WHERE id = ${made.id}`;
          return made.id;
        });
      const dear = yield* pallet(16, 2.5);
      const cheap = yield* pallet(200, 0.9);
      const full = yield* pallet(300, 1);
      const quantities = Effect.map(stock.getPart({ id: part.id }), (p) =>
        [dear, cheap, full].map((id) => p.pallets.find((x) => x.id === id)?.quantity ?? 0),
      );
      const value = Effect.map(
        sql<{ value: number }>`
          SELECT sum(quantity * unit_cost)::float8 AS value FROM pallets
          WHERE part_id = ${part.id}`,
        (rows) => rows[0]!.value,
      );

      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      const count = (code: string, quantity: number) =>
        client.recordStocktakeCount({ stocktakeId: take.id, code, quantity });
      yield* count(`P${cheap}`, 190);
      yield* count(String(dear), 16);
      const last = yield* count(`pallet ${full}`, 300);
      // 10 short off the pallet at 0.90, not off the one at 2.50 or at the line's average.
      expect(last.line).toMatchObject({ countedQty: 506, variance: -10, varianceValue: -9 });

      const before = yield* value;
      const posted = yield* client.postStocktake({ id: take.id });
      expect(yield* quantities).toEqual([16, 190, 300]);
      expect((yield* value) - before).toBeCloseTo(-9, 6);
      expect(posted.varianceValue).toBe(-9);
      expect(posted.lines[0]).toMatchObject({ postedDelta: -10, varianceValue: -9 });

      // Two pallets out by the same amount either way: the total agrees, and both are put right.
      const swap = yield* client.createStocktake({ scope: "material", locationCode: where });
      for (const [id, quantity] of [
        [cheap, 300],
        [full, 190],
        [dear, 16],
      ] as const) {
        yield* client.recordStocktakeCount({ stocktakeId: swap.id, code: `P${id}`, quantity });
      }
      const agreed = yield* client.getStocktake({ id: swap.id });
      expect(agreed.lines[0]).toMatchObject({ variance: 0, varianceValue: -11 });
      const swapped = yield* client.postStocktake({ id: swap.id });
      expect(yield* quantities).toEqual([16, 300, 190]);
      expect(swapped.lines[0]).toMatchObject({ postedDelta: 0, varianceValue: -11 });

      // Counted by pallet and by part number: the pallet is its count, the rest the others'.
      const mixed = yield* client.createStocktake({ scope: "material", locationCode: where });
      yield* client.recordStocktakeCount({ stocktakeId: mixed.id, code: `P${dear}`, quantity: 20 });
      yield* client.recordStocktakeCount({
        stocktakeId: mixed.id,
        code: part.partNo,
        quantity: 480,
        ifCounted: "add",
      });
      yield* client.postStocktake({ id: mixed.id });
      // 480 of the 490 on the other two: the smaller one gives up the 10.
      expect(yield* quantities).toEqual([20, 300, 180]);

      // A pallet counted at nothing is emptied, and one the books had empty gets its count back.
      const empty = yield* client.createStocktake({ scope: "material", locationCode: where });
      yield* client.recordStocktakeCount({ stocktakeId: empty.id, code: `P${dear}`, quantity: 0 });
      yield* client.recordStocktakeCount({
        stocktakeId: empty.id,
        code: part.partNo,
        quantity: 480,
        ifCounted: "add",
      });
      yield* client.postStocktake({ id: empty.id });
      expect(yield* quantities).toEqual([0, 300, 180]);
      const back = yield* client.createStocktake({ scope: "material", locationCode: where });
      yield* client.recordStocktakeCount({ stocktakeId: back.id, code: `P${dear}`, quantity: 5 });
      yield* client.recordStocktakeCount({
        stocktakeId: back.id,
        code: part.partNo,
        quantity: 480,
        ifCounted: "add",
      });
      yield* client.postStocktake({ id: back.id });
      expect(yield* quantities).toEqual([5, 300, 180]);
    }),
  );

  it.effect("asks before counting a pallet twice, or a part where it isn't listed", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const here = yield* location();
      const there = yield* location();
      // A customer of its own, so the stocktake covers every location and no other run's stock.
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const pallet = yield* stock.adjustStock({
        partId,
        quantityDelta: 1900,
        reasonText: "opening",
        locationCode: here,
      });
      const { partNo } = yield* stock.getPart({ id: partId });
      const take = yield* client.createStocktake({ scope: "finished", customerCode: customer });
      const count = (input: {
        readonly code: string;
        readonly quantity: number;
        readonly ifCounted?: "add" | "replace";
        readonly locationCode?: string;
        readonly foundHere?: boolean;
      }) => client.recordStocktakeCount({ stocktakeId: take.id, ...input });

      yield* count({ code: String(pallet.id), quantity: 900 });
      const again = yield* count({ code: `P${pallet.id}`, quantity: 1000 }).pipe(Effect.flip);
      expect(again).toMatchObject({
        _tag: "AlreadyCounted",
        palletId: pallet.id,
        partNo,
        earlier: [{ palletId: pallet.id, quantity: 900, countedBy: "ZZ Test" }],
      });
      const counted = Effect.map(
        client.getStocktake({ id: take.id }),
        (s) => s.lines.find((l) => l.locationCode === here)?.countedQty,
      );
      expect(yield* counted).toBe(900);
      yield* count({ code: `P${pallet.id}`, quantity: 1000, ifCounted: "replace" });
      expect(yield* counted).toBe(1000);
      yield* count({ code: `P${pallet.id}`, quantity: 50, ifCounted: "add" });
      expect(yield* counted).toBe(1050);

      // Listed only at `here`: a count at `there` is refused until it is said to be there too.
      const elsewhere = yield* count({ code: partNo, quantity: 3, locationCode: there }).pipe(
        Effect.flip,
      );
      expect(elsewhere._tag).toBe("ValidationFailed");
      expect(elsewhere).toHaveProperty("message", expect.stringContaining(here));
      expect((yield* client.getStocktake({ id: take.id })).lineCount).toBe(1);
      const found = yield* count({
        code: partNo,
        quantity: 3,
        locationCode: there,
        foundHere: true,
      });
      expect(found.line).toMatchObject({ locationCode: there, bookQty: 0, countedQty: 3 });

      // An import holds back rows for stock already counted, and refuses a whole-line count, as
      // the exported list holds, on such a line.
      const imported = yield* client.importStocktakeCounts({
        stocktakeId: take.id,
        rows: [
          { code: `P${pallet.id}`, quantity: 1000 },
          { code: partNo, quantity: 1050, locationCode: here, wholeLine: true },
        ],
      });
      expect(imported).toMatchObject({
        recorded: 0,
        counted: [{ row: 1, partNo, sameRow: true }],
        rejected: [{ row: 2, message: `${partNo} at ${here} is already counted: 1050` }],
      });
      expect(yield* counted).toBe(1050);
      yield* client.cancelStocktake({ id: take.id });
    }),
  );

  it.effect("asks before counting a part twice, however it was counted before", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const stocked = Effect.gen(function* () {
        const part = yield* stock.createPart({ kind: "other", partNo: zz("T") });
        const pallet = yield* stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: 140,
          reasonText: "opening",
          locationCode: where,
        });
        return { partNo: part.partNo, palletId: pallet.id };
      });
      const [a, b, c] = [yield* stocked, yield* stocked, yield* stocked];
      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      type Answer = {
        readonly ifCounted?: "add" | "replace";
        readonly countsSeen?: ReadonlyArray<number>;
      };
      const count = (code: string, quantity: number, answer: Answer = {}) =>
        client.recordStocktakeCount({ stocktakeId: take.id, code, quantity, ...answer });
      const asked = (code: string, quantity: number, answer?: Answer) =>
        count(code, quantity, answer).pipe(
          Effect.flip,
          Effect.map((error) => (error._tag === "AlreadyCounted" ? error.earlier : [])),
        );

      // Typed again to correct it: it asks, and replacing leaves the one count.
      const first = yield* count(a.partNo, 140);
      const earlier = yield* asked(a.partNo, 104);
      expect(earlier).toMatchObject([
        { id: first.count.id, palletId: null, quantity: 140, countedBy: "ZZ Test" },
      ]);
      const seen = earlier.map((e) => e.id);
      const corrected = yield* count(a.partNo, 104, { ifCounted: "replace", countsSeen: seen });
      expect(corrected.line).toMatchObject({ countedQty: 104, counts: 1 });
      // Answered about a count that is no longer the one there: it asks again.
      expect(yield* asked(a.partNo, 104, { ifCounted: "replace", countsSeen: seen })).toMatchObject(
        [{ id: corrected.count.id, quantity: 104 }],
      );
      const more = yield* count(a.partNo, 6, {
        ifCounted: "add",
        countsSeen: [corrected.count.id],
      });
      expect(more.line).toMatchObject({ countedQty: 110, counts: 2 });

      // One counts the part, the other its pallet, either way round.
      yield* count(b.partNo, 140);
      expect(yield* asked(`P${b.palletId}`, 140)).toMatchObject([{ palletId: null }]);
      yield* count(`P${c.palletId}`, 140);
      expect(yield* asked(c.partNo, 140)).toMatchObject([{ palletId: c.palletId }]);
      const whole = yield* count(c.partNo, 139, { ifCounted: "replace" });
      expect(whole.line).toMatchObject({ countedQty: 139, counts: 1 });

      // Any count can be put right, whoever made it.
      const lowered = yield* client.changeStocktakeCount({ id: whole.count.id, quantity: 13 });
      expect(lowered).toMatchObject({ quantity: 13, countedAt: whole.count.countedAt });
      yield* client.cancelStocktake({ id: take.id });
      const late = yield* client
        .changeStocktakeCount({ id: whole.count.id, quantity: 14 })
        .pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");
    }),
  );

  it.effect("asks the second of two people counting one part at the same moment", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const listed = yield* stock.createPart({ kind: "other", partNo: zz("W") });
      yield* stock.adjustStock({
        confirmSharedStock: true,
        partId: listed.id,
        quantityDelta: 50,
        reasonText: "opening",
        locationCode: where,
      });
      // On no list: both people find it, and each would add its line.
      const found = yield* stock.createPart({ kind: "other", partNo: zz("Y") });
      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      for (const { partNo } of [listed, found]) {
        const answers = yield* Effect.all(
          [52, 50, 51].map((quantity) =>
            client
              .recordStocktakeCount({ stocktakeId: take.id, code: partNo, quantity })
              .pipe(Effect.match({ onSuccess: () => "saved", onFailure: (e) => e._tag })),
          ),
          { concurrency: "unbounded" },
        );
        expect(answers.toSorted()).toEqual(["AlreadyCounted", "AlreadyCounted", "saved"]);
      }
      const after = yield* client.getStocktake({ id: take.id });
      expect(after.lines.map((l) => l.counts)).toEqual([1, 1]);
      yield* client.cancelStocktake({ id: take.id });
    }),
  );

  it.effect("holds back the rows of a file imported a second time", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const parts = [];
      for (const _ of [1, 2, 3]) {
        const part = yield* stock.createPart({ kind: "other", partNo: zz("N") });
        const pallet = yield* stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: 10,
          reasonText: "opening",
          locationCode: where,
        });
        parts.push({ ...part, palletId: pallet.id });
      }
      const [a, b, c] = parts.map((part) => part.partNo) as [string, string, string];
      const offList = yield* stock.createPart({ kind: "other", partNo: zz("O") });
      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      // Two stacks of one part add up; the same pallet twice doesn't.
      const rows = [
        { code: a, quantity: 6 },
        { code: a, quantity: 4 },
        { code: `P${parts[1]!.palletId}`, quantity: 9 },
        { code: `P${parts[1]!.palletId}`, quantity: 9 },
        { code: offList.partNo, quantity: 2 },
      ];
      const first = yield* client.importStocktakeCounts({ stocktakeId: take.id, rows });
      expect(first).toMatchObject({ recorded: 4, counted: [], rejected: [{ row: 4 }] });
      const totals = Effect.map(
        client.getStocktake({ id: take.id }),
        ({ lines }) => new Map(lines.map((l) => [l.partNo, l.countedQty])),
      );
      expect(yield* totals).toEqual(
        new Map([
          [a, 10],
          [b, 9],
          [c, null],
          [offList.partNo, 2],
        ]),
      );

      // Again, with one figure changed and one new row: the new one goes in, the others wait.
      const again = yield* client.importStocktakeCounts({
        stocktakeId: take.id,
        rows: [
          { code: a, quantity: 6 },
          { code: a, quantity: 5 },
          { code: c, quantity: 10 },
        ],
      });
      expect(again).toMatchObject({
        recorded: 1,
        rejected: [],
        counted: [
          { row: 1, sameRow: true },
          { row: 2, sameRow: false, earlier: [{ quantity: 6 }, { quantity: 4 }] },
        ],
      });
      expect((yield* totals).get(a)).toBe(10);
      const waiting = again.counted.map(({ code, quantity, earlier }) => ({
        code,
        quantity,
        countsSeen: earlier.map((e) => e.id),
      }));
      const replaced = yield* client.importStocktakeCounts({
        stocktakeId: take.id,
        rows: waiting,
        ifCounted: "replace",
      });
      expect(replaced).toMatchObject({ recorded: 2, counted: [] });
      expect((yield* totals).get(a)).toBe(11);
      // What was chosen about has changed since: it asks again.
      expect(
        yield* client.importStocktakeCounts({
          stocktakeId: take.id,
          rows: waiting,
          ifCounted: "add",
        }),
      ).toMatchObject({ recorded: 0, counted: [{ row: 1 }, { row: 2 }] });
      yield* client.cancelStocktake({ id: take.id });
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

  it.effect("values the stock counted, and gives a line nobody counted no value", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const where = yield* location();
      const short = yield* stock.createPart({ kind: "other", partNo: zz("C"), sheetCost: 2.5 });
      const gone = yield* stock.createPart({ kind: "other", partNo: zz("G"), sheetCost: 1 });
      const missed = yield* stock.createPart({ kind: "other", partNo: zz("X"), sheetCost: 4 });
      for (const [part, quantity] of [
        [short, 20],
        [gone, 5],
        [missed, 10],
      ] as const) {
        yield* stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: quantity,
          reasonText: "opening",
          locationCode: where,
        });
      }

      // Nothing is counted yet: the book has a value, the count has none.
      const take = yield* client.createStocktake({ scope: "material", locationCode: where });
      expect(take.bookValue).toBeCloseTo(20 * 2.5 + 5 * 1 + 10 * 4, 2);
      expect(take.countedValue).toBe(0);
      expect(take.lines.map((l) => l.countedValue)).toEqual([null, null, null]);
      const lineOf = (partId: number) => take.lines.find((l) => l.partId === partId)!.id;

      // 18 of the 20 are there, at the line's book unit cost.
      const counted = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        lineId: lineOf(short.id),
        quantity: 18,
      });
      expect(counted.line.countedValue).toBeCloseTo(45, 2);
      expect(counted.line.varianceValue).toBeCloseTo(-5, 2);
      // A count of nothing is a count: worth zero, where an uncounted line has no value.
      const none = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        lineId: lineOf(gone.id),
        quantity: 0,
      });
      expect(none.line.countedValue).toBe(0);

      const during = yield* client.getStocktake({ id: take.id });
      expect(during.countedValue).toBeCloseTo(45, 2);
      expect(during.bookValue).toBeCloseTo(95, 2);
      expect(during.varianceValue).toBeCloseTo(-10, 2);
      const countedValueOf = (lines: typeof during.lines, partId: number) =>
        lines.find((l) => l.partId === partId)?.countedValue;
      expect(countedValueOf(during.lines, short.id)).toBeCloseTo(45, 2);
      expect(countedValueOf(during.lines, gone.id)).toBe(0);
      expect(countedValueOf(during.lines, missed.id)).toBeNull();
      const listed = yield* client.listStocktakes({ status: "counting" });
      expect(listed.find((s) => s.id === take.id)?.countedValue).toBeCloseTo(45, 2);

      // The value is a cost: zero, and null where there is none, without costs.view.
      const readonly = asRoles(["readonly"]);
      const seen = yield* client.getStocktake({ id: take.id }).pipe(readonly);
      expect(seen.countedValue).toBe(0);
      expect(countedValueOf(seen.lines, short.id)).toBe(0);
      expect(countedValueOf(seen.lines, missed.id)).toBeNull();
      const seenList = yield* client.listStocktakes({ status: "counting" }).pipe(readonly);
      expect(seenList.find((s) => s.id === take.id)?.countedValue).toBe(0);

      // Posting the uncounted line as zero takes its stock off, but nobody counted it.
      const posted = yield* client.postStocktake({ id: take.id, zeroUncounted: true });
      expect(posted.countedValue).toBeCloseTo(45, 2);
      expect(countedValueOf(posted.lines, missed.id)).toBeNull();
      expect(posted.lines.find((l) => l.partId === missed.id)?.postedDelta).toBe(-10);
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

  it.effect("lists the stocktakes a part was counted on, agreed counts included", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const here = yield* location();
      const there = yield* location();
      const part = yield* stock.createPart({ kind: "other", partNo: zz("H") });
      for (const [where, quantity] of [
        [here, 20],
        [there, 8],
      ] as const) {
        yield* stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta: quantity,
          reasonText: "opening",
          locationCode: where,
        });
      }
      const figures = (rows: ReadonlyArray<PartStocktake>) =>
        rows.map((s) => [
          s.stocktakeId,
          s.status,
          s.locationCode,
          s.bookQty,
          s.countedQty,
          s.variance,
        ]);

      // Counted and found right: posting moves nothing, so the list is the only record of it.
      const agreed = yield* client.createStocktake({
        scope: "material",
        locationCode: here,
        description: "ZZ first count",
      });
      yield* client.recordStocktakeCount({
        stocktakeId: agreed.id,
        lineId: agreed.lines[0]!.id,
        quantity: 20,
      });
      yield* client.postStocktake({ id: agreed.id });
      expect(yield* stock.listStockMovements({ partId: part.id, type: "stocktake" })).toEqual([]);
      const first = yield* client.listPartStocktakes({ partId: part.id });
      expect(first).toMatchObject([
        {
          lineId: agreed.lines[0]!.id,
          stocktakeId: agreed.id,
          description: "ZZ first count",
          status: "posted",
          locationCode: here,
          bookQty: 20,
          countedQty: 20,
          variance: 0,
          postedBy: "ZZ Test",
          lastCountedBy: "ZZ Test",
        },
      ]);
      expect(first[0]?.postedAt).not.toBeNull();
      expect(first[0]?.lastCountedAt).not.toBeNull();

      // Counted short on a second stocktake, and listed but not counted on a third.
      const short = yield* client.createStocktake({ scope: "material", locationCode: here });
      const uncounted = yield* client.createStocktake({ scope: "material", locationCode: there });
      yield* client.recordStocktakeCount({
        stocktakeId: short.id,
        lineId: short.lines[0]!.id,
        quantity: 17,
      });
      const counting = yield* client.listPartStocktakes({ partId: part.id });
      expect(figures(counting)).toEqual([
        [uncounted.id, "counting", there, 8, null, null],
        [short.id, "counting", here, 20, 17, -3],
        [agreed.id, "posted", here, 20, 20, 0],
      ]);
      expect(counting[0]).toMatchObject({
        lastCountedAt: null,
        lastCountedBy: null,
        postedAt: null,
        postedBy: null,
      });

      // Posted and cancelled stocktakes stay on the list, newest first, a page at a time.
      yield* client.postStocktake({ id: short.id });
      yield* client.cancelStocktake({ id: uncounted.id });
      const newest = yield* client.listPartStocktakes({ partId: part.id, limit: 2 });
      expect(figures(newest)).toEqual([
        [uncounted.id, "cancelled", there, 8, null, null],
        [short.id, "posted", here, 20, 17, -3],
      ]);
      const older = yield* client.listPartStocktakes({ partId: part.id, limit: 2, offset: 2 });
      expect(older.map((s) => s.stocktakeId)).toEqual([agreed.id]);

      // A part no stocktake has listed has none; the list is for anyone who can see stock.
      const never = yield* stock.createPart({ kind: "other", partNo: zz("N") });
      expect(yield* client.listPartStocktakes({ partId: never.id })).toEqual([]);
      const seen = yield* client
        .listPartStocktakes({ partId: part.id })
        .pipe(asRoles(["readonly"]));
      expect(seen).toHaveLength(3);
      const refused = yield* client
        .listPartStocktakes({ partId: part.id })
        .pipe(asRoles(["driver"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "stock.view" });
    }),
  );

  it.effect("counts a pallet found in another location by moving it there", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const [here, there] = [yield* location(), yield* location()];
      const part = yield* stock.createPart({ kind: "other", partNo: zz("M") });
      const found = (quantityDelta: number, locationCode: string) =>
        stock.adjustStock({
          confirmSharedStock: true,
          partId: part.id,
          quantityDelta,
          reasonText: "opening",
          locationCode,
        });
      yield* found(10, here);
      const stray = yield* found(25, there);
      const take = yield* client.createStocktake({ scope: "material", locationCode: here });
      const count = (act: "ask" | "move") =>
        client.recordStocktakeCount({
          stocktakeId: take.id,
          code: `P${stray.id}`,
          quantity: 24,
          elsewhere: { at: here, act },
        });

      // Asked first: nothing is saved or moved.
      expect(yield* count("ask").pipe(Effect.flip)).toMatchObject({
        _tag: "PalletElsewhere",
        palletId: stray.id,
        locationCode: there,
        quantity: 25,
        at: here,
        canLeave: false,
      });
      expect((yield* stock.listPallets({ palletId: stray.id }))[0]!.locationCode).toBe(there);

      yield* count("move");
      expect((yield* stock.listPallets({ palletId: stray.id }))[0]).toMatchObject({
        locationCode: here,
        quantity: 25,
      });
      yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        lineId: take.lines[0]!.id,
        quantity: 10,
        ifCounted: "add",
        countsSeen: (yield* client.listStocktakeCounts({ stocktakeId: take.id })).map((c) => c.id),
      });
      yield* client.postStocktake({ id: take.id });
      const moves = yield* stock.listStockMovements({ partId: part.id });
      // A move, and the one missing: not 25 lost there and 24 gained here.
      expect(
        moves
          .filter((m) => m.reasonText !== "opening")
          .map((m) => [m.type, m.quantityDelta, m.locationCode])
          .reverse(),
      ).toEqual([
        ["transfer_out", -25, there],
        ["transfer_in", 25, here],
        ["stocktake", -1, here],
      ]);
    }),
  );

  it.effect("moves an empty pallet found with goods on it", () =>
    Effect.gen(function* () {
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const client = yield* RpcTest.makeClient(StocktakeRpcs);
      const [here, there] = [yield* location(), yield* location()];
      const part = yield* stock.createPart({ kind: "other", partNo: zz("M") });
      const adjust = { confirmSharedStock: true, partId: part.id, reasonText: "opening" };
      yield* stock.adjustStock({ ...adjust, quantityDelta: 10, locationCode: here });
      const gone = yield* stock.adjustStock({ ...adjust, quantityDelta: 5, locationCode: there });
      yield* stock.adjustStock({ ...adjust, quantityDelta: -5, palletId: gone.id });
      const take = yield* client.createStocktake({ scope: "material", locationCode: here });
      const counted = yield* client.recordStocktakeCount({
        stocktakeId: take.id,
        code: String(gone.id),
        quantity: 5,
        elsewhere: { at: here, act: "move" },
      });
      expect(counted.line).toMatchObject({ partId: part.id, locationCode: here });
    }),
  );
});
