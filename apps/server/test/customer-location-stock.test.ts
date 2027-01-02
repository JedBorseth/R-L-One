import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { jobWithoutSteps, newItem, salesOrder } from "./records.ts";
import { day, fixtures, refusedAs, rpc, sql, suite, zz } from "./support.ts";

/** So many of a part, found and added to stock: its pallet. */
const found = (
  partId: number,
  quantityDelta: number,
  more: { worksOrderNo?: number; locationCode?: string } = {},
) => rpc.adjustStock({ partId, quantityDelta, reasonText: "found", ...more });

/** A location in our building, or at a customer's. */
const location = (customerCode?: string) =>
  fixtures.referenceCode("location", zz("L"), customerCode ? { customerCode } : {});

const physicalAt = (
  lines: ReadonlyArray<{ readonly locationCode: string; readonly physical: number }>,
) => Object.fromEntries(lines.map((l) => [l.locationCode, l.physical]));

/** Every page of a `page*` RPC, following `next` until the last; `sizes` is each page's rows. */
const allPages = <Row, E, R>(
  page: (
    after: string | undefined,
  ) => Effect.Effect<{ rows: ReadonlyArray<Row>; next: string | null }, E, R>,
) =>
  Effect.gen(function* () {
    const rows: Array<Row> = [];
    const sizes: Array<number> = [];
    let after: string | undefined;
    for (let i = 0; i < 50; i++) {
      const result = yield* page(after);
      rows.push(...result.rows);
      sizes.push(result.rows.length);
      if (result.next === null) break;
      after = result.next;
    }
    return { rows, sizes };
  });

