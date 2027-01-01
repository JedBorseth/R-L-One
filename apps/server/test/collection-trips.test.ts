import { expect, layer } from "@effect/vitest";
import {
  CollectionTripRpcs,
  DriverRpcs,
  FreightRpcs,
  type IsoDate,
  PurchasingRpcs,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { FreightHandlers } from "../src/freight/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { CollectionTripHandlers } from "../src/transport/collectionTripHandlers.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, rolledBack, takeNumbers, testLayer, zz } from "./support.ts";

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
      DriverHandlers,
      FreightHandlers,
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

      // Where to collect is for staff who see contacts; the shop floor sees whose it is.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE suppliers SET address_lines = ARRAY['7 ZZ Road'], phone = '604-555-0105'
        WHERE code = ${b.supplierCode}
      `.pipe(Effect.orDie);
      yield* sql`
        UPDATE trips SET notes = 'ZZ ring 604-555-0106' WHERE trip_no = ${trip.tripNo}
      `.pipe(Effect.orDie);
      const seen = yield* rpc
        .getCollectionTrip({ tripNo: trip.tripNo })
        .pipe(asRoles(["readonly"]));
      expect(seen.notes).toBe("ZZ ring 604-555-0106");
      expect(seen.collections[0]!.collectFrom).toMatchObject({
        lines: ["7 ZZ Road"],
        phone: "604-555-0105",
      });
      const floor = yield* rpc
        .getCollectionTrip({ tripNo: trip.tripNo })
        .pipe(asRoles(["shopfloor"]));
      expect(floor.notes).toBe("ZZ ring [contact hidden]");
      expect(floor.collections[0]!.supplierCode).toBe(b.supplierCode);
      expect(floor.collections[0]!.collectFrom).toMatchObject({ lines: [], phone: "" });

      // The delivery trips leave it alone.
      // (Another test file may have a delivery trip on the same made-up day.)
      const boardTrips = (yield* delivery.getTripBoard({ date })).trips;
      const dayTrips = yield* delivery.listTrips({ from: date, to: date });
      const numbers = [...boardTrips, ...dayTrips].map((t) => t.tripNo);
      expect(numbers).not.toContain(trip.tripNo);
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

  it.effect("collects a line in part, and puts the rest on a second trip", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const lorry = yield* truck;
      const a = yield* poLines(1, date);
      const id = a.ids[0]!;
      const schedule = () =>
        purchasing
          .listPurchaseOrderLines({ poNo: a.poNo })
          .pipe(Effect.map((lines) => lines.find((l) => l.id === id)!));

      // The first trip is to fetch 6 of the 10.
      const first = yield* rpc.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
        poLineIds: [id],
      });
      expect(first.collections[0]).toMatchObject({ tripQty: 10, tripQtySet: false });
      const six = yield* rpc.setTripCollections({
        tripNo: first.tripNo,
        collections: [{ poLineId: id, quantity: 6 }],
      });
      expect(six.collections[0]).toMatchObject({
        tripQty: 6,
        tripQtySet: true,
        collectedQty: null,
      });

      // While it is out, the line can't go on another trip.
      yield* rpc.setCollectionTripStatus({ tripNo: first.tripNo, status: "dispatched" });
      const second = yield* rpc.createCollectionTrip({ tripDate: date, truckCode: lorry.code });
      const waiting = yield* rpc
        .planCollections({ tripNo: second.tripNo, poLineIds: [id] })
        .pipe(Effect.flip);
      expect((waiting as { message: string }).message).toContain("which has left");

      // Done: it collected 6. The line is not Collected, and 4 are left to collect.
      const done = yield* rpc.setCollectionTripStatus({ tripNo: first.tripNo, status: "done" });
      expect(done.collections[0]).toMatchObject({ collectedQty: 6, tripQty: 6 });
      expect(yield* schedule()).toMatchObject({
        collectionStatus: "on_order",
        collectionTripNo: first.tripNo,
        collectionTripCollected: true,
        toCollectQty: 4,
      });

      // The rest goes on the second trip; the first keeps the line and what it collected.
      yield* rpc.planCollections({ tripNo: second.tripNo, poLineIds: [id] });
      const rest = yield* rpc.getCollectionTrip({ tripNo: second.tripNo });
      expect(rest.collections[0]).toMatchObject({
        tripQty: 4,
        collectedQty: null,
        otherTripNos: [first.tripNo],
      });
      expect(yield* schedule()).toMatchObject({
        collectionTripNo: second.tripNo,
        collectionTripCollected: false,
      });
      expect((yield* rpc.getCollectionTrip({ tripNo: first.tripNo })).collections[0]).toMatchObject(
        { tripQty: 6, collectedQty: 6, otherTripNos: [second.tripNo] },
      );

      // Booking in the 6 collected does not change what is left to fetch.
      yield* purchasing.receiveGoods({ poNo: a.poNo, lines: [{ poLineId: id, quantity: 6 }] });
      expect(
        (yield* rpc.getCollectionTrip({ tripNo: second.tripNo })).collections[0]!.tripQty,
      ).toBe(4);

      // Taking it off the second trip leaves the first alone.
      yield* rpc.planCollections({ tripNo: null, poLineIds: [id] });
      expect((yield* rpc.getCollectionTrip({ tripNo: second.tripNo })).collections).toEqual([]);
      expect((yield* rpc.getCollectionTrip({ tripNo: first.tripNo })).collections).toHaveLength(1);

      // Back on it and done: nothing is left, and the line is Collected.
      yield* rpc.planCollections({ tripNo: second.tripNo, poLineIds: [id] });
      yield* rpc.setCollectionTripStatus({ tripNo: second.tripNo, status: "dispatched" });
      yield* rpc.setCollectionTripStatus({ tripNo: second.tripNo, status: "done" });
      expect(yield* schedule()).toMatchObject({
        collectionStatus: "collected",
        collectionTripNo: second.tripNo,
        toCollectQty: 0,
      });
      const third = yield* rpc.createCollectionTrip({ tripDate: date, truckCode: lorry.code });
      const nothing = yield* rpc
        .planCollections({ tripNo: third.tripNo, poLineIds: [id] })
        .pipe(Effect.flip);
      expect((nothing as { message: string }).message).toContain("nothing left to collect");
    }),
  );

  it.effect("records what a driver collected when it was only part", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const driver = yield* RpcTest.makeClient(DriverRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const lorry = yield* truck;
      const a = yield* poLines(1, date);
      yield* rpc.setCollectionStatuses({ changes: [{ poLineId: a.ids[0]!, status: "ready" }] });
      const trip = yield* rpc.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
        poLineIds: [a.ids[0]!],
      });
      // Never more than the trip was to collect.
      const tooMany = yield* driver
        .confirmCollection({
          tripNo: trip.tripNo,
          poLineId: a.ids[0]!,
          collected: true,
          quantity: 11,
        })
        .pipe(Effect.flip);
      expect(tooMany).toMatchObject({
        _tag: "ValidationFailed",
        message: "Only 10 is to be collected on this trip, not 11",
      });
      const part = yield* driver.confirmCollection({
        tripNo: trip.tripNo,
        poLineId: a.ids[0]!,
        collected: true,
        quantity: 3,
      });
      // Its only line is picked up, so the trip is done; the line is still ready for the rest.
      expect(part.status).toBe("done");
      expect(part.collections[0]).toMatchObject({
        collectedQty: 3,
        tripQty: 3,
        collectionStatus: "ready",
      });
      const [line] = yield* purchasing.listPurchaseOrderLines({ poNo: a.poNo });
      expect(line).toMatchObject({ toCollectQty: 7, collectionTripCollected: true });

      // Not collected after all: nothing recorded, and the trip is back on the road.
      const undone = yield* driver.confirmCollection({
        tripNo: trip.tripNo,
        poLineId: a.ids[0]!,
        collected: false,
      });
      expect(undone.status).toBe("dispatched");
      expect(undone.collections[0]).toMatchObject({ collectedQty: null, tripQty: 10 });
    }),
  );

  it.effect("keeps a line's pallets by pallet type", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const date = testDate();
      const lorry = yield* truck;
      const a = yield* poLines(2, date);
      const std = yield* fixtures.referenceCode("pallet_type", zz("PS").slice(0, 20));
      const half = yield* fixtures.referenceCode("pallet_type", zz("PH").slice(0, 20));
      const trip = yield* rpc.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
        poLineIds: a.ids,
      });

      const typed = yield* rpc.setTripCollections({
        tripNo: trip.tripNo,
        collections: [
          {
            poLineId: a.ids[0]!,
            palletTypes: [
              { palletTypeCode: std, pallets: 2 },
              { palletTypeCode: half, pallets: 1 },
            ],
          },
          { poLineId: a.ids[1]! },
        ],
      });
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
      const reordered = yield* rpc.setTripCollections({
        tripNo: trip.tripNo,
        collections: [{ poLineId: a.ids[1]! }, { poLineId: a.ids[0]! }],
      });
      expect(reordered.collections[1]).toMatchObject({ poLineId: a.ids[0], pallets: 3 });
      expect(reordered.collections[1]!.palletTypes).toHaveLength(2);

      // Refused: pallets that are not the types' total, a code that is no pallet type, one twice.
      for (const palletTypes of [
        { pallets: 5, palletTypes: [{ palletTypeCode: std, pallets: 2 }] },
        { palletTypes: [{ palletTypeCode: zz("NOPE").slice(0, 20), pallets: 1 }] },
        {
          palletTypes: [
            { palletTypeCode: std, pallets: 1 },
            { palletTypeCode: std, pallets: 1 },
          ],
        },
      ]) {
        const refused = yield* rpc
          .setTripCollections({
            tripNo: trip.tripNo,
            collections: [{ poLineId: a.ids[0]!, ...palletTypes }],
          })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");
      }

      // A count by hand drops the types; null goes back to the estimate.
      const counted = yield* rpc.setTripCollections({
        tripNo: trip.tripNo,
        collections: [{ poLineId: a.ids[0]!, pallets: 2 }],
      });
      expect(counted.collections[0]).toMatchObject({
        pallets: 2,
        palletsSet: true,
        palletTypes: [],
      });
      const cleared = yield* rpc.setTripCollections({
        tripNo: trip.tripNo,
        collections: [{ poLineId: a.ids[0]!, pallets: null }],
      });
      expect(cleared.collections[0]).toMatchObject({ pallets: 1, palletsSet: false });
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

  it.effect("shows a driver their collections, which they confirm on the phone", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
      const driver = yield* RpcTest.makeClient(DriverRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const lorry = yield* truck;
      const a = yield* poLines(2, date);
      const trip = yield* rpc.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
        poLineIds: [a.ids[0]!, a.ids[1]!],
      });

      const day = yield* driver.getDriverDay({ date, driverCode: lorry.usualDriverCode! });
      expect(day.trips).toEqual([]);
      expect(day.collectionTrips.map((t) => [t.tripNo, t.collections.length])).toEqual([
        [trip.tripNo, 2],
      ]);

      // The first pick-up puts the trip on the road; the last brings it home.
      const first = yield* driver.confirmCollection({
        tripNo: trip.tripNo,
        poLineId: a.ids[0]!,
        collected: true,
      });
      expect(first.status).toBe("dispatched");
      expect(first.collections.map((c) => c.collectionStatus)).toEqual(["collected", "on_order"]);
      const last = yield* driver.confirmCollection({
        tripNo: trip.tripNo,
        poLineId: a.ids[1]!,
        collected: true,
      });
      expect(last.status).toBe("done");
      expect(last.doneAt).not.toBeNull();

      // Not collected after all: the line is ready again and the trip back on the road.
      const undone = yield* driver.confirmCollection({
        tripNo: trip.tripNo,
        poLineId: a.ids[1]!,
        collected: false,
      });
      expect(undone).toMatchObject({ status: "dispatched", doneAt: null });
      expect(
        (yield* purchasing.listPurchaseOrderLines({ poNo: a.poNo })).map((l) => l.collectionStatus),
      ).toEqual(["collected", "ready"]);

      // A line not on the trip is not found.
      const other = yield* poLines(1, date);
      const missing = yield* driver
        .confirmCollection({ tripNo: trip.tripNo, poLineId: other.ids[0]!, collected: true })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("leaves a truck out collecting that day out of Plan the day", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(CollectionTripRpcs);
        const delivery = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({
          ...settings,
          plantLocation: { lat: 49.05, lng: -122.3 },
        });
        const date = testDate();
        const lorry = yield* truck;
        const a = yield* poLines(1, date);
        const trip = yield* rpc.createCollectionTrip({
          tripDate: date,
          truckCode: lorry.code,
          poLineIds: [a.ids[0]!],
        });

        const plan = yield* delivery.planTrips({ date });
        expect(plan.collecting).toContainEqual({
          truckCode: lorry.code,
          truckName: lorry.name,
          tripNo: trip.tripNo,
        });
        // Named, it plans with the truck anyway.
        const named = yield* delivery.planTrips({ date, truckCodes: [lorry.code] });
        expect(named.collecting.map((c) => c.truckCode)).toContain(lorry.code);

        // Back from collecting, it runs again.
        yield* rpc.setCollectionTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
        yield* rpc.setCollectionTripStatus({ tripNo: trip.tripNo, status: "done" });
        const after = yield* delivery.planTrips({ date });
        expect(after.collecting.map((c) => c.truckCode)).not.toContain(lorry.code);
      }),
    ),
  );

  it.effect("shows the zone and colour of the collection address's post code", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const freight = yield* RpcTest.makeClient(FreightRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const date = testDate();
        const a = yield* poLines(1, date);
        const zone = yield* fixtures.referenceCode("zone", zz("Z"));
        const prefix = zz("P").slice(0, 6);
        yield* sql`
          UPDATE suppliers SET postcode = ${`${prefix.slice(0, 3)} ${prefix.slice(3)}9`}
          WHERE code = ${a.supplierCode}
        `;
        yield* freight.saveDeliveryPostCode({
          postcode: prefix,
          allCodes: true,
          zoneCode: zone,
          colour: "green",
        });
        const [line] = yield* purchasing.listPurchaseOrderLines({ poNo: a.poNo });
        expect(line).toMatchObject({ zoneCode: zone, postcodeColour: "green" });

        // A supplier whose post code no entry covers has neither.
        const b = yield* poLines(1, date);
        const [plain] = yield* purchasing.listPurchaseOrderLines({ poNo: b.poNo });
        expect(plain).toMatchObject({ zoneCode: null, postcodeColour: null });
      }),
    ),
  );
});
