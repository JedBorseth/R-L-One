import { expect, layer } from "@effect/vitest";
import {
  DeliveryBoardRpcs,
  DespatchRpcs,
  DriverRpcs,
  type IsoDate,
  staffUserWithRoles,
  TransportSetupRpcs,
  TripRpcs,
  type TripStop,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { DeliveryBoardHandlers } from "../src/transport/deliveryBoardHandlers.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import {
  as,
  asRoles,
  fixtures,
  orderEntry,
  rolledBack,
  takeNumbers,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * A date of its own for each test, so boards don't mix. Gone by, because a load that comes back
 * undelivered in another test file (today, or on a day of its own from 2040) waits on every later
 * day; and after the years whose unbilled loads the accounting period tests count.
 */
const usedDates = new Set<string>();
const testDate = (): IsoDate => {
  const year = 2022 + Math.floor(Math.random() * 3);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  const date = `${year}-${month}-${day}` as IsoDate;
  if (usedDates.has(date)) return testDate();
  usedDates.add(date);
  return date;
};

/**
 * For loads that come back undelivered: they wait on every later day, so they come back later than
 * any other test's day, even when the test stops halfway.
 */
const cameBackDate = () => `2095${testDate().slice(4)}` as IsoDate;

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
    deliveryAddressId?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pallets = options.pallets ?? 1;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, created_by)
      VALUES (${orderNo}, ${c.customerCode}, 'PO-ZZ1', ${yield* orderEntry})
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
      ...(options.deliveryAddressId === undefined
        ? {}
        : { deliveryAddressId: options.deliveryAddressId }),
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