suite("customer location stock", (it) => {
  it("makes a location a customer location only for a customer that exists", function* () {
    const customerCode = yield* fixtures.customer(zz("C"));
    const code = zz("L");
    const saved = yield* rpc.upsertReferenceCode({
      kind: "location",
      code,
      description: "At the customer",
      attributes: { customerCode },
    });
    expect(saved.attributes).toEqual({ customerCode });
    yield* rpc
      .upsertReferenceCode({ kind: "location", code, attributes: { customerCode: "ZZNOBODY" } })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .upsertReferenceCode({ kind: "location", code, attributes: { customer: customerCode } })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("moves a customer's stock to and from its location, whole pallets and part", function* () {
    const area = yield* fixtures.referenceCode("area", zz("A"));
    const { customerCode, partId } = yield* newItem({ customer: { areaCode: area } });
    const site = yield* location(customerCode);
    yield* found(partId, 10);
    yield* found(partId, 15);
    yield* found(partId, 7, { worksOrderNo: yield* jobWithoutSteps(partId) });
    const before = yield* rpc.stockValuation({ partId });
    const transfer = (fromLocationCode: string, toLocationCode: string, quantity: number) =>
      rpc.transferCustomerLocationStock({
        customerCode,
        lines: [{ partId, fromLocationCode, toLocationCode, quantity }],
      });

    // 12: the first free pallet whole, and 2 split off the second.
    const after = yield* transfer("WHSE", site, 12);
    expect(physicalAt(after)).toEqual({ WHSE: 20, [site]: 12 });
    const atSite = after.find((l) => l.locationCode === site)!;
    expect(atSite).toMatchObject({
      customerCode,
      areaCode: area,
      locationCustomerCode: customerCode,
      pallets: 2,
      free: 12,
      allocated: 0,
      description: "Test RSC",
    });
    expect(after.find((l) => l.locationCode === "WHSE")).toMatchObject({
      locationCustomerCode: null,
      allocated: 7,
    });
    // Still RL's stock: the valuation does not change.
    expect((yield* rpc.stockValuation({ partId })).totalValue).toBe(before.totalValue);
    const moves = yield* rpc.listStockMovements({ partId, type: "transfer_in" });
    expect(moves.map((m) => m.quantityDelta).sort()).toEqual([10, 2]);

    // 25 more takes the free pallets, then the job's, which keeps its job.
    const all = yield* transfer("WHSE", site, 20);
    expect(physicalAt(all)).toEqual({ [site]: 32 });
    expect(all[0]).toMatchObject({ allocated: 7, free: 25 });

    // And back again.
    expect(physicalAt(yield* transfer(site, "WHSE", 5))).toEqual({ WHSE: 5, [site]: 27 });

    // The report filters by customer, area and location range, and customer locations.
    const report = yield* rpc.customerLocationStock({ customerCode });
    expect(physicalAt(report)).toEqual({ WHSE: 5, [site]: 27 });
    const onlySites = { customerCode, customerLocationsOnly: true };
    expect(yield* rpc.customerLocationStock(onlySites)).toMatchObject([{ locationCode: site }]);
    const inArea = yield* rpc.customerLocationStock({ areaFrom: area, areaTo: area });
    expect(new Set(inArea.map((l) => l.customerCode))).toEqual(new Set([customerCode]));
    const range = { customerCode, locationFrom: site.toLowerCase(), locationTo: site };
    expect(yield* rpc.customerLocationStock(range)).toMatchObject([{ locationCode: site }]);

    // Located stock shows the bins, the customer location named as one.
    const located = yield* rpc.locatedStock({ locationCode: site });
    expect(located).toMatchObject([
      { partId, locationCustomerCode: customerCode, physical: 27, kind: "finished" },
    ]);
    expect(yield* rpc.locatedStock({ locationCode: site, stockClass: "material" })).toEqual([]);
    // It filters by the part's customer and by part number, like the By part view.
    const partNo = located[0]?.partNo ?? "";
    expect(
      yield* rpc.locatedStock({ locationCode: site, customerCode, search: partNo }),
    ).toHaveLength(1);
    expect(yield* rpc.locatedStock({ locationCode: site, customerCode: zz("C") })).toEqual([]);
    expect(yield* rpc.locatedStock({ locationCode: site, search: zz("NOPART") })).toEqual([]);
  });

  it("refuses a transfer that does not fit, and changes nothing", function* () {
    const { customerCode, partId } = yield* newItem();
    const other = yield* newItem();
    const site = yield* location(customerCode);
    const otherSite = yield* location(other.customerCode);
    yield* found(partId, 10);
    const theirs = yield* found(other.partId, 10);

    const transfer = (lines: Parameters<typeof rpc.transferCustomerLocationStock>[0]["lines"]) =>
      rpc.transferCustomerLocationStock({ customerCode, lines });
    const move = { partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 4 };

    yield* transfer([{ ...move, toLocationCode: otherSite }]).pipe(refusedAs("ValidationFailed"));
    yield* transfer([{ ...move, partId: other.partId }]).pipe(refusedAs("ValidationFailed"));
    yield* transfer([{ ...move, toLocationCode: "WHSE" }]).pipe(refusedAs("ValidationFailed"));
    yield* transfer([{ ...move, toLocationCode: "ZZNOWHERE" }]).pipe(refusedAs("UnknownReference"));
    // The first line fits, the second asks for more than there is: neither moves.
    yield* transfer([move, { ...move, quantity: 7 }]).pipe(refusedAs("InsufficientStock"));
    expect(physicalAt(yield* rpc.customerLocationStock({ customerCode }))).toEqual({ WHSE: 10 });
    yield* rpc
      .transferCustomerLocationStock({ customerCode: "ZZNOBODY", lines: [move] })
      .pipe(refusedAs("NotFound"));

    // Transfer Spec Stock cannot put another customer's part at a customer location.
    const sibling = yield* newItem({ customerCode: other.customerCode });
    yield* rpc
      .transferStock({
        palletId: theirs.id,
        quantity: 1,
        toPartId: sibling.partId,
        locationCode: site,
      })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("moves whole pallets: count and job stay, and a customer's bay takes only theirs", function* () {
    const { customerCode, partId } = yield* newItem();
    const other = yield* newItem();
    const bay = yield* location();
    const site = yield* location(customerCode);
    const pallet = yield* found(partId, 10);
    const held = yield* found(partId, 6);
    const theirs = yield* found(other.partId, 5);
    const woNo = yield* jobWithoutSteps(partId);
    yield* rpc.allocatePallet({ palletId: held.id, worksOrderNo: woNo });

    yield* rpc.movePallet({ palletId: pallet.id, locationCode: bay });
    expect(yield* rpc.movePallet({ palletId: held.id, locationCode: bay })).toMatchObject({
      id: held.id,
      locationCode: bay,
      quantity: 6,
      jobNo: woNo,
    });
    expect(physicalAt(yield* rpc.customerLocationStock({ customerCode }))).toEqual({ [bay]: 16 });

    yield* rpc.movePallet({ palletId: pallet.id, locationCode: site });
    yield* rpc
      .movePallet({ palletId: theirs.id, locationCode: site })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .movePallet({ palletId: pallet.id, locationCode: "ZZNOWHERE" })
      .pipe(refusedAs("UnknownReference"));
  });

  it("moves several pallets at once, and tells the second mover where one has gone", function* () {
    const { partId } = yield* newItem();
    const stem = zz("L").slice(0, 8);
    const [dock, rack, yard] = [
      yield* fixtures.referenceCode("location", `${stem}-D`),
      yield* fixtures.referenceCode("location", `${stem}-R`),
      yield* fixtures.referenceCode("location", `${stem}-Y`),
    ];
    const pallets = [5, 6, 7].map((quantity) => found(partId, quantity, { locationCode: dock }));
    const ids = (yield* Effect.all(pallets)).map((p) => p.id);
    const move = (moved: ReadonlyArray<number>, from: string, to: string) =>
      rpc.movePallets({ moves: moved.map((palletId) => ({ palletId, from, to })) });
    const whereabouts = Effect.map(rpc.listPallets({ partId }), (all) =>
      ids.map((id) => all.find((p) => p.id === id)!.locationCode),
    );

    const moved = yield* move(ids, dock, rack);
    expect(moved.map((p) => [p.id, p.locationCode])).toEqual(ids.map((id) => [id, rack]));
    // Undone: the same moves the other way round.
    yield* move(ids, rack, dock);
    expect(yield* whereabouts).toEqual([dock, dock, dock]);

    // Somebody else takes one to the yard; whoever still sees it on the dock is told.
    yield* rpc.movePallet({ palletId: ids[0]!, from: dock, locationCode: yard });
    yield* move(ids, dock, rack).pipe(
      refusedAs("PalletsMoved", {
        pallets: [{ palletId: ids[0], from: dock, locationCode: yard, movedBy: "ZZ Test" }],
      }),
    );
    expect(yield* whereabouts).toEqual([yard, dock, dock]);
    // Already where it was going: there is nothing to tell.
    yield* move(ids, dock, yard);
    expect(yield* whereabouts).toEqual([yard, yard, yard]);

    // A location is found however it is typed, a pallet by its number, and the audit says where.
    const typed = `${stem.toLowerCase()}-y `;
    expect(yield* rpc.listPallets({ partId, locationCode: typed })).toHaveLength(3);
    expect((yield* rpc.listPallets({ palletId: ids[1]! })).map((p) => p.quantity)).toEqual([6]);
    const audit = yield* rpc.listStockMovements({ partId });
    expect(
      audit
        .filter((m) => m.palletId === ids[0])
        .map((m) => [m.quantityDelta, m.locationCode])
        .reverse(),
    ).toEqual([
      [5, dock],
      [-5, dock],
      [5, rack],
      [-5, rack],
      [5, dock],
      [-5, dock],
      [5, yard],
    ]);
  });

  it("pages the location reports with no cap, every row once and in order", function* () {
    const { customerCode, partId } = yield* newItem();
    // Three bins of the one part, their codes in the order made.
    const stem = zz("L").slice(0, 9);
    const bins = [`${stem}1`, `${stem}2`, `${stem}3`] as const;
    for (const [i, bin] of bins.entries()) {
      yield* fixtures.referenceCode("location", bin);
      yield* found(partId, 10 + i, { locationCode: bin });
    }

    // By part (Location Stock): pages of two, the last one short.
    const byPart = yield* allPages((after) =>
      rpc.pageLocationStock({ partId, limit: 2, ...(after ? { after } : {}) }),
    );
    expect(byPart.sizes).toEqual([2, 1]);
    expect(byPart.rows).toMatchObject([
      { locationCode: bins[0], physical: 10 },
      { locationCode: bins[1], physical: 11 },
      { locationCode: bins[2], physical: 12 },
    ]);
    // The pages together are the list itself.
    expect(byPart.rows).toEqual(yield* rpc.locationStock({ partId }));

    // By warehouse bin (Located Stock), with its filters on every page.
    const byBin = yield* allPages((after) =>
      rpc.pageLocatedStock({ customerCode, limit: 2, ...(after ? { after } : {}) }),
    );
    expect(byBin.sizes).toEqual([2, 1]);
    expect(byBin.rows).toMatchObject([
      { locationCode: bins[0], partId, physical: 10 },
      { locationCode: bins[1], partId, physical: 11 },
      { locationCode: bins[2], partId, physical: 12 },
    ]);
    expect((yield* rpc.pageLocatedStock({ customerCode, stockClass: "material" })).rows).toEqual(
      [],
    );

    // Customer Location Stock.
    const byCustomer = yield* allPages((after) =>
      rpc.pageCustomerLocationStock({ customerCode, limit: 2, ...(after ? { after } : {}) }),
    );
    expect(byCustomer.sizes).toEqual([2, 1]);
    expect(physicalAt(byCustomer.rows)).toEqual({
      [bins[0]]: 10,
      [bins[1]]: 11,
      [bins[2]]: 12,
    });
    // A full page may be the last: the page after it is empty and says there is no more.
    const ranged = yield* allPages((after) =>
      rpc.pageCustomerLocationStock({
        customerCode,
        locationFrom: bins[1],
        limit: 1,
        ...(after ? { after } : {}),
      }),
    );
    expect(ranged.rows.map((l) => l.locationCode)).toEqual([bins[1], bins[2]]);
    expect(ranged.sizes).toEqual([1, 1, 0]);
    // One page holds them all when it is big enough, and has no next.
    const whole = yield* rpc.pageCustomerLocationStock({ customerCode });
    expect(whole.rows).toHaveLength(3);
    expect(whole.next).toBeNull();
  });

  it("leaves stock at a customer location out of despatch picking", function* () {
    const { customerCode, partId } = yield* newItem();
    const site = yield* location(customerCode);
    yield* salesOrder(customerCode, [{ partId, orderType: "sales_only" }]);
    yield* found(partId, 30);
    yield* found(partId, 40);
    yield* rpc.transferCustomerLocationStock({
      customerCode,
      lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 40 }],
    });

    const [line] = yield* rpc.listDespatchableLines({ customerCode });
    expect(line).toMatchObject({ freeStock: 30 });
  });

  it.rolledBack("plans no delivery from stock already at the customer", function* () {
    const { customerCode, partId } = yield* newItem();
    const site = yield* location(customerCode);
    const due = day("2090-01-05");
    const { lineId } = yield* salesOrder(customerCode, [{ partId, quantity: 50, dueOn: due }]);
    const truckCode = zz("T");
    yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
      VALUES (${truckCode}, 'ZZ Truck', 12, 20000)`;
    const { tripNo } = yield* rpc.createTrip({ tripDate: due, truckCode });
    yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [lineId] });
    yield* found(partId, 50);

    const figures = Effect.gen(function* () {
      const rows = yield* rpc.deliverySchedule({ from: due, to: due });
      const row = rows.find((r) => r.salesOrderLineId === lineId)!;
      const { stages } = yield* rpc.ordersByStage({ customerCode });
      const sheet = yield* rpc.getTripSheet({ tripNo });
      return {
        free: row.freeStock,
        covered: row.covered,
        readyToShip: stages.find((s) => s.stage === "ready_to_ship")!.orders,
        toPick: sheet.items[0]!.pallets.length,
      };
    });
    expect(yield* figures).toEqual({ free: 50, covered: true, readyToShip: 1, toPick: 1 });
    yield* rpc.transferCustomerLocationStock({
      customerCode,
      lines: [{ partId, fromLocationCode: "WHSE", toLocationCode: site, quantity: 50 }],
    });
    expect(yield* figures).toEqual({ free: 0, covered: false, readyToShip: 0, toPick: 0 });
  });
});
