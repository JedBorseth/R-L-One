import { expect, layer } from "@effect/vitest";
import {
  CollectionTripRpcs,
  DespatchRpcs,
  DriverRpcs,
  type IsoDate,
  PurchasingRpcs,
  SupplierRpcs,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { CollectionTripHandlers } from "../src/transport/collectionTripHandlers.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, rolledBack, takeNumbers, testLayer, zz } from "./support.ts";

/**
 * Collection stops on delivery trips (docs/transport.md, "Collection stops"): a pick-up from a
 * supplier placed among a delivery trip's drops, collected and booked in as a collection
 * trip's lines are.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const testDate = (): IsoDate => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}` as IsoDate;
};

const PLANT = { lat: 49.05, lng: -122.3 };

/** A customer on the map with a finished part. */
const customer = (location: { lat: number; lng: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    yield* sql`
      UPDATE customers SET latitude = ${location.lat}, longitude = ${location.lng}
      WHERE code = ${customerCode}
    `;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return { customerCode, partId };
  }).pipe(Effect.orDie);

/** An own-truck despatch of `pallets` pallets on `date`. */
const despatch = (c: { customerCode: string; partId: number }, date: IsoDate, pallets: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${c.customerCode}, 'PO-ZZ1')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${c.partId}, 'sales_and_works', ${pallets * 10}, 1, 'EAC', 0.5,
              '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const palletIds: Array<number> = [];
    for (let i = 0; i < pallets; i++) {
      palletIds.push(
        yield* (yield* StockLedger).receive({
          type: "production_receipt",
          partId: c.partId,
          quantity: 10,
          unitCost: 0.4,
          reference: "test stock",
          worksOrderNo: null,
        }),
      );
    }
    const made = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
      customerCode: c.customerCode,
      despatchDate: date,
      deliveryMethod: "own_truck",
      lines: [
        {
          salesOrderLineId: line!.id,
          quantity: pallets * 10,
          pallets: palletIds.map((palletId) => ({ palletId, quantity: 10 })),
        },
      ],
    });
    return made.despatchNo;
  }).pipe(Effect.orDie);

const truck = (floorSpots: number) =>
  Effect.gen(function* () {
    const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
    const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    return yield* setup.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots,
      maxWeightLb: 20000,
      usualDriverCode: driver.code,
    });
  }).pipe(Effect.orDie);

