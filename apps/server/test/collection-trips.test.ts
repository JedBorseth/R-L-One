import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { asRoles, fixtures, refusedAs, rpc, suite, takeNumbers, update, zz } from "./support.ts";
import {
  goodsToCollect,
  newCollectionTrip,
  newTruck,
  PLANT,
  testDate,
} from "./transport-records.ts";

/**
 * Collection trips (OrderlineBOX PCKm031) and the collection schedule's status and trip
 * (PCKe019): docs/transport.md, "Collection trips".
 */

/** The PO lines a collection trip is to collect, in its order. */
const linesOn = (tripNo: number) =>
  Effect.map(rpc.getCollectionTrip({ tripNo }), (trip) => trip.collections.map((c) => c.poLineId));

/** Where each line of a PO stands on the collection schedule. */
const statusesOf = (poNo: number) =>
  Effect.map(rpc.listPurchaseOrderLines({ poNo }), (lines) => lines.map((l) => l.collectionStatus));

suite("collection trips", (it) => {
  it("plans PO lines onto a collection trip that the delivery screens don't show", function* () {
    const date = testDate();
    const lorry = yield* newTruck();
    const a = yield* goodsToCollect(2, date);
    const b = yield* goodsToCollect(1, date);

    const trip = yield* newCollectionTrip(date, lorry, [b.id, a.id]);
    const { tripNo } = trip;
    expect(trip).toMatchObject({
      status: "planned",
      tripDate: date,
      driverCode: lorry.usualDriverCode,
      suppliers: 2,
      pallets: 2,
      collections: [
        {
          seq: 1,
          poLineId: b.id,
          supplierCode: b.supplierCode,
          outstandingQty: 10,
          pallets: 1,
          palletsSet: false,
          collectionStatus: "on_order",
        },
        { seq: 2, poLineId: a.id, supplierCode: a.supplierCode },
      ],
    });

    // The schedule shows the trip and its date per line.
    expect(yield* rpc.listPurchaseOrderLines({ poNo: a.poNo })).toMatchObject([
      { id: a.id, collectionTripNo: tripNo, collectionTripDate: date },
      { id: a.ids[1], collectionTripNo: null, collectionTripDate: null },
    ]);

    // Where to collect is for staff who see contacts; the shop floor sees whose it is.
    yield* update(
      "suppliers",
      { code: b.supplierCode },
      { addressLines: ["7 ZZ Road"], phone: "604-555-0105" },
    );
    yield* update("trips", { tripNo }, { notes: "ZZ ring 604-555-0106" });
    const seen = yield* rpc.getCollectionTrip({ tripNo }).pipe(asRoles(["readonly"]));
    expect(seen.notes).toBe("ZZ ring 604-555-0106");
    expect(seen.collections[0]!.collectFrom).toMatchObject({
      lines: ["7 ZZ Road"],
      phone: "604-555-0105",
    });
    const floor = yield* rpc.getCollectionTrip({ tripNo }).pipe(asRoles(["shopfloor"]));
    expect(floor.notes).toBe("ZZ ring [contact hidden]");
    expect(floor.collections[0]).toMatchObject({
      supplierCode: b.supplierCode,
      collectFrom: { lines: [], phone: "" },
    });

    // The delivery trips leave it alone.
    // (Another test file may have a delivery trip on the same made-up day.)
    const boardTrips = (yield* rpc.getTripBoard({ date })).trips;
    const dayTrips = yield* rpc.listTrips({ from: date, to: date });
    expect([...boardTrips, ...dayTrips].map((t) => t.tripNo)).not.toContain(tripNo);
    yield* rpc.getTrip({ tripNo }).pipe(refusedAs("NotFound"));
    const listed = yield* rpc.listCollectionTrips({ from: date, to: date });
    expect(listed.map((t) => t.tripNo)).toEqual([tripNo]);

    // Reorder with pallets set by hand, then add from the schedule at the end.
    const reordered = yield* rpc.setTripCollections({
      tripNo,
      collections: [{ poLineId: a.id, pallets: 3 }, { poLineId: b.id }],
    });
    expect(reordered.collections).toMatchObject([
      { poLineId: a.id, pallets: 3, palletsSet: true },
      { poLineId: b.id, pallets: 1, palletsSet: false },
    ]);
    const last = [a.ids[1]!];
    yield* rpc.planCollections({ tripNo, poLineIds: last });
    expect(yield* linesOn(tripNo)).toEqual([a.id, b.id, a.ids[1]]);
    expect((yield* rpc.getCollectionTrip({ tripNo })).pallets).toBe(5);

    // A line moves from one planned trip to another, and comes off with null.
    const other = yield* newCollectionTrip(date, lorry);
    yield* rpc.planCollections({ tripNo: other.tripNo, poLineIds: last });
    expect(yield* linesOn(other.tripNo)).toEqual(last);
    yield* rpc.planCollections({ tripNo: null, poLineIds: last });
    expect(yield* linesOn(other.tripNo)).toEqual([]);
    yield* rpc.deleteCollectionTrip({ tripNo: other.tripNo });
  });

  it("marks its lines collected when it is done, and locks it while out", function* () {
    const date = testDate();
    const lorry = yield* newTruck();
    const a = yield* goodsToCollect(2, date);

    const empty = yield* newCollectionTrip(date, lorry);
    yield* rpc
      .setCollectionTripStatus({ tripNo: empty.tripNo, status: "dispatched" })
      .pipe(refusedAs("InvalidState", { message: "The trip has nothing to collect" }));

    const { tripNo, driverCode } = yield* newCollectionTrip(date, lorry, [a.id], {
      driverCode: null,
    });
    expect(driverCode).toBeNull();
    const out = yield* rpc.setCollectionTripStatus({ tripNo, status: "dispatched" });
    expect(out).toMatchObject({ status: "dispatched", dispatchedAt: expect.any(Date) });

    // Locked while out: no changes, no delete, its line stays.
    const locked = refusedAs("InvalidState");
    yield* rpc.setTripCollections({ tripNo, collections: [] }).pipe(locked);
    yield* rpc.updateCollectionTrip({ tripNo, notes: "ZZ" }).pipe(locked);
    yield* rpc.deleteCollectionTrip({ tripNo }).pipe(locked);
    yield* rpc.planCollections({ tripNo: empty.tripNo, poLineIds: [a.id] }).pipe(locked);
    yield* rpc.planCollections({ tripNo: null, poLineIds: [a.id] }).pipe(locked);

    const done = yield* rpc.setCollectionTripStatus({ tripNo, status: "done" });
    expect(done.collections[0]!.collectionStatus).toBe("collected");
    const [line] = yield* rpc.listPurchaseOrderLines({
      poNo: a.poNo,
      collectionStatuses: ["collected"],
    });
    expect(line).toMatchObject({ id: a.id, collectionTripNo: tripNo });

    // A received line has nothing left to collect.
    yield* rpc.receiveGoods({ poNo: a.poNo, lines: [{ poLineId: a.ids[1]!, quantity: 10 }] });
    yield* rpc
      .planCollections({ tripNo: empty.tripNo, poLineIds: [a.ids[1]!] })
      .pipe(refusedAs("InvalidState", "nothing left to collect"));
  });

  it("collects a line in part, and puts the rest on a second trip", function* () {
    const date = testDate();
    const lorry = yield* newTruck();
    const { id, poNo } = yield* goodsToCollect(1, date);
    const schedule = Effect.map(rpc.listPurchaseOrderLines({ poNo }), (lines) => lines[0]);
    const plan = (tripNo: number | null) => rpc.planCollections({ tripNo, poLineIds: [id] });
    const collections = (tripNo: number) =>
      Effect.map(rpc.getCollectionTrip({ tripNo }), (trip) => trip.collections);

    // The first trip is to fetch 6 of the 10.
    const first = yield* newCollectionTrip(date, lorry, [id]);
    expect(first.collections[0]).toMatchObject({ tripQty: 10, tripQtySet: false });
    const six = yield* rpc.setTripCollections({
      tripNo: first.tripNo,
      collections: [{ poLineId: id, quantity: 6 }],
    });
    expect(six.collections[0]).toMatchObject({ tripQty: 6, tripQtySet: true, collectedQty: null });

    // While it is out, the line can't go on another trip.
    yield* rpc.setCollectionTripStatus({ tripNo: first.tripNo, status: "dispatched" });
    const second = yield* newCollectionTrip(date, lorry);
    yield* plan(second.tripNo).pipe(refusedAs("InvalidState", "which has left"));

    // Done: it collected 6. The line is not Collected, and 4 are left to collect.
    const done = yield* rpc.setCollectionTripStatus({ tripNo: first.tripNo, status: "done" });
    expect(done.collections[0]).toMatchObject({ collectedQty: 6, tripQty: 6 });
    expect(yield* schedule).toMatchObject({
      collectionStatus: "on_order",
      collectionTripNo: first.tripNo,
      collectionTripCollected: true,
      toCollectQty: 4,
    });

    // The rest goes on the second trip; the first keeps the line and what it collected.
    yield* plan(second.tripNo);
    expect((yield* collections(second.tripNo))[0]).toMatchObject({
      tripQty: 4,
      collectedQty: null,
      otherTripNos: [first.tripNo],
    });
    expect(yield* schedule).toMatchObject({
      collectionTripNo: second.tripNo,
      collectionTripCollected: false,
    });
    expect((yield* collections(first.tripNo))[0]).toMatchObject({
      tripQty: 6,
      collectedQty: 6,
      otherTripNos: [second.tripNo],
    });

    // Booking in the 6 collected does not change what is left to fetch.
    yield* rpc.receiveGoods({ poNo, lines: [{ poLineId: id, quantity: 6 }] });
    expect((yield* collections(second.tripNo))[0]!.tripQty).toBe(4);

    // Taking it off the second trip leaves the first alone.
    yield* plan(null);
    expect(yield* linesOn(second.tripNo)).toEqual([]);
    expect(yield* linesOn(first.tripNo)).toEqual([id]);

    // Back on it and done: nothing is left, and the line is Collected.
    yield* plan(second.tripNo);
    yield* rpc.setCollectionTripStatus({ tripNo: second.tripNo, status: "dispatched" });
    yield* rpc.setCollectionTripStatus({ tripNo: second.tripNo, status: "done" });
    expect(yield* schedule).toMatchObject({
      collectionStatus: "collected",
      collectionTripNo: second.tripNo,
      toCollectQty: 0,
    });
    const third = yield* newCollectionTrip(date, lorry);
    yield* plan(third.tripNo).pipe(refusedAs("InvalidState", "nothing left to collect"));
  });

  it("records what a driver collected when it was only part", function* () {
    const date = testDate();
    const { id, poNo } = yield* goodsToCollect(1, date);
    yield* rpc.setCollectionStatuses({ changes: [{ poLineId: id, status: "ready" }] });
    const { tripNo } = yield* newCollectionTrip(date, yield* newTruck(), [id]);
    // Never more than the trip was to collect.
    yield* rpc.confirmCollection({ tripNo, poLineId: id, collected: true, quantity: 11 }).pipe(
      refusedAs("ValidationFailed", {
        message: "Only 10 is to be collected on this trip, not 11",
      }),
    );
    // Its only line is picked up, so the trip is done; the line is still ready for the rest.
    expect(
      yield* rpc.confirmCollection({ tripNo, poLineId: id, collected: true, quantity: 3 }),
    ).toMatchObject({
      status: "done",
      collections: [{ collectedQty: 3, tripQty: 3, collectionStatus: "ready" }],
    });
    const [line] = yield* rpc.listPurchaseOrderLines({ poNo });
    expect(line).toMatchObject({ toCollectQty: 7, collectionTripCollected: true });

    // Not collected after all: nothing recorded, and the trip is back on the road.
    expect(yield* rpc.confirmCollection({ tripNo, poLineId: id, collected: false })).toMatchObject({
      status: "dispatched",
      collections: [{ collectedQty: null, tripQty: 10 }],
    });
  });

  it("keeps a line's pallets by pallet type", function* () {
    const date = testDate();
    const a = yield* goodsToCollect(2, date);
    const std = yield* fixtures.referenceCode("pallet_type", zz("PS").slice(0, 20));
    const half = yield* fixtures.referenceCode("pallet_type", zz("PH").slice(0, 20));
    const { tripNo } = yield* newCollectionTrip(date, yield* newTruck(), a.ids);
    type Collections = Parameters<typeof rpc.setTripCollections>[0]["collections"];
    const set = (...collections: Collections) => rpc.setTripCollections({ tripNo, collections });
    const of = (palletTypeCode: string, pallets: number) => ({ palletTypeCode, pallets });

    const typed = yield* set(
      { poLineId: a.id, palletTypes: [of(std, 2), of(half, 1)] },
      { poLineId: a.ids[1]! },
    );
    expect(typed.collections[0]).toMatchObject({ pallets: 3, palletsSet: true });
    expect(
      [...typed.collections[0]!.palletTypes]
        .map((t) => [t.palletTypeCode, t.pallets, t.description])
        .sort(),
    ).toEqual(
      [
        [std, 2, `Test pallet ${std}`],
        [half, 1, `Test pallet ${half}`],
      ].sort(),
    );
    expect(typed.pallets).toBe(4);

    // Reordering keeps them.
    const reordered = yield* set({ poLineId: a.ids[1]! }, { poLineId: a.id });
    expect(reordered.collections[1]).toMatchObject({ poLineId: a.id, pallets: 3 });
    expect(reordered.collections[1]!.palletTypes).toHaveLength(2);

    // Refused: pallets that are not the types' total, a code that is no pallet type, one twice.
    const refused = refusedAs("ValidationFailed");
    yield* set({ poLineId: a.id, pallets: 5, palletTypes: [of(std, 2)] }).pipe(refused);
    const unknown = zz("NOPE").slice(0, 20);
    yield* set({ poLineId: a.id, palletTypes: [of(unknown, 1)] }).pipe(refused);
    yield* set({ poLineId: a.id, palletTypes: [of(std, 1), of(std, 1)] }).pipe(refused);

    // A count by hand drops the types; null goes back to the estimate.
    const counted = yield* set({ poLineId: a.id, pallets: 2 });
    expect(counted.collections[0]).toMatchObject({ pallets: 2, palletsSet: true, palletTypes: [] });
    const cleared = yield* set({ poLineId: a.id, pallets: null });
    expect(cleared.collections[0]).toMatchObject({ pallets: 1, palletsSet: false });
  });

  it("records the collection schedule's statuses and filters on them", function* () {
    const { ids, poNo } = yield* goodsToCollect(3, testDate());
    yield* rpc.setCollectionStatuses({
      changes: [
        { poLineId: ids[0]!, status: "ready" },
        { poLineId: ids[1]!, status: "late" },
      ],
    });
    expect(yield* statusesOf(poNo)).toEqual(["ready", "late", "on_order"]);
    const readyOrLate = yield* rpc.listPurchaseOrderLines({
      poNo,
      collectionStatuses: ["ready", "late"],
    });
    expect(readyOrLate.map((l) => l.id)).toEqual([ids[0], ids[1]]);

    yield* rpc
      .setCollectionStatuses({
        changes: [
          { poLineId: ids[2]!, status: "ready" },
          { poLineId: 2_000_000_000, status: "ready" },
        ],
      })
      .pipe(refusedAs("NotFound"));
    // Nothing was half-written.
    expect(yield* statusesOf(poNo)).toEqual(["ready", "late", "on_order"]);
  });

  it("shows a driver their collections, which they confirm on the phone", function* () {
    const date = testDate();
    const lorry = yield* newTruck();
    const a = yield* goodsToCollect(2, date);
    const { tripNo } = yield* newCollectionTrip(date, lorry, a.ids);
    const confirm = (poLineId: number, collected: boolean) =>
      rpc.confirmCollection({ tripNo, poLineId, collected });

    const day = yield* rpc.getDriverDay({ date, driverCode: lorry.usualDriverCode! });
    expect(day.trips).toEqual([]);
    expect(day.collectionTrips.map((t) => [t.tripNo, t.collections.length])).toEqual([[tripNo, 2]]);

    // The first pick-up puts the trip on the road; the last brings it home.
    expect(yield* confirm(a.id, true)).toMatchObject({
      status: "dispatched",
      collections: [{ collectionStatus: "collected" }, { collectionStatus: "on_order" }],
    });
    expect(yield* confirm(a.ids[1]!, true)).toMatchObject({
      status: "done",
      doneAt: expect.any(Date),
    });

    // Not collected after all: the line is ready again and the trip back on the road.
    expect(yield* confirm(a.ids[1]!, false)).toMatchObject({ status: "dispatched", doneAt: null });
    expect(yield* statusesOf(a.poNo)).toEqual(["collected", "ready"]);

    // A line not on the trip is not found.
    const other = yield* goodsToCollect(1, date);
    yield* confirm(other.id, true).pipe(refusedAs("NotFound"));
  });

  it.rolledBack("leaves a truck out collecting that day out of Plan the day", function* () {
    yield* takeNumbers;
    const settings = yield* rpc.getTransportSettings();
    yield* rpc.updateTransportSettings({ ...settings, plantLocation: PLANT });
    const date = testDate();
    const lorry = yield* newTruck();
    const { id } = yield* goodsToCollect(1, date);
    const { tripNo } = yield* newCollectionTrip(date, lorry, [id]);

    expect((yield* rpc.planTrips({ date })).collecting).toContainEqual({
      truckCode: lorry.code,
      truckName: lorry.name,
      tripNo,
    });
    // Named, it plans with the truck anyway.
    const named = yield* rpc.planTrips({ date, truckCodes: [lorry.code] });
    expect(named.collecting.map((c) => c.truckCode)).toContain(lorry.code);

    // Back from collecting, it runs again.
    yield* rpc.setCollectionTripStatus({ tripNo, status: "dispatched" });
    yield* rpc.setCollectionTripStatus({ tripNo, status: "done" });
    const after = yield* rpc.planTrips({ date });
    expect(after.collecting.map((c) => c.truckCode)).not.toContain(lorry.code);
  });

  it.rolledBack("shows the zone and colour of the collection address's post code", function* () {
    const date = testDate();
    const a = yield* goodsToCollect(1, date);
    const zone = yield* fixtures.referenceCode("zone", zz("Z"));
    const prefix = zz("P").slice(0, 6);
    const postcode = `${prefix.slice(0, 3)} ${prefix.slice(3)}9`;
    yield* update("suppliers", { code: a.supplierCode }, { postcode });
    yield* rpc.saveDeliveryPostCode({
      postcode: prefix,
      allCodes: true,
      zoneCode: zone,
      colour: "green",
    });
    const [line] = yield* rpc.listPurchaseOrderLines({ poNo: a.poNo });
    expect(line).toMatchObject({ zoneCode: zone, postcodeColour: "green" });

    // A supplier whose post code no entry covers has neither.
    const b = yield* goodsToCollect(1, date);
    const [plain] = yield* rpc.listPurchaseOrderLines({ poNo: b.poNo });
    expect(plain).toMatchObject({ zoneCode: null, postcodeColour: null });
  });
});
