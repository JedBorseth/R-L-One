import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { asRoles, refusedAs, rpc, suite, takeNumbers } from "./support.ts";
import {
  customerAt,
  goodsToCollect,
  newCollectionTrip,
  newTrip,
  newTruck,
  PLANT,
  shipPallets,
  signedFor,
  testDate,
} from "./transport-records.ts";

/**
 * Collection stops on delivery trips (docs/transport.md, "Collection stops"): a pick-up from a
 * supplier placed among a delivery trip's drops, collected and booked in as a collection
 * trip's lines are.
 */

const TOWN = { lat: 49.1, lng: -122.2 };

const setPlant = Effect.gen(function* () {
  const settings = yield* rpc.getTransportSettings();
  yield* rpc.updateTransportSettings({ ...settings, plantLocation: PLANT });
});

suite("collection stops", (it) => {
  it.rolledBack(
    "places a pick-up among the drops, with its time, load and schedule entry",
    function* () {
      yield* takeNumbers;
      yield* setPlant;
      const date = testDate();
      const c = yield* customerAt(TOWN);
      const first = yield* shipPallets(c, date, { pallets: 2 });
      const second = yield* shipPallets(c, date, { pallets: 2 });
      const { supplierCode, poNo, ids, id } = yield* goodsToCollect(2, date);
      const { tripNo } = yield* newTrip(date, yield* newTruck({ floorSpots: 4 }), [first, second]);

      // Not on the map yet: the stop works, with no time.
      const added = yield* rpc.saveTripPickup({
        tripNo,
        supplierCode,
        afterStops: 1,
        notes: "ZZ dock 3",
        collections: [{ poLineId: id }, { poLineId: ids[1]! }],
      });
      expect(added.pickups).toHaveLength(1);
      const pickupId = added.pickups[0]!.pickupId;
      expect(added.pickups[0]).toMatchObject({
        afterStops: 1,
        supplierCode,
        supplierAddressId: null,
        location: null,
        arriveAt: null,
        notes: "ZZ dock 3",
        pallets: 2,
        collections: [{ poLineId: id }, { poLineId: ids[1] }],
      });
      // The drops keep their numbers and times.
      expect(added.stops).toMatchObject([
        { seq: 1, despatchNo: first },
        { seq: 2, despatchNo: second },
      ]);
      expect(added.stops.every((s) => s.arriveAt !== null)).toBe(true);
      // Fullest when it leaves: 4 spots; after the first drop 2, plus 2 picked up.
      expect(added.spotsUsed).toBe(4);

      // On the map, it is timed between the drops and the load peaks after it.
      yield* rpc.updateSupplier({ code: supplierCode, location: { lat: 49.3, lng: -122.6 } });
      const moved = yield* rpc.setTripStops({
        tripNo,
        stops: [{ despatchNo: first }, { despatchNo: second }],
        pickups: [{ pickupId, afterStops: 0 }],
      });
      expect(moved.pickups[0]).toMatchObject({ afterStops: 0, location: { lat: 49.3 } });
      expect(moved.pickups[0]!.arriveAt).not.toBeNull();
      expect(moved.pickups[0]!.arriveAt! < moved.stops[0]!.arriveAt!).toBe(true);
      // 4 aboard when it leaves, 6 after the pick-up: over the truck.
      expect(moved.spotsUsed).toBe(6);

      // Reordering the drops alone keeps the pick-up before the first.
      const swapped = yield* rpc.setTripStops({
        tripNo,
        stops: [{ despatchNo: second }, { despatchNo: first }],
      });
      expect(swapped.pickups[0]!.afterStops).toBe(0);
      yield* rpc
        .setTripStops({ tripNo, stops: [{ despatchNo: first }], pickups: [] })
        .pipe(refusedAs("ValidationFailed"));

      // The schedule shows the lines on the delivery trip.
      const onTrip = { collectionTripNo: tripNo, collectionTripKind: "delivery" };
      expect(yield* rpc.listPurchaseOrderLines({ poNo })).toMatchObject([onTrip, onTrip]);

      // Staff who don't see contacts get the supplier's name only.
      const floor = yield* rpc.getTrip({ tripNo }).pipe(asRoles(["shopfloor"]));
      expect(floor.pickups[0]).toMatchObject({ location: null, collectFrom: { lines: [] } });

      // Edited down to one line; the other is free for another trip.
      const edit = (line: { poLineId: number; pallets?: number }) =>
        rpc.saveTripPickup({
          tripNo,
          pickupId,
          supplierCode,
          collections: [line],
        });
      expect(
        (yield* edit({ poLineId: ids[1]!, pallets: 3 })).pickups[0]!.collections,
      ).toMatchObject([{ poLineId: ids[1], pallets: 3 }]);
      const [freed] = yield* rpc.listPurchaseOrderLines({ poNo });
      expect(freed!.collectionTripNo).toBeNull();

      // Lines must be the supplier's.
      const elsewhere = yield* goodsToCollect(1, date);
      yield* edit({ poLineId: elsewhere.id }).pipe(refusedAs("ValidationFailed"));

      const removed = yield* rpc.removeTripPickup({ tripNo, pickupId });
      expect(removed).toMatchObject({ pickups: [], spotsUsed: 4 });
    },
  );

  it("plans lines onto a delivery trip from the schedule, one trip of either kind", function* () {
    const date = testDate();
    const lorry = yield* newTruck();
    const drop = yield* shipPallets(yield* customerAt(TOWN), date);
    const { tripNo } = yield* newTrip(date, lorry, [drop]);
    const a = yield* goodsToCollect(1, date);
    const a2 = yield* goodsToCollect(1, date, a.supplierCode);
    const b = yield* goodsToCollect(1, date);

    // Lines of one supplier share its stop; another supplier gets a stop after the last.
    yield* rpc.planCollections({ tripNo, poLineIds: [a.id] });
    yield* rpc.planCollections({ tripNo, poLineIds: [a2.id, b.id] });
    const stops = Effect.map(rpc.getTrip({ tripNo }), ({ pickups }) =>
      pickups.map((p) => [p.supplierCode, p.afterStops, p.collections.length]),
    );
    expect(yield* stops).toEqual([
      [a.supplierCode, 1, 2],
      [b.supplierCode, 1, 1],
    ]);

    // A line moves to a collection trip, and the stop it leaves empty goes.
    const run = yield* newCollectionTrip(date, lorry);
    const collecting = Effect.map(rpc.getCollectionTrip({ tripNo: run.tripNo }), (trip) =>
      trip.collections.map((l) => l.poLineId),
    );
    yield* rpc.planCollections({ tripNo: run.tripNo, poLineIds: [b.id] });
    expect(yield* stops).toEqual([[a.supplierCode, 1, 2]]);
    expect(yield* collecting).toEqual([b.id]);
    // The collection trip's own screens don't list the delivery trip.
    const runs = yield* rpc.listCollectionTrips({ from: date, to: date });
    expect(runs.map((t) => t.tripNo)).toEqual([run.tripNo]);

    // And back again, from the collection trip onto the delivery trip.
    yield* rpc.planCollections({ tripNo, poLineIds: [b.id] });
    expect(yield* collecting).toEqual([]);
  });

  it("is collected from driver mode and booked in when the truck is back", function* () {
    const date = testDate();
    const lorry = yield* newTruck();
    const drop = yield* shipPallets(yield* customerAt(TOWN), date);
    const { supplierCode, poNo, ids, id } = yield* goodsToCollect(2, date);
    const { tripNo } = yield* newTrip(date, lorry, [drop]);
    yield* rpc.saveTripPickup({ tripNo, supplierCode, collections: [{ poLineId: id }] });

    const day = yield* rpc.getDriverDay({ date, driverCode: lorry.usualDriverCode! });
    expect(day.trips[0]!.pickups[0]!.collections[0]!.poLineId).toBe(id);
    expect(day.collectionTrips).toEqual([]);

    // Collected first: the trip is out, not done while the drop is still to deliver.
    const picked = yield* rpc.confirmCollection({
      tripNo,
      poLineId: id,
      collected: true,
      quantity: 6,
    });
    expect(picked.status).toBe("dispatched");
    expect(picked.collections[0]).toMatchObject({ collectedQty: 6 });
    const delivered = yield* rpc.recordDelivery(signedFor({ tripNo, despatchNo: drop }));
    expect(delivered.status).toBe("done");
    // Part collected: the rest is still to come, ready for another trip.
    const [line] = yield* rpc.listPurchaseOrderLines({ poNo });
    expect(line).toMatchObject({ toCollectQty: 4, collectionTripCollected: true });

    // Marked done by the office, its lines are collected as a collection trip's are.
    const other = yield* newTrip(date, lorry);
    const second = yield* rpc.saveTripPickup({
      tripNo: other.tripNo,
      supplierCode,
      collections: [{ poLineId: ids[1]! }],
    });
    const setStatus = (status: "planned" | "dispatched" | "done") =>
      rpc.setTripStatus({ tripNo: other.tripNo, status });
    yield* setStatus("dispatched");
    yield* rpc
      .removeTripPickup({ tripNo: other.tripNo, pickupId: second.pickups[0]!.pickupId })
      .pipe(refusedAs("InvalidState"));
    expect((yield* setStatus("done")).pickups[0]!.collections[0]).toMatchObject({
      collectedQty: 10,
      collectionStatus: "collected",
    });
    yield* setStatus("dispatched").pipe(
      Effect.andThen(setStatus("planned")),
      refusedAs("InvalidState"),
    );
  });

  it.rolledBack(
    "plan the day keeps a trip with a collection stop and its truck in the fleet",
    function* () {
      yield* takeNumbers;
      yield* setPlant;
      const date = testDate();
      const lorry = yield* newTruck();
      const c = yield* customerAt(TOWN);
      const onTrip = yield* shipPallets(c, date);
      const waiting = yield* shipPallets(c, date);
      const { supplierCode, id } = yield* goodsToCollect(1, date);
      const { tripNo } = yield* newTrip(date, lorry, [onTrip]);
      yield* rpc.saveTripPickup({ tripNo, supplierCode, collections: [{ poLineId: id }] });

      const preview = yield* rpc.planTrips({ date, truckCodes: [lorry.code] });
      expect(preview).toMatchObject({ collecting: [], kept: [tripNo] });
      expect(preview.trips.flatMap((t) => t.despatchNos)).toEqual([waiting]);

      yield* rpc.planTrips({ date, truckCodes: [lorry.code], apply: true });
      const kept = yield* rpc.getTrip({ tripNo });
      expect(kept.stops.map((s) => s.despatchNo)).toEqual([onTrip]);
      expect(kept.pickups).toHaveLength(1);
    },
  );
});