/** A sundry PO of `n` lines of 10 from `supplierCode` (a new supplier by default). */
const poLines = (n: number, due: IsoDate, supplierCode?: string) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(PurchasingRpcs);
    const code = supplierCode ?? (yield* fixtures.supplier());
    const po = yield* client.createPurchaseOrder({
      type: "sundry",
      supplierCode: code,
      lines: Array.from({ length: n }, (_, i) => ({
        description: `ZZ goods ${i + 1}`,
        quantity: 10,
        price: 1,
        dueOn: due,
      })),
    });
    return { supplierCode: code, poNo: po.poNo, ids: po.lines.map((l) => l.id) };
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      TripHandlers,
      CollectionTripHandlers,
      TransportSetupHandlers,
      DespatchHandlers,
      DriverHandlers,
      PurchasingHandlers,
      SupplierHandlers,
    ),
  ),
)("collection stops", (it) => {
  it.effect("places a pick-up among the drops, with its time, load and schedule entry", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const suppliers = yield* RpcTest.makeClient(SupplierRpcs);
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({ ...settings, plantLocation: PLANT });
        const date = testDate();
        const lorry = yield* truck(4);
        const c = yield* customer({ lat: 49.1, lng: -122.2 });
        const first = yield* despatch(c, date, 2);
        const second = yield* despatch(c, date, 2);
        const mill = yield* poLines(2, date);
        const trip = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          despatchNos: [first, second],
        });

        // Not on the map yet: the stop works, with no time.
        const added = yield* rpc.saveTripPickup({
          tripNo: trip.tripNo,
          supplierCode: mill.supplierCode,
          afterStops: 1,
          notes: "ZZ dock 3",
          collections: [{ poLineId: mill.ids[0]! }, { poLineId: mill.ids[1]! }],
        });
        expect(added.pickups).toHaveLength(1);
        const [stop] = added.pickups;
        expect(stop).toMatchObject({
          afterStops: 1,
          supplierCode: mill.supplierCode,
          supplierAddressId: null,
          location: null,
          arriveAt: null,
          notes: "ZZ dock 3",
          pallets: 2,
        });
        expect(stop!.collections.map((l) => l.poLineId)).toEqual(mill.ids);
        // The drops keep their numbers and times.
        expect(added.stops.map((s) => [s.seq, s.despatchNo])).toEqual([
          [1, first],
          [2, second],
        ]);
        expect(added.stops.every((s) => s.arriveAt !== null)).toBe(true);
        // Fullest when it leaves: 4 spots; after the first drop 2, plus 2 picked up.
        expect(added.spotsUsed).toBe(4);

        // On the map, it is timed between the drops and the load peaks after it.
        yield* suppliers.updateSupplier({
          code: mill.supplierCode,
          location: { lat: 49.3, lng: -122.6 },
        });
        const moved = yield* rpc.setTripStops({
          tripNo: trip.tripNo,
          stops: [{ despatchNo: first }, { despatchNo: second }],
          pickups: [{ pickupId: stop!.pickupId, afterStops: 0 }],
        });
        expect(moved.pickups[0]).toMatchObject({ afterStops: 0, location: { lat: 49.3 } });
        expect(moved.pickups[0]!.arriveAt).not.toBeNull();
        expect(moved.pickups[0]!.arriveAt! < moved.stops[0]!.arriveAt!).toBe(true);
        // 4 aboard when it leaves, 6 after the pick-up: over the truck.
        expect(moved.spotsUsed).toBe(6);

        // Reordering the drops alone keeps the pick-up before the first.
        const swapped = yield* rpc.setTripStops({
          tripNo: trip.tripNo,
          stops: [{ despatchNo: second }, { despatchNo: first }],
        });
        expect(swapped.pickups[0]!.afterStops).toBe(0);
        const wrong = yield* rpc
          .setTripStops({ tripNo: trip.tripNo, stops: [{ despatchNo: first }], pickups: [] })
          .pipe(Effect.flip);
        expect(wrong._tag).toBe("ValidationFailed");

        // The schedule shows the lines on the delivery trip.
        const lines = yield* purchasing.listPurchaseOrderLines({ poNo: mill.poNo });
        expect(lines.map((l) => [l.collectionTripNo, l.collectionTripKind])).toEqual([
          [trip.tripNo, "delivery"],
          [trip.tripNo, "delivery"],
        ]);

        // Staff who don't see contacts get the supplier's name only.
        const floor = yield* rpc.getTrip({ tripNo: trip.tripNo }).pipe(asRoles(["shopfloor"]));
        expect(floor.pickups[0]!.location).toBeNull();
        expect(floor.pickups[0]!.collectFrom.lines).toEqual([]);

        // Edited down to one line; the other is free for another trip.
        const edited = yield* rpc.saveTripPickup({
          tripNo: trip.tripNo,
          pickupId: stop!.pickupId,
          supplierCode: mill.supplierCode,
          collections: [{ poLineId: mill.ids[1]!, pallets: 3 }],
        });
        expect(edited.pickups[0]!.collections.map((l) => [l.poLineId, l.pallets])).toEqual([
          [mill.ids[1], 3],
        ]);
        const [freed] = yield* purchasing.listPurchaseOrderLines({ poNo: mill.poNo });
        expect(freed!.collectionTripNo).toBeNull();

        // Lines must be the supplier's.
        const elsewhere = yield* poLines(1, date);
        const notTheirs = yield* rpc
          .saveTripPickup({
            tripNo: trip.tripNo,
            pickupId: stop!.pickupId,
            supplierCode: mill.supplierCode,
            collections: [{ poLineId: elsewhere.ids[0]! }],
          })
          .pipe(Effect.flip);
        expect(notTheirs._tag).toBe("ValidationFailed");

        const removed = yield* rpc.removeTripPickup({
          tripNo: trip.tripNo,
          pickupId: stop!.pickupId,
        });
        expect(removed.pickups).toEqual([]);
        expect(removed.spotsUsed).toBe(4);
      }),
    ),
  );

  it.effect("plans lines onto a delivery trip from the schedule, one trip of either kind", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(TripRpcs);
      const collections = yield* RpcTest.makeClient(CollectionTripRpcs);
      const date = testDate();
      const lorry = yield* truck(10);
      const c = yield* customer({ lat: 49.1, lng: -122.2 });
      const drop = yield* despatch(c, date, 1);
      const trip = yield* rpc.createTrip({
        tripDate: date,
        truckCode: lorry.code,
        despatchNos: [drop],
      });
      const a = yield* poLines(1, date);
      const a2 = yield* poLines(1, date, a.supplierCode);
      const b = yield* poLines(1, date);

      // Lines of one supplier share its stop; another supplier gets a stop after the last.
      yield* collections.planCollections({ tripNo: trip.tripNo, poLineIds: [a.ids[0]!] });
      yield* collections.planCollections({
        tripNo: trip.tripNo,
        poLineIds: [a2.ids[0]!, b.ids[0]!],
      });
      const planned = yield* rpc.getTrip({ tripNo: trip.tripNo });
      expect(
        planned.pickups.map((p) => [p.supplierCode, p.afterStops, p.collections.length]),
      ).toEqual([
        [a.supplierCode, 1, 2],
        [b.supplierCode, 1, 1],
      ]);

      // A line moves to a collection trip, and the stop it leaves empty goes.
      const run = yield* collections.createCollectionTrip({
        tripDate: date,
        truckCode: lorry.code,
      });
      yield* collections.planCollections({ tripNo: run.tripNo, poLineIds: [b.ids[0]!] });
      const after = yield* rpc.getTrip({ tripNo: trip.tripNo });
      expect(after.pickups.map((p) => p.supplierCode)).toEqual([a.supplierCode]);
      expect(
        (yield* collections.getCollectionTrip({ tripNo: run.tripNo })).collections.map(
          (l) => l.poLineId,
        ),
      ).toEqual([b.ids[0]]);
      // The collection trip's own screens don't list the delivery trip.
      expect(
        (yield* collections.listCollectionTrips({ from: date, to: date })).map((t) => t.tripNo),
      ).toEqual([run.tripNo]);

      // And back again, from the collection trip onto the delivery trip.
      yield* collections.planCollections({ tripNo: trip.tripNo, poLineIds: [b.ids[0]!] });
      expect((yield* collections.getCollectionTrip({ tripNo: run.tripNo })).collections).toEqual(
        [],
      );

      // Plan the day keeps the trip and its truck: the truck is not out collecting.
      yield* collections.deleteCollectionTrip({ tripNo: run.tripNo });
    }),
  );

  it.effect("is collected from driver mode and booked in when the truck is back", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(TripRpcs);
      const drive = yield* RpcTest.makeClient(DriverRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const date = testDate();
      const lorry = yield* truck(10);
      const c = yield* customer({ lat: 49.1, lng: -122.2 });
      const drop = yield* despatch(c, date, 1);
      const mill = yield* poLines(2, date);
      const trip = yield* rpc.createTrip({
        tripDate: date,
        truckCode: lorry.code,
        despatchNos: [drop],
      });
      yield* rpc.saveTripPickup({
        tripNo: trip.tripNo,
        supplierCode: mill.supplierCode,
        collections: [{ poLineId: mill.ids[0]! }],
      });

      const day = yield* drive.getDriverDay({ date, driverCode: lorry.usualDriverCode! });
      expect(day.trips[0]!.pickups[0]!.collections[0]!.poLineId).toBe(mill.ids[0]);
      expect(day.collectionTrips).toEqual([]);

      // Collected first: the trip is out, not done while the drop is still to deliver.
      const picked = yield* drive.confirmCollection({
        tripNo: trip.tripNo,
        poLineId: mill.ids[0]!,
        collected: true,
        quantity: 6,
      });
      expect(picked.status).toBe("dispatched");
      expect(picked.collections[0]).toMatchObject({ collectedQty: 6 });
      const delivered = yield* drive.recordDelivery({
        tripNo: trip.tripNo,
        despatchNo: drop,
        outcome: "delivered",
        receiverName: "ZZ Receiver",
        note: "",
        location: null,
        capturedAt: new Date("2040-01-01T17:00:00Z"),
        receipt: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
        idempotencyKey: `zz-${trip.tripNo}-pickup`,
      });
      expect(delivered.status).toBe("done");
      // Part collected: the rest is still to come, ready for another trip.
      const [line] = yield* purchasing.listPurchaseOrderLines({ poNo: mill.poNo });
      expect(line).toMatchObject({ toCollectQty: 4, collectionTripCollected: true });

      // Marked done by the office, its lines are collected as a collection trip's are.
      const other = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
      const second = yield* rpc.saveTripPickup({
        tripNo: other.tripNo,
        supplierCode: mill.supplierCode,
        collections: [{ poLineId: mill.ids[1]! }],
      });
      yield* rpc.setTripStatus({ tripNo: other.tripNo, status: "dispatched" });
      const locked = yield* rpc
        .removeTripPickup({ tripNo: other.tripNo, pickupId: second.pickups[0]!.pickupId })
        .pipe(Effect.flip);
      expect(locked._tag).toBe("InvalidState");
      const done = yield* rpc.setTripStatus({ tripNo: other.tripNo, status: "done" });
      expect(done.pickups[0]!.collections[0]).toMatchObject({
        collectedQty: 10,
        collectionStatus: "collected",
      });
      const back = yield* rpc
        .setTripStatus({ tripNo: other.tripNo, status: "dispatched" })
        .pipe(Effect.andThen(rpc.setTripStatus({ tripNo: other.tripNo, status: "planned" })))
        .pipe(Effect.flip);
      expect(back).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("plan the day keeps a trip with a collection stop and its truck in the fleet", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({ ...settings, plantLocation: PLANT });
        const date = testDate();
        const lorry = yield* truck(10);
        const c = yield* customer({ lat: 49.1, lng: -122.2 });
        const onTrip = yield* despatch(c, date, 1);
        const waiting = yield* despatch(c, date, 1);
        const mill = yield* poLines(1, date);
        const trip = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          despatchNos: [onTrip],
        });
        yield* rpc.saveTripPickup({
          tripNo: trip.tripNo,
          supplierCode: mill.supplierCode,
          collections: [{ poLineId: mill.ids[0]! }],
        });

        const preview = yield* rpc.planTrips({ date, truckCodes: [lorry.code] });
        expect(preview.collecting).toEqual([]);
        expect(preview.kept).toEqual([trip.tripNo]);
        expect(preview.trips.flatMap((t) => t.despatchNos)).toEqual([waiting]);
        // Without naming trucks, the truck is still in the fleet.
        const all = yield* rpc.planTrips({ date });
        expect(all.collecting).toEqual([]);

        yield* rpc.planTrips({ date, truckCodes: [lorry.code], apply: true });
        const kept = yield* rpc.getTrip({ tripNo: trip.tripNo });
        expect(kept.stops.map((s) => s.despatchNo)).toEqual([onTrip]);
        expect(kept.pickups).toHaveLength(1);
      }),
    ),
  );
});
