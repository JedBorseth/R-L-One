import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  DriverRpcs,
  type IsoDate,
  staffUserWithRoles,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A date of its own for each test, far from any real one, so boards don't mix. */
const testDate = (): IsoDate => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}` as IsoDate;
};

/** A customer with a finished part, on the map at `location` (or not). */
const customer = (location: { lat: number; lng: number } | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    yield* sql`
      UPDATE customers
      SET latitude = ${location?.lat ?? null}, longitude = ${location?.lng ?? null},
          address_lines = ${["1 ZZ Road"]}, city = 'Testville', phone = '604-555-0101'
      WHERE code = ${customerCode}
    `;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return { customerCode, partId };
  }).pipe(Effect.orDie);

/**
 * A despatch of `pallets` pallets of 10 on `date`, made through the despatch RPC so its
 * pallets are real.
 */
const despatch = (
  c: { customerCode: string; partId: number },
  date: IsoDate,
  options: {
    pallets?: number;
    grossWeight?: number;
    deliveryWindow?: string;
    deliveryMethod?: "own_truck" | "carrier" | "pickup";
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pallets = options.pallets ?? 1;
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
      const palletId = yield* (yield* StockLedger).receive({
        type: "production_receipt",
        partId: c.partId,
        quantity: 10,
        unitCost: 0.4,
        reference: "test stock",
        worksOrderNo: null,
      });
      palletIds.push(palletId);
    }
    const client = yield* RpcTest.makeClient(DespatchRpcs);
    const made = yield* client.createDespatch({
      customerCode: c.customerCode,
      despatchDate: date,
      deliveryMethod: options.deliveryMethod ?? "own_truck",
      ...(options.deliveryWindow ? { deliveryWindow: options.deliveryWindow } : {}),
      ...(options.grossWeight === undefined ? {} : { grossWeight: options.grossWeight }),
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

/** A truck with its usual driver. */
const truck = (floorSpots: number, maxWeightLb: number) =>
  Effect.gen(function* () {
    const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
    const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    return yield* setup.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots,
      maxWeightLb,
      usualDriverCode: driver.code,
    });
  }).pipe(Effect.orDie);

const PLANT = { lat: 49.05, lng: -122.3 };

layer(
  testLayer(Layer.mergeAll(TripHandlers, TransportSetupHandlers, DespatchHandlers, DriverHandlers)),
)("trip RPCs", (it) => {
  it.effect("builds a trip from our own truck's despatches and checks its load", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(TripRpcs);
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const date = testDate();
      const lorry = yield* truck(3, 1000);
      const c = yield* customer({ lat: 49.1, lng: -122.2 });
      const two = yield* despatch(c, date, { pallets: 2, grossWeight: 600 });
      const one = yield* despatch(c, date, { pallets: 1 });
      const carried = yield* despatch(c, date, { deliveryMethod: "carrier" });

      const waiting = (yield* rpc.getTripBoard({ date })).waiting;
      expect(waiting.map((s) => s.despatchNo)).toEqual([two, one]);
      expect(waiting[0]).toMatchObject({ pallets: 2, spots: 2, spotsSet: false, weightLb: 600 });
      expect(waiting[0]!.deliverTo.lines).toEqual(["1 ZZ Road"]);
      expect(waiting[0]!.customerPos).toEqual(["PO-ZZ1"]);

      const trip = yield* rpc.createTrip({
        tripDate: date,
        truckCode: lorry.code,
        despatchNos: [two, one],
      });
      expect(trip).toMatchObject({
        status: "planned",
        driverCode: lorry.usualDriverCode,
        floorSpots: 3,
        spotsUsed: 3,
        weightLb: 600,
        stopsWithoutWeight: 1,
      });
      expect(trip.stops.map((s) => [s.seq, s.despatchNo])).toEqual([
        [1, two],
        [2, one],
      ]);
      expect((yield* rpc.getTripBoard({ date })).waiting).toEqual([]);

      // A despatch goes on one trip, and only on our own truck.
      const other = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
      const taken = yield* rpc
        .setTripStops({ tripNo: other.tripNo, stops: [{ despatchNo: two }] })
        .pipe(Effect.flip);
      expect(taken._tag).toBe("InvalidState");
      const byCarrier = yield* rpc
        .setTripStops({ tripNo: other.tripNo, stops: [{ despatchNo: carried }] })
        .pipe(Effect.flip);
      expect(byCarrier._tag).toBe("InvalidState");
      yield* rpc.deleteTrip({ tripNo: other.tripNo });

      // Reordered, with a sheet pallet taking two spots: over the truck's three.
      const called = yield* rpc.setStopCalled({
        tripNo: trip.tripNo,
        despatchNo: two,
        called: true,
      });
      expect(called.stops[0]!.calledAt).not.toBeNull();
      const reordered = yield* rpc.setTripStops({
        tripNo: trip.tripNo,
        stops: [{ despatchNo: one, spots: 2 }, { despatchNo: two }],
      });
      expect(reordered.stops.map((s) => [s.despatchNo, s.spots, s.spotsSet])).toEqual([
        [one, 2, true],
        [two, 2, false],
      ]);
      expect(reordered.spotsUsed).toBe(4);
      // The call-ahead tick stays with its despatch.
      expect(reordered.stops[1]!.calledAt).not.toBeNull();

      // A change made from an older look at the trip is refused, not put back as it was.
      const stale = yield* rpc
        .setTripStops({
          tripNo: trip.tripNo,
          stops: [{ despatchNo: two }],
          seen: [two, one],
        })
        .pipe(Effect.flip);
      expect(stale._tag).toBe("InvalidState");
      expect((yield* rpc.getTrip({ tripNo: trip.tripNo })).stops).toHaveLength(2);

      // The shop floor sees where it goes by name only.
      const floor = yield* rpc.getTrip({ tripNo: trip.tripNo }).pipe(asRoles(["shopfloor"]));
      expect(floor.stops[0]!.deliverTo).toMatchObject({ lines: [], phone: "", city: "" });
      expect(floor.stops[0]!.location).toBeNull();
      const refused = yield* rpc
        .setTripStatus({ tripNo: trip.tripNo, status: "dispatched" })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");

      // Out on the road it is locked; back to planned to change it.
      expect(
        (yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "done" }).pipe(Effect.flip))._tag,
      ).toBe("InvalidState");
      const out = yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
      expect(out.dispatchedAt).not.toBeNull();
      const locked = yield* rpc
        .setTripStops({ tripNo: trip.tripNo, stops: [{ despatchNo: one }] })
        .pipe(Effect.flip);
      expect(locked._tag).toBe("InvalidState");
      expect((yield* rpc.deleteTrip({ tripNo: trip.tripNo }).pipe(Effect.flip))._tag).toBe(
        "InvalidState",
      );
      expect(
        (yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "done" })).doneAt,
      ).not.toBeNull();
      yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
      yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "planned" });

      // A cancelled despatch comes off its trip; so does one handed to a carrier.
      yield* despatches.cancelDespatch({ despatchNo: one, reason: "ZZ test" });
      yield* despatches.setDespatchDelivery({ despatchNo: two, deliveryMethod: "carrier" });
      expect((yield* rpc.getTrip({ tripNo: trip.tripNo })).stops).toEqual([]);
      // A trip with no stops can't leave.
      expect(
        (yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" }).pipe(Effect.flip))
          ._tag,
      ).toBe("InvalidState");
      yield* rpc.deleteTrip({ tripNo: trip.tripNo });
      expect((yield* rpc.getTrip({ tripNo: trip.tripNo }).pipe(Effect.flip))._tag).toBe("NotFound");
    }),
  );

  it.effect("plans the day into the fewest trips, morning stops first", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const date = testDate();
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({ ...settings, plantLocation: null });
        const lorry = yield* truck(2, 5000);
        const north = yield* customer({ lat: 49.2, lng: -122.3 });
        const east = yield* customer({ lat: 49.05, lng: -122.1 });
        const lost = yield* customer(null);
        const anyTime = yield* despatch(north, date, { pallets: 1, grossWeight: 500 });
        const morning = yield* despatch(east, date, {
          pallets: 1,
          grossWeight: 500,
          deliveryWindow: "am",
        });
        const third = yield* despatch(north, date, { pallets: 1, grossWeight: 500 });
        const nowhere = yield* despatch(lost, date, { pallets: 1 });

        const noPlant = yield* rpc.planTrips({ date, truckCodes: [lorry.code] }).pipe(Effect.flip);
        expect(noPlant._tag).toBe("ValidationFailed");
        yield* setup.updateTransportSettings({ ...settings, plantLocation: PLANT });

        const preview = yield* rpc.planTrips({ date, truckCodes: [lorry.code] });
        expect(preview.trips).toHaveLength(2);
        expect(preview.trips.every((t) => t.spots <= 2 && t.tripNo === null)).toBe(true);
        expect(preview.trips[0]!.despatchNos[0]).toBe(morning);
        expect(preview.trips.flatMap((t) => t.despatchNos).sort()).toEqual(
          [anyTime, morning, third].sort(),
        );
        expect(preview.notPlanned).toEqual([{ despatchNo: nowhere, reason: "no_location" }]);
        // The second trip leaves once the first is back and reloaded.
        expect(preview.trips[1]!.departAt > preview.trips[0]!.backAt).toBe(true);
        // Only a preview: nothing changed.
        expect((yield* rpc.getTripBoard({ date })).trips).toEqual([]);

        const applied = yield* rpc.planTrips({ date, truckCodes: [lorry.code], apply: true });
        const board = yield* rpc.getTripBoard({ date });
        expect(board.trips.map((t) => t.tripNo)).toEqual(applied.trips.map((t) => t.tripNo));
        expect(board.trips[0]).toMatchObject({
          driverCode: lorry.usualDriverCode,
          departAt: null,
          estimate: { leavesAt: settings.departAt },
        });
        expect(board.trips[1]!.departAt).toBe(applied.trips[1]!.departAt);
        expect(board.waiting.map((s) => s.despatchNo)).toEqual([nowhere]);

        // Planning again replaces the planned trips but keeps one that has left.
        yield* rpc.setTripStatus({ tripNo: board.trips[0]!.tripNo, status: "dispatched" });
        const again = yield* rpc.planTrips({ date, truckCodes: [lorry.code], apply: true });
        expect(again.trips).toHaveLength(1);
        const after = yield* rpc.getTripBoard({ date });
        expect(after.trips.map((t) => t.status)).toEqual(["dispatched", "planned"]);
        expect(after.trips.some((t) => t.tripNo === board.trips[1]!.tripNo)).toBe(false);
      }),
    ),
  );

  it.effect("plans each load onto a truck that can carry it", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const date = testDate();
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({ ...settings, plantLocation: PLANT });
        const big = yield* truck(12, 20_000);
        const small = yield* truck(6, 8000);
        const far = yield* customer({ lat: 49.2, lng: -122.8 });
        const near = yield* customer({ lat: 49.05, lng: -122.1 });
        const large = yield* despatch(far, date, { pallets: 10, grossWeight: 9000 });
        // The morning stop goes out first, and not on the truck the big load needs.
        const morning = yield* despatch(near, date, {
          pallets: 5,
          grossWeight: 2000,
          deliveryWindow: "am",
        });

        yield* rpc.planTrips({ date, truckCodes: [big.code, small.code], apply: true });
        const board = yield* rpc.getTripBoard({ date });
        const loads = board.trips.map((t) => [t.truckCode, t.stops.map((s) => s.despatchNo)]);
        expect(Object.fromEntries(loads)).toEqual({ [big.code]: [large], [small.code]: [morning] });
      }),
    ),
  );

  it.effect("shows a driver their own trips and records deliveries into the proof", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(TripRpcs);
      const drive = yield* RpcTest.makeClient(DriverRpcs);
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
      const date = testDate();
      const code = zz("D");
      const email = `${code.toLowerCase()}@rlpackaging.ca`;
      yield* setup.saveDriver({ code, name: "ZZ Driver", mobile: "604-555-0199", email });
      const lorry = yield* setup.saveTruck({
        code: zz("T"),
        name: "ZZ Truck",
        floorSpots: 10,
        maxWeightLb: 5000,
        usualDriverCode: code,
      });
      const someoneElse = yield* truck(10, 5000);
      const c = yield* customer({ lat: 49.1, lng: -122.2 });
      const first = yield* despatch(c, date);
      const second = yield* despatch(c, date);
      const other = yield* despatch(c, date);
      // The second goes to a site with its own contact and no phone of its own.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        WITH site AS (
          INSERT INTO delivery_addresses (customer_code, number, name, contact_name, contact_email)
          VALUES (${c.customerCode}, 1, 'ZZ Dock', 'Zed Dock', 'dock@zz.example')
          RETURNING id
        )
        UPDATE despatch_notes SET delivery_address_id = (SELECT id FROM site)
        WHERE despatch_no = ${second}
      `;
      const trip = yield* rpc.createTrip({
        tripDate: date,
        truckCode: lorry.code,
        despatchNos: [first, second],
      });
      const notMine = yield* rpc.createTrip({
        tripDate: date,
        truckCode: someoneElse.code,
        despatchNos: [other],
      });

      const driver = as(
        staffUserWithRoles({ id: testUser.id, email, name: "ZZ Driver" }, ["driver"]),
      );
      const mine = yield* drive.getDriverDay({ date }).pipe(driver);
      expect(mine.driver?.code).toBe(code);
      expect(mine.trips.map((t) => t.tripNo)).toEqual([trip.tripNo]);
      // A driver sees where to go and who to ring, but no prices come with a trip.
      expect(mine.trips[0]!.stops[0]!.deliverTo).toMatchObject({
        lines: ["1 ZZ Road"],
        phone: "604-555-0101",
      });
      expect(mine.trips[0]!.stops[0]!.deliverTo.contactName).toBeUndefined();
      // With no phone of its own, a site still rings the account's.
      expect(mine.trips[0]!.stops[1]!.deliverTo).toMatchObject({
        name: "ZZ Dock",
        phone: "604-555-0101",
        contactName: "Zed Dock",
      });
      expect(JSON.stringify(mine)).not.toContain("dock@zz.example");
      const floorTrip = yield* rpc.getTrip({ tripNo: trip.tripNo }).pipe(asRoles(["shopfloor"]));
      expect(floorTrip.stops[1]!.deliverTo).toMatchObject({ name: "ZZ Dock", phone: "" });
      expect(floorTrip.stops[1]!.deliverTo.contactName).toBeUndefined();
      // Not another driver's day, nor their trip.
      const nosy = yield* drive
        .getDriverDay({ date, driverCode: someoneElse.usualDriverCode! })
        .pipe(driver, Effect.flip);
      expect(nosy._tag).toBe("Forbidden");
      // Despatch staff can open any driver's day, to cover.
      const cover = yield* drive.getDriverDay({ date, driverCode: someoneElse.usualDriverCode! });
      expect(cover.trips.map((t) => t.tripNo)).toEqual([notMine.tripNo]);
      // Someone with no driver record and no despatch rights gets nothing.
      expect((yield* drive.getDriverDay({ date }).pipe(asRoles(["sales"]), Effect.flip))._tag).toBe(
        "Forbidden",
      );

      const called = yield* drive
        .markStopCalled({ tripNo: trip.tripNo, despatchNo: first, called: true })
        .pipe(driver);
      expect(called.stops[0]!.calledAt).not.toBeNull();

      const receipt = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
      const delivery = {
        tripNo: trip.tripNo,
        despatchNo: first,
        outcome: "delivered" as const,
        receiverName: " ZZ Receiver ",
        note: "",
        location: { lat: 49.1, lng: -122.2 },
        capturedAt: new Date("2040-01-01T17:00:00Z"),
        receipt,
        idempotencyKey: `zz-${code}-1`,
      };
      const short = yield* drive
        .recordDelivery({ ...delivery, outcome: "short" })
        .pipe(driver, Effect.flip);
      expect(short._tag).toBe("ValidationFailed");
      const png = yield* drive
        .recordDelivery({ ...delivery, receipt: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) })
        .pipe(driver, Effect.flip);
      expect(png._tag).toBe("ValidationFailed");
      const elsewhere = yield* drive
        .recordDelivery({ ...delivery, tripNo: notMine.tripNo, despatchNo: other })
        .pipe(driver, Effect.flip);
      expect(elsewhere._tag).toBe("Forbidden");

      const out = yield* drive.recordDelivery(delivery).pipe(driver);
      // The first delivery puts the trip on the road.
      expect(out.status).toBe("dispatched");
      expect(out.stops[0]!.delivery).toMatchObject({
        outcome: "delivered",
        receiverName: "ZZ Receiver",
        location: { lat: 49.1, lng: -122.2 },
        recordedBy: testUser.name,
      });
      // Sent again from the phone's queue: recorded once.
      expect((yield* drive.recordDelivery(delivery).pipe(driver)).status).toBe("dispatched");

      // It is the despatch's proof of delivery.
      const note = yield* despatches.getDespatch({ despatchNo: first });
      expect(note.proofOfDelivery).toMatchObject({
        fileName: `delivery-${first}.jpg`,
        contentType: "image/jpeg",
        sizeBytes: receipt.length,
      });
      expect(note.delivery?.receiverName).toBe("ZZ Receiver");
      // Who signed is a contact: the shop floor sees that it was delivered.
      const floorNote = yield* despatches
        .getDespatch({ despatchNo: first })
        .pipe(asRoles(["shopfloor"]));
      expect(floorNote.delivery).toMatchObject({ outcome: "delivered", receiverName: "" });
      const floorStop = (yield* rpc
        .getTrip({ tripNo: trip.tripNo })
        .pipe(asRoles(["shopfloor"]))).stops.find((s) => s.despatchNo === first);
      expect(floorStop?.delivery).toMatchObject({ outcome: "delivered", receiverName: "" });
      const file = yield* despatches.getProofOfDelivery({ despatchNo: first });
      expect([...file.data]).toEqual([...receipt]);

      // A trip with deliveries on it can't go back to planned.
      expect(
        (yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "planned" }).pipe(Effect.flip))
          ._tag,
      ).toBe("InvalidState");

      // A scan uploaded by hand is kept over the phone's receipt.
      yield* despatches.uploadProofOfDelivery({
        despatchNo: second,
        fileName: "signed-bol.pdf",
        contentType: "application/pdf",
        data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      });
      const last = yield* drive
        .recordDelivery({
          ...delivery,
          despatchNo: second,
          outcome: "damaged",
          note: "ZZ corner crushed on one pallet",
          location: null,
          idempotencyKey: `zz-${code}-2`,
        })
        .pipe(driver);
      // The last delivery brings the trip home.
      expect(last.status).toBe("done");
      expect(last.stops[1]!.delivery).toMatchObject({ outcome: "damaged", location: null });
      expect(
        (yield* despatches.getDespatch({ despatchNo: second })).proofOfDelivery?.fileName,
      ).toBe("signed-bol.pdf");
    }),
  );
});
