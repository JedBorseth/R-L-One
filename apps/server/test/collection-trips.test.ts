import { expect, layer } from "@effect/vitest";
import {
  CollectionTripRpcs,
  type IsoDate,
  PurchasingRpcs,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { CollectionTripHandlers } from "../src/transport/collectionTripHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Collection trips (OrderlineBOX PCKm031) and the collection schedule's status and trip
 * (PCKe019): docs/transport.md, "Collection trips".
 */

/** A date of its own for each test, far from any real one. */
const testDate = (): IsoDate => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}` as IsoDate;
};

const truck = Effect.gen(function* () {
  const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
  const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
  return yield* setup.saveTruck({
    code: zz("T"),
    name: "ZZ Truck",
    floorSpots: 10,
    maxWeightLb: 20000,
    usualDriverCode: driver.code,
  });
}).pipe(Effect.orDie);

/** A sundry PO from a new supplier with `n` lines due on `due`; their ids. */
const poLines = (n: number, due: IsoDate) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(PurchasingRpcs);
    const supplierCode = yield* fixtures.supplier();
    const po = yield* client.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: Array.from({ length: n }, (_, i) => ({
        description: `ZZ goods ${i + 1}`,
        quantity: 10,
        price: 1,
        dueOn: due,
      })),
    });
    return { supplierCode, poNo: po.poNo, ids: po.lines.map((l) => l.id) };
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      CollectionTripHandlers,
      TripHandlers,
      TransportSetupHandlers,
      PurchasingHandlers,
    ),
  ),
)("collection trips", (it) => {
  it.effect("plans PO lines onto a collection trip that the delivery screens don't show", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const delivery = yield* RpcTest.makeClient(TripRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const lorry = yield* truck;
      const a = yield* poLines(2, date);
      const b = yield* poLines(1, date);

      const trip = yield* rpc.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
        poLineIds: [b.ids[0]!, a.ids[0]!],
      });
      expect(trip).toMatchObject({
        status: "planned",
        tripDate: date,
        driverCode: lorry.usualDriverCode,
        suppliers: 2,
        pallets: 2,
      });
      expect(trip.collections.map((c) => [c.seq, c.poLineId, c.supplierCode])).toEqual([
        [1, b.ids[0], b.supplierCode],
        [2, a.ids[0], a.supplierCode],
      ]);
      expect(trip.collections[0]).toMatchObject({
        outstandingQty: 10,
        pallets: 1,
        palletsSet: false,
        collectionStatus: "on_order",
      });

      // The schedule shows the trip and its date per line.
      const lines = yield* purchasing.listPurchaseOrderLines({ poNo: a.poNo });
      expect(lines.map((l) => [l.id, l.collectionTripNo, l.collectionTripDate])).toEqual([
        [a.ids[0], trip.tripNo, date],
        [a.ids[1], null, null],
      ]);

      // The delivery trips leave it alone.
      expect((yield* delivery.getTripBoard({ date })).trips).toEqual([]);
      expect(yield* delivery.listTrips({ from: date, to: date })).toEqual([]);
      expect((yield* delivery.getTrip({ tripNo: trip.tripNo }).pipe(Effect.flip))._tag).toBe(
        "NotFound",
      );
      const listed = yield* rpc.listCollectionTrips({ from: date, to: date });
      expect(listed.map((t) => t.tripNo)).toEqual([trip.tripNo]);

      // Reorder with pallets set by hand, then add from the schedule at the end.
      const reordered = yield* rpc.setTripCollections({
        tripNo: trip.tripNo,
        collections: [{ poLineId: a.ids[0]!, pallets: 3 }, { poLineId: b.ids[0]! }],
      });
      expect(reordered.collections.map((c) => [c.poLineId, c.pallets, c.palletsSet])).toEqual([
        [a.ids[0], 3, true],
        [b.ids[0], 1, false],
      ]);
      yield* rpc.planCollections({ tripNo: trip.tripNo, poLineIds: [a.ids[1]!] });
      const after = yield* rpc.getCollectionTrip({ tripNo: trip.tripNo });
      expect(after.collections.map((c) => c.poLineId)).toEqual([a.ids[0], b.ids[0], a.ids[1]]);
      expect(after.pallets).toBe(5);

      // A line moves from one planned trip to another, and comes off with null.
      const other = yield* rpc.createCollectionTrip({ tripDate: date, truckCode: lorry.code });
      yield* rpc.planCollections({ tripNo: other.tripNo, poLineIds: [a.ids[1]!] });
      expect(
        (yield* rpc.getCollectionTrip({ tripNo: other.tripNo })).collections.map((c) => c.poLineId),
      ).toEqual([a.ids[1]]);
      yield* rpc.planCollections({ tripNo: null, poLineIds: [a.ids[1]!] });
      expect((yield* rpc.getCollectionTrip({ tripNo: other.tripNo })).collections).toEqual([]);
      yield* rpc.deleteCollectionTrip({ tripNo: other.tripNo });
    }),
  );

  it.effect("marks its lines collected when it is done, and locks it while out", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const lorry = yield* truck;
      const a = yield* poLines(2, date);

      const empty = yield* rpc.createCollectionTrip({ tripDate: date, truckCode: lorry.code });
      const refused = yield* rpc
        .setCollectionTripStatus({ tripNo: empty.tripNo, status: "dispatched" })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: "The trip has nothing to collect",
      });

      const trip = yield* rpc.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
        driverCode: null,
        poLineIds: [a.ids[0]!],
      });
      expect(trip.driverCode).toBeNull();
      const out = yield* rpc.setCollectionTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
      expect(out.status).toBe("dispatched");
      expect(out.dispatchedAt).not.toBeNull();

      // Locked while out: no changes, no delete, its line stays.
      for (const attempt of [
        rpc.setTripCollections({ tripNo: trip.tripNo, collections: [] }),
        rpc.updateCollectionTrip({ tripNo: trip.tripNo, notes: "ZZ" }),
        rpc.deleteCollectionTrip({ tripNo: trip.tripNo }),
        rpc.planCollections({ tripNo: empty.tripNo, poLineIds: [a.ids[0]!] }),
        rpc.planCollections({ tripNo: null, poLineIds: [a.ids[0]!] }),
      ] as const) {
        expect(((yield* Effect.flip(attempt)) as { _tag: string })._tag).toBe("InvalidState");
      }

      const done = yield* rpc.setCollectionTripStatus({ tripNo: trip.tripNo, status: "done" });
      expect(done.collections[0]!.collectionStatus).toBe("collected");
      const [line] = yield* purchasing.listPurchaseOrderLines({
        poNo: a.poNo,
        collectionStatuses: ["collected"],
      });
      expect(line).toMatchObject({ id: a.ids[0], collectionTripNo: trip.tripNo });

      // A received line has nothing left to collect.
      yield* purchasing.receiveGoods({
        poNo: a.poNo,
        lines: [{ poLineId: a.ids[1]!, quantity: 10 }],
      });
      const full = yield* rpc
        .planCollections({ tripNo: empty.tripNo, poLineIds: [a.ids[1]!] })
        .pipe(Effect.flip);
      expect(full).toMatchObject({ _tag: "InvalidState" });
      expect((full as { message: string }).message).toContain("nothing left to collect");
    }),
  );

  it.effect("records the collection schedule's statuses and filters on them", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const a = yield* poLines(3, date);
      yield* rpc.setCollectionStatuses({
        changes: [
          { poLineId: a.ids[0]!, status: "ready" },
          { poLineId: a.ids[1]!, status: "late" },
        ],
      });
      const statuses = (yield* purchasing.listPurchaseOrderLines({ poNo: a.poNo })).map(
        (l) => l.collectionStatus,
      );
      expect(statuses).toEqual(["ready", "late", "on_order"]);
      const readyOrLate = yield* purchasing.listPurchaseOrderLines({
        poNo: a.poNo,
        collectionStatuses: ["ready", "late"],
      });
      expect(readyOrLate.map((l) => l.id)).toEqual([a.ids[0], a.ids[1]]);

      const missing = yield* rpc
        .setCollectionStatuses({
          changes: [
            { poLineId: a.ids[2]!, status: "ready" },
            { poLineId: 2_000_000_000, status: "ready" },
          ],
        })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      // Nothing was half-written.
      expect(
        (yield* purchasing.listPurchaseOrderLines({ poNo: a.poNo })).map((l) => l.collectionStatus),
      ).toEqual(["ready", "late", "on_order"]);
    }),
  );
});