/** An open order line for one pallet of the customer's part. */
const openLine = (c: { customerCode: string; partId: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${c.customerCode})
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${c.partId}, 'sales_and_works', 10, 1, 'EAC', 0.5, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return line!.id;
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
  testLayer(
    Layer.mergeAll(
      TripHandlers,
      TransportSetupHandlers,
      DespatchHandlers,
      DriverHandlers,
      DeliveryBoardHandlers,
    ),
  ),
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

      // Adding asks for no list: it goes after what is on the trip now, once.
      const [three, four] = [yield* despatch(c, date), yield* despatch(c, date)];
      const added = yield* Effect.all(
        [three, four, three].map((no) =>
          rpc.addTripStops({ tripNo: trip.tripNo, despatchNos: [no] }),
        ),
        { concurrency: "unbounded" },
      );
      expect(added).toHaveLength(3);
      const both = yield* rpc.getTrip({ tripNo: trip.tripNo });
      expect(both.stops.map((s) => s.despatchNo).slice(0, 2)).toEqual([one, two]);
      expect(new Set(both.stops.map((s) => s.despatchNo).slice(2))).toEqual(new Set([three, four]));
      // Spots set by hand and the call-ahead tick stay.
      expect(both.stops[0]).toMatchObject({ spots: 2, spotsSet: true });
      expect(both.stops[1]!.calledAt).not.toBeNull();
      yield* rpc.setTripStops({
        tripNo: trip.tripNo,
        stops: [{ despatchNo: one }, { despatchNo: two }],
      });
      // Shipped and off a trip, they would wait on every later day, the next tests' too.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE despatch_notes SET status = 'cancelled' WHERE despatch_no IN ${sql.in([three, four])}
      `;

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
      const lateAdd = yield* rpc
        .addTripStops({ tripNo: trip.tripNo, despatchNos: [three] })
        .pipe(Effect.flip);
      expect(lateAdd._tag).toBe("InvalidState");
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

  // Plan the day keeps a pasted place on it: without it the place went on the customer's own.
  it.effect("says which delivery address a stop goes to, on a trip or waiting for one", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const sql = yield* SqlClient.SqlClient;
        const date = testDate();
        const c = yield* customer(null);
        const [site] = yield* sql`
          INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city)
          VALUES (${c.customerCode}, 1, 'ZZ Yard', ${["9 ZZ Yard Road"]}, 'Othertown')
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const toSite = yield* despatch(c, date, { deliveryAddressId: site!.id });
        const toAccount = yield* despatch(c, date);
        const goesTo = (stops: ReadonlyArray<TripStop>) =>
          new Map(stops.map((s) => [s.despatchNo, s.deliveryAddressId]));
        const expected = new Map([
          [toSite, site!.id],
          [toAccount, null],
        ]);

        expect(goesTo((yield* rpc.getTripBoard({ date })).waiting)).toEqual(expected);
        const lorry = yield* truck(4, 5000);
        const trip = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          despatchNos: [toSite, toAccount],
        });
        expect(goesTo(trip.stops)).toEqual(expected);
      }),
    ),
  );

  it.effect("plans the day into the fewest trips, morning stops first", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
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

  it.effect("never waits for a trip with a BOL the supplier delivers", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const date = testDate();
        const lorry = yield* truck(10, 5000);
        const c = yield* customer({ lat: 49.1, lng: -122.2 });
        const ours = yield* despatch(c, date);
        const direct = yield* despatch(c, date);
        yield* sql`UPDATE despatch_lines SET drop_ship = true WHERE despatch_no = ${direct}`;
        expect((yield* rpc.getTripBoard({ date })).waiting.map((s) => s.despatchNo)).toEqual([
          ours,
        ]);
        const refused = yield* rpc
          .createTrip({ tripDate: date, truckCode: lorry.code, despatchNos: [direct] })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
        // With no driver of ours, the office says what became of it.
        yield* drive.recordDeliveryWithoutTrip({
          despatchNo: direct,
          outcome: "delivered",
          receiverName: "ZZ Receiver",
          note: "",
          shortLines: [],
          emptyPallets: [],
          capturedAt: new Date(`${date}T20:00:00Z`),
          idempotencyKey: zz("K"),
        });
      }),
    ),
  );

  it.effect("warns of one driver on two trucks at once, naming the other trip", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const date = testDate();
        const one = yield* truck(10, 5000);
        const two = yield* truck(10, 5000);
        const first = yield* rpc.createTrip({ tripDate: date, truckCode: one.code });
        expect(first.clashes).toEqual([]);
        const second = yield* rpc.createTrip({
          tripDate: date,
          truckCode: two.code,
          driverCode: one.usualDriverCode,
        });
        const names = (clashes = second.clashes) => clashes?.map((c) => [c.kind, c.tripNo]);
        expect(names()).toEqual([["driver", first.tripNo]]);
        // Both trips say so, wherever they are read.
        const board = yield* rpc.getTripBoard({ date });
        expect(names(board.trips.find((t) => t.tripNo === first.tripNo)!.clashes)).toEqual([
          ["driver", second.tripNo],
        ]);
        // The delivery board says it in the same words.
        const delivery = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const week = yield* delivery.deliveryBoard({ weekOf: date });
        expect(week.trips.find((t) => t.tripNo === second.tripNo)!.warnings).toEqual([
          expect.stringContaining("ZZ Driver is on two trucks at once"),
        ]);
        // Later in the day the driver is free again.
        const later = yield* rpc.updateTrip({ tripNo: second.tripNo, departAt: "14:00" });
        expect(later.clashes).toEqual([]);
        // A trip put on a truck that is out then.
        const c = yield* customer(null);
        const despatchNo = yield* despatch(c, date);
        yield* rpc.setTripStops({ tripNo: first.tripNo, stops: [{ despatchNo }] });
        yield* rpc.setTripStatus({ tripNo: first.tripNo, status: "dispatched" });
        const moved = yield* rpc.updateTrip({
          tripNo: second.tripNo,
          truckCode: one.code,
          departAt: null,
        });
        expect(moved.clashes).toMatchObject([{ kind: "truck", tripNo: first.tripNo, out: true }]);
      }),
    ),
  );

  it.effect("plans to each site's needs, and says which it could not meet", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const date = testDate();
        yield* setup.updateTransportSettings({ plantLocation: PLANT, departAt: "07:30" });
        const plain = yield* truck(10, 50_000);
        const lift = yield* truck(4, 50_000);
        yield* setup.saveTruck({
          code: lift.code,
          tailLift: true,
          usualDriverCode: plain.usualDriverCode,
        });
        const far = yield* customer({ lat: 49.1, lng: -122.2 });
        const site = yield* customer({ lat: 49.2, lng: -122.3 });
        yield* sql`
          UPDATE customers SET delivery_restrictions = ${["tail_lift", "booking_24h"]},
                               call_ahead = true
          WHERE code = ${site.customerCode}
        `;
        const big = yield* despatch(far, date, { pallets: 8 });
        const needy = yield* despatch(site, date, { pallets: 3 });

        const both = yield* rpc.planTrips({ date, truckCodes: [plain.code, lift.code] });
        const tripOf = (no: number, trips = both.trips) =>
          trips.find((t) => t.despatchNos.includes(no))!;
        expect(tripOf(needy)).toMatchObject({
          truckCode: lift.code,
          stops: [{ unmet: [], toArrange: ["booking_24h"] }],
        });
        expect(tripOf(big).truckCode).toBe(plain.code);
        // The two trucks have one usual driver: the second trip out has none, and says why.
        expect(both.trips.filter((t) => t.driverName !== null)).toHaveLength(1);
        expect(both.trips.filter((t) => t.driverBusy !== null)).toHaveLength(1);

        // Without the truck with the lift, it goes all the same with a warning.
        const alone = yield* rpc.planTrips({
          date,
          truckCodes: [plain.code],
          departAt: "15:00",
          dayEndsAt: "15:30",
        });
        expect(tripOf(needy, alone.trips).stops.find((s) => s.despatchNo === needy)!.unmet).toEqual(
          ["tail_lift"],
        );
        expect(alone).toMatchObject({ departAt: "15:00", dayEndsAt: "15:30" });
        expect(alone.trips.every((t) => t.overMinutes > 0)).toBe(true);
        // The settings stay as they were.
        expect((yield* setup.getTransportSettings()).departAt).toBe("07:30");
      }),
    ),
  );

  it.effect("moves what a broken-down truck has left to another trip", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        yield* setup.updateTransportSettings({ plantLocation: PLANT, departAt: "07:30" });
        const date = cameBackDate();
        const lorry = yield* truck(10, 5000);
        const spare = yield* truck(10, 5000);
        const c = yield* customer({ lat: 49.1, lng: -122.2 });
        const nos = [yield* despatch(c, date), yield* despatch(c, date), yield* despatch(c, date)];
        const trip = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          despatchNos: nos,
        });
        const move = {
          tripNo: trip.tripNo,
          to: { truckCode: spare.code, driverCode: spare.usualDriverCode, departAt: null },
          reason: "Truck broke down",
        };
        // Nothing is on the road to move yet.
        expect((yield* drive.moveRestOfTrip(move).pipe(Effect.flip))._tag).toBe("InvalidState");
        // 22:30 in Vancouver: the stops after it are expected later than that.
        const out = yield* drive.recordDelivery({
          tripNo: trip.tripNo,
          despatchNo: nos[0]!,
          outcome: "delivered",
          receiverName: "ZZ Receiver",
          note: "",
          location: null,
          capturedAt: new Date(Date.parse(`${date}T22:30:00Z`) + 7 * 3_600_000),
          receipt: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]),
          idempotencyKey: zz("K"),
        });
        expect(out.stops.map((s) => s.arriveAt)).toEqual(["22:30", "22:30", "22:50"]);
        expect(out.estimate!.overMinutes).toBeGreaterThan(300);

        const rest = yield* drive.moveRestOfTrip(move);
        expect(rest).toMatchObject({ tripDate: date, truckCode: spare.code, status: "planned" });
        expect(rest.stops.map((s) => s.despatchNo)).toEqual(nos.slice(1));
        expect(rest.stops[0]!.cameBack).toMatchObject({ note: "Truck broke down" });
        const first = yield* rpc.getTrip({ tripNo: trip.tripNo });
        expect(first.status).toBe("done");
        expect(first.stops.map((s) => s.delivery?.outcome)).toEqual([
          "delivered",
          "not_delivered",
          "not_delivered",
        ]);
        // It is back: nothing on it is late any more.
        expect(first.estimate).toMatchObject({ lateStops: 0, overMinutes: 0 });
      }),
    ),
  );

  it.effect("keeps where a stop was sent, place and all, when its address changes later", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        yield* setup.updateTransportSettings({ plantLocation: PLANT, departAt: "07:30" });
        const date = cameBackDate();
        const lorry = yield* truck(10, 50_000);
        const c = yield* customer({ lat: 49.1, lng: -122.2 });
        const unplaced = yield* customer(null);
        const goes = (to: typeof c) =>
          Effect.gen(function* () {
            const despatchNo = yield* despatch(to, date);
            const { tripNo } = yield* rpc.createTrip({
              tripDate: date,
              truckCode: lorry.code,
              despatchNos: [despatchNo],
            });
            return { tripNo, despatchNo };
          });
        const delivered = yield* goes(c);
        const cameBack = yield* goes(c);
        const out = yield* goes(c);
        const planned = yield* goes(c);
        const lost = yield* goes(unplaced);
        for (const { tripNo } of [delivered, cameBack, out, lost])
          yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
        const at = { location: null, capturedAt: new Date(`${date}T18:00:00Z`) };
        yield* drive.recordDelivery({
          ...delivered,
          ...at,
          idempotencyKey: crypto.randomUUID(),
          outcome: "delivered",
          receiverName: "ZZ Receiver",
          note: "",
          receipt: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]),
        });
        yield* drive.recordNotDelivered({
          ...cameBack,
          ...at,
          idempotencyKey: crypto.randomUUID(),
          reason: "ZZ closed",
        });
        /** Where the trip says its stop is, and what its route and its clock make of that. */
        const where = ({ tripNo }: { tripNo: number }) =>
          rpc.getTrip({ tripNo }).pipe(
            Effect.map((t) => ({
              city: t.stops[0]!.deliverTo.city,
              location: t.stops[0]!.location,
              km: t.estimate?.totalKm,
              back: t.estimate?.backAt,
            })),
          );
        const all = Effect.all([where(delivered), where(cameBack), where(out)]);
        const before = yield* all;
        expect(before[0]).toMatchObject({
          city: "Testville",
          location: { lat: 49.1, lng: -122.2 },
          km: expect.any(Number),
        });

        // A place put right moves none of them; an address that had none helps the truck out.
        yield* sql`
          UPDATE customers SET latitude = 50, longitude = -121 WHERE code = ${c.customerCode}
        `;
        expect(yield* all).toEqual(before);
        yield* sql`
          UPDATE customers SET latitude = 49.3, longitude = -122.5
          WHERE code = ${unplaced.customerCode}
        `;
        expect((yield* where(lost)).location).toEqual({ lat: 49.3, lng: -122.5 });

        // The customer moves: only what is still here goes to the new address, and its place.
        yield* sql`
          UPDATE customers SET city = 'Newville', latitude = 51, longitude = -120
          WHERE code = ${c.customerCode}
        `;
        expect(yield* all).toEqual(before);
        const moved = { city: "Newville", location: { lat: 51, lng: -120 } };
        expect(yield* where(planned)).toMatchObject(moved);
        const waiting = (yield* rpc.getTripBoard({ date })).waiting;
        expect(waiting.find((s) => s.despatchNo === cameBack.despatchNo)).toMatchObject({
          deliverTo: { city: "Newville" },
          location: moved.location,
        });
        // The driver reads the same address the map is sent to.
        const day = yield* drive.getDriverDay({ date, driverCode: lorry.usualDriverCode! });
        expect(day.trips.find((t) => t.tripNo === out.tripNo)!.stops[0]).toMatchObject({
          deliverTo: { city: "Testville" },
          location: { lat: 49.1, lng: -122.2 },
        });

        // It had not left after all: its BOL follows the change again.
        yield* rpc.setTripStatus({ tripNo: out.tripNo, status: "planned" });
        expect(yield* where(out)).toMatchObject(moved);
      }),
    ),
  );

  it.effect("lists the addresses with deliveries to come that are not on the map", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const c = yield* customer(null);
        const placed = yield* customer({ lat: 49.1, lng: -122.2 });
        yield* openLine(c);
        yield* openLine(c);
        yield* openLine(placed);
        const codes = [c.customerCode, placed.customerCode];
        const found = (yield* rpc.listUnmappedPlaces()).filter((p) =>
          codes.includes(p.customerCode),
        );
        expect(found).toMatchObject([
          {
            customerCode: c.customerCode,
            deliveryAddressId: null,
            deliverTo: { city: "Testville" },
            bols: 0,
            orderLines: 2,
            nextOn: "2026-12-01",
          },
        ]);
      }),
    ),
  );

  it.effect("plans the day round trips with order lines on them, and says what it replaces", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const date = testDate();
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({ ...settings, plantLocation: PLANT });
        const lorry = yield* truck(10, 5000);
        const relief = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Relief" });
        const c = yield* customer({ lat: 49.2, lng: -122.3 });
        const lost = yield* customer(null);
        const waiting = yield* despatch(c, date);
        const nowhere = yield* despatch(lost, date);
        const lineId = yield* openLine(c);

        // One trip holds an order line, set up by hand; the other only a BOL not on the map.
        const held = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          driverCode: relief.code,
          departAt: "08:15",
          notes: "ZZ ring first",
        });
        yield* rpc.planOrderLines({ tripNo: held.tripNo, salesOrderLineIds: [lineId] });
        const bare = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          driverCode: relief.code,
          departAt: "13:00",
          notes: "ZZ take straps",
          despatchNos: [nowhere],
        });

        const preview = yield* rpc.planTrips({ date, truckCodes: [lorry.code] });
        expect(preview.kept).toEqual([held.tripNo]);
        expect(preview.replaced).toEqual([
          {
            tripNo: bare.tripNo,
            truckName: "ZZ Truck",
            driverName: "ZZ Relief",
            departAt: "13:00",
            notes: "ZZ take straps",
            despatchNos: [nowhere],
          },
        ]);
        expect(preview.notPlanned).toEqual([{ despatchNo: nowhere, reason: "no_location" }]);
        // The truck is out with the order line first: over 16 km each way and 20 minutes there.
        expect(preview.trips).toHaveLength(1);
        expect(preview.trips[0]!.departAt > "09:15").toBe(true);

        // A line planned onto the other trip since: the plan on screen didn't say it would stay.
        const second = yield* openLine(c);
        yield* rpc.planOrderLines({ tripNo: bare.tripNo, salesOrderLineIds: [second] });
        const use = {
          date,
          truckCodes: [lorry.code],
          apply: true,
          replaces: preview.replaced.map((t) => t.tripNo),
        };
        expect((yield* rpc.planTrips(use).pipe(Effect.flip))._tag).toBe("ValidationFailed");
        expect((yield* rpc.getTripBoard({ date })).trips).toHaveLength(2);
        yield* rpc.planOrderLines({ tripNo: null, salesOrderLineIds: [second] });

        const applied = yield* rpc.planTrips(use);
        const board = yield* rpc.getTripBoard({ date });
        expect(board.trips.map((t) => t.tripNo).sort()).toEqual(
          [held.tripNo, applied.trips[0]!.tripNo!].sort(),
        );
        expect(board.trips.find((t) => t.tripNo === held.tripNo)).toMatchObject({
          driverCode: relief.code,
          departAt: "08:15",
          notes: "ZZ ring first",
          lines: [{ salesOrderLineId: lineId }],
        });
        expect(applied.trips[0]!.despatchNos).toEqual([waiting]);
        expect(board.waiting.map((s) => s.despatchNo)).toEqual([nowhere]);
      }),
    ),
  );

  it.effect("counts the drops of its planned lines in a trip's return time and km", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const date = testDate();
        const settings = yield* setup.getTransportSettings();
        yield* setup.updateTransportSettings({ ...settings, plantLocation: PLANT });
        const lorry = yield* truck(10, 5000);
        const north = yield* customer({ lat: 49.2, lng: -122.3 });
        const east = yield* customer({ lat: 49.05, lng: -122.1 });
        const lost = yield* customer(null);
        const { tripNo } = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        const plan = (salesOrderLineIds: ReadonlyArray<number>) =>
          rpc
            .planOrderLines({ tripNo, salesOrderLineIds })
            .pipe(Effect.andThen(Effect.map(rpc.getTrip({ tripNo }), (t) => t.estimate)));

        // Only a line not on the map: there is nothing to work a time out from.
        expect(yield* plan([yield* openLine(lost)])).toBeNull();
        const one = (yield* plan([yield* openLine(north)]))!;
        // 16.7 km each way in a straight line.
        expect(one.totalKm).toBeCloseTo(2 * 16.68 * settings.roadFactor, 0);
        expect(one.backAt > one.leavesAt).toBe(true);
        expect(one.lateStops).toBe(0);
        // Another line for the same place is the same drop; one for elsewhere is a drop more.
        expect(yield* plan([yield* openLine(north)])).toEqual(one);
        const two = (yield* plan([yield* openLine(east)]))!;
        expect(two.totalKm).toBeGreaterThan(one.totalKm);
        expect(two.backAt > one.backAt).toBe(true);

        // A BOL to the first place takes over its lines' drop.
        const bol = yield* despatch(north, date);
        const withBol = yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo: bol }] });
        expect(withBol.estimate).toEqual(two);
        // The truck leaves without the lines that have not shipped.
        const out = yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
        expect(out.estimate).toEqual(one);
      }),
    ),
  );

  it.effect("plans each load onto a truck that can carry it", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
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

  it.effect(
    "frees a load that came back for another trip, keeping what happened on the first",
    () =>
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const date = cameBackDate();
        const later = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}` as IsoDate;
        const lorry = yield* truck(10, 5000);
        const c = yield* customer(null);
        const back = yield* despatch(c, date);
        const good = yield* despatch(c, date);
        const first = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          despatchNos: [back, good],
        });
        const key = zz("K");
        const failure = {
          tripNo: first.tripNo,
          despatchNo: back,
          reason: "ZZ customer closed",
          location: null,
          capturedAt: new Date(`${date}T20:00:00Z`),
          idempotencyKey: `${key}-back`,
        };
        expect(
          (yield* drive.recordNotDelivered({ ...failure, reason: " " }).pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        const out = yield* drive.recordNotDelivered(failure);
        expect(out.status).toBe("dispatched");
        expect(out.stops[0]!.delivery).toMatchObject({
          outcome: "not_delivered",
          note: "ZZ customer closed",
        });
        // Sent again by the phone, it is one attempt; recorded by someone else, it is refused.
        yield* drive.recordNotDelivered(failure);
        expect(
          (yield* drive
            .recordNotDelivered({ ...failure, idempotencyKey: `${key}-other` })
            .pipe(Effect.flip))._tag,
        ).toBe("InvalidState");
        // It is no proof of delivery, and it counts as done: the last delivery brings the trip home.
        const waitingBol = yield* despatches.getDespatch({ despatchNo: back });
        expect(waitingBol).toMatchObject({ delivery: null, proofOfDelivery: null, tripNo: null });
        expect(waitingBol.pastDeliveries).toHaveLength(1);
        const signed = {
          outcome: "delivered" as const,
          receiverName: "ZZ Receiver",
          note: "",
          location: null,
          capturedAt: new Date(`${date}T21:00:00Z`),
          receipt: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]),
        };
        const home = yield* drive.recordDelivery({
          ...signed,
          tripNo: first.tripNo,
          despatchNo: good,
          idempotencyKey: `${key}-good`,
        });
        expect(home.status).toBe("done");

        // It waits on any later day, and on the delivery board, until it is planned again.
        const waiting = (yield* rpc.getTripBoard({ date: later })).waiting;
        expect(waiting.find((s) => s.despatchNo === back)?.cameBack).toMatchObject({
          tripNo: first.tripNo,
          note: "ZZ customer closed",
        });
        const cameBack = Effect.map(board.deliveryBoard({ weekOf: date }), (b) =>
          b.cameBack.map((x) => x.despatchNo),
        );
        expect(yield* cameBack).toContain(back);
        const second = yield* rpc.createTrip({
          tripDate: later,
          truckCode: lorry.code,
          despatchNos: [back],
        });
        expect(second.stops[0]).toMatchObject({ delivery: null });
        expect(second.stops[0]!.cameBack?.tripNo).toBe(first.tripNo);
        expect(yield* cameBack).not.toContain(back);
        expect((yield* despatches.getDespatch({ despatchNo: back })).tripNo).toBe(second.tripNo);
        // The first trip says where it is now, and can't sign for it: the new trip still has it to do.
        const wentAgain = Effect.map(
          rpc.getTrip({ tripNo: first.tripNo }),
          (trip) => trip.stops.find((s) => s.despatchNo === back)?.wentAgain,
        );
        expect(yield* wentAgain).toEqual({
          tripNo: second.tripNo,
          delivered: false,
          outcome: null,
        });
        const afterAll = yield* drive
          .recordDelivery({
            ...signed,
            tripNo: first.tripNo,
            despatchNo: back,
            idempotencyKey: `${key}-after-all`,
          })
          .pipe(Effect.flip);
        expect(afterAll).toMatchObject({ _tag: "InvalidState" });
        expect((yield* rpc.getTrip({ tripNo: second.tripNo })).stops[0]!.delivery).toBeNull();
        // On its way again, it can't be said to have arrived the first time.
        expect(
          (yield* drive
            .changeDelivery({
              despatchNo: back,
              outcome: "delivered",
              receiverName: "ZZ Receiver",
              note: "",
            })
            .pipe(Effect.flip))._tag,
        ).toBe("InvalidState");

        const delivered = yield* drive.recordDelivery({
          ...signed,
          tripNo: second.tripNo,
          despatchNo: back,
          idempotencyKey: `${key}-again`,
        });
        expect(delivered.status).toBe("done");
        expect(yield* wentAgain).toEqual({
          tripNo: second.tripNo,
          delivered: true,
          outcome: "delivered",
        });
        const firstAgain = yield* rpc.getTrip({ tripNo: first.tripNo });
        expect(firstAgain.stops.map((s) => s.delivery?.outcome)).toEqual([
          "not_delivered",
          "delivered",
        ]);
        const bol = yield* despatches.getDespatch({ despatchNo: back });
        expect(bol.delivery).toMatchObject({ tripNo: second.tripNo, outcome: "delivered" });
        expect(bol.pastDeliveries.map((p) => [p.outcome, p.replacedAt])).toEqual([
          ["not_delivered", null],
        ]);
      }),
  );

  it.effect(
    "says when a load that came back was cancelled, so nobody counts its BOL to print",
    () =>
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const date = cameBackDate();
        const lorry = yield* truck(10, 5000);
        const c = yield* customer(null);
        const back = yield* despatch(c, date);
        const good = yield* despatch(c, date);
        const { tripNo } = yield* rpc.createTrip({
          tripDate: date,
          truckCode: lorry.code,
          despatchNos: [back, good],
        });
        yield* drive.recordNotDelivered({
          tripNo,
          despatchNo: back,
          reason: "ZZ customer closed",
          location: null,
          capturedAt: new Date(`${date}T20:00:00Z`),
          idempotencyKey: `${zz("K")}-back`,
        });
        yield* despatches.cancelDespatch({ despatchNo: back, reason: "ZZ test" });
        const { stops } = yield* rpc.getTrip({ tripNo });
        expect(stops.map((s) => [s.despatchNo, s.cancelled])).toEqual([
          [back, true],
          [good, false],
        ]);
      }),
  );

  it.effect("changes a delivery, keeping the record as it was", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(TripRpcs);
      const drive = yield* RpcTest.makeClient(DriverRpcs);
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
      const sql = yield* SqlClient.SqlClient;
      const date = cameBackDate();
      const code = zz("D");
      const email = `${code.toLowerCase()}@rlpackaging.ca`;
      yield* setup.saveDriver({ code, name: "ZZ Driver", email });
      const lorry = yield* setup.saveTruck({
        code: zz("T"),
        name: "ZZ Truck",
        floorSpots: 10,
        maxWeightLb: 5000,
        usualDriverCode: code,
      });
      const driver = as(
        staffUserWithRoles({ id: testUser.id, email, name: "ZZ Driver" }, ["driver"]),
      );
      const c = yield* customer(null);
      const no = yield* despatch(c, date);
      const trip = yield* rpc.createTrip({
        tripDate: date,
        truckCode: lorry.code,
        despatchNos: [no],
      });
      const receipt = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 8, 9]);
      const change = { despatchNo: no, receiverName: "ZZ Receiver", note: "" };
      expect(
        (yield* drive.changeDelivery({ ...change, outcome: "delivered" }).pipe(Effect.flip))._tag,
      ).toBe("InvalidState");
      const delivery = {
        tripNo: trip.tripNo,
        despatchNo: no,
        outcome: "delivered" as const,
        receiverName: "ZZ Receiver",
        note: "",
        location: null,
        capturedAt: new Date(`${date}T20:00:00Z`),
        receipt,
        idempotencyKey: `${code}-change`,
      };
      yield* drive.recordDelivery(delivery).pipe(driver);

      // The driver may correct their own, for a while; then only the office.
      yield* drive
        .changeDelivery({ ...change, outcome: "short", note: "ZZ one pallet short" })
        .pipe(driver);
      yield* sql`
        UPDATE stop_deliveries SET recorded_at = now() - interval '31 minutes'
        WHERE despatch_no = ${no}
      `;
      yield* sql`
        UPDATE delivery_history SET recorded_at = now() - interval '32 minutes'
        WHERE despatch_no = ${no}
      `;
      expect(
        (yield* drive.changeDelivery({ ...change, outcome: "delivered" }).pipe(driver, Effect.flip))
          ._tag,
      ).toBe("InvalidState");
      expect(
        (yield* drive
          .changeDelivery({ ...change, outcome: "delivered" })
          .pipe(asRoles(["sales"]), Effect.flip))._tag,
      ).toBe("Forbidden");
      // The capture sent again by the phone does not undo the change.
      yield* drive.recordDelivery(delivery).pipe(driver);
      const short = yield* despatches.getDespatch({ despatchNo: no });
      expect(short.delivery).toMatchObject({ outcome: "short", note: "ZZ one pallet short" });
      expect(short.proofOfDelivery).not.toBeNull();
      expect(short.pastDeliveries).toHaveLength(1);
      expect(short.pastDeliveries[0]).toMatchObject({ outcome: "delivered", hasReceipt: false });

      // It never arrived: the signed receipt leaves the BOL but is kept with the record.
      const never = {
        ...change,
        outcome: "not_delivered" as const,
        note: "ZZ wrong BOL signed",
        reason: "ZZ office",
      };
      yield* drive.changeDelivery(never);
      // Saved twice, it is changed once.
      yield* drive.changeDelivery(never);
      const came = yield* despatches.getDespatch({ despatchNo: no });
      expect(came).toMatchObject({ delivery: null, proofOfDelivery: null, tripNo: null });
      expect(came.pastDeliveries.map((p) => p.outcome)).toEqual([
        "delivered",
        "short",
        "not_delivered",
      ]);
      expect(came.pastDeliveries[1]).toMatchObject({
        hasReceipt: true,
        replacedReason: "ZZ office",
        replacedBy: testUser.name,
      });
      const kept = yield* despatches.getPastReceipt({
        despatchNo: no,
        pastDeliveryId: came.pastDeliveries[1]!.id,
      });
      expect([...kept.data]).toEqual([...receipt]);

      // It did arrive after all: the stop is delivered again, and nothing is lost.
      yield* drive.changeDelivery({ ...change, outcome: "delivered" });
      const after = yield* despatches.getDespatch({ despatchNo: no });
      expect(after).toMatchObject({ tripNo: trip.tripNo });
      expect(after.delivery).toMatchObject({ outcome: "delivered", receiverName: "ZZ Receiver" });
      expect(after.pastDeliveries.every((p) => p.replacedAt !== null)).toBe(true);
    }),
  );
});
