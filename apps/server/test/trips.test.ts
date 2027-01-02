import { expect } from "@effect/vitest";
import { type IsoDate, staffUserWithRoles, type TripStop } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { deliveryAddress, salesOrder } from "./records.ts";
import {
  as,
  asRoles,
  type Columns,
  refusedAs,
  rpc,
  sql,
  suite,
  takeNumbers,
  testUser,
  update,
  zz,
} from "./support.ts";
import {
  customerAt,
  handedOver,
  newTrip,
  newTruck,
  notDelivered,
  PLANT,
  RECEIPT,
  shipPallets,
  signedFor,
  testDate,
} from "./transport-records.ts";

/**
 * Gone by, because a load that comes back undelivered in another test file (today, or on a day of
 * its own from 2040) waits on every later day; and after the years whose unbilled loads the
 * accounting period tests count.
 */
const pastDate = () => testDate(2022, 2024);

/**
 * For loads that come back undelivered: they wait on every later day, so they come back later than
 * any other test's day, even when the test stops halfway.
 */
const cameBackDate = () => testDate(2095, 2095);

const HERE = { lat: 49.1, lng: -122.2 };
const NORTH = { lat: 49.2, lng: -122.3 };
const EAST = { lat: 49.05, lng: -122.1 };

/** An open order line for one pallet of the customer's item. */
const openLine = (c: { customerCode: string; partId: number }) =>
  Effect.map(
    salesOrder(c.customerCode, [{ partId: c.partId, quantity: 10, dueOn: "2026-12-01" }]),
    (order) => order.lineId,
  );

/** A driver with a truck of theirs, and a way to make a call signed in as them. */
const driverWithTruck = Effect.gen(function* () {
  const code = zz("D");
  const name = "ZZ Driver";
  const email = `${code.toLowerCase()}@rlpackaging.ca`;
  yield* rpc.saveDriver({ code, name, mobile: "604-555-0199", email });
  const driver = as(staffUserWithRoles({ id: testUser.id, email, name }, ["driver"]));
  return { code, driver, lorry: yield* newTruck({ usualDriverCode: code }) };
});

const despatchNosOf = (stops: ReadonlyArray<TripStop>) => stops.map((s) => s.despatchNo);
const waitingOn = (date: IsoDate) => Effect.map(rpc.getTripBoard({ date }), (b) => b.waiting);
/** Where trips leave from and when, in the transport settings. */
const fromPlant = { plantLocation: PLANT, departAt: "07:30" };

suite("trip RPCs", (it) => {
  it("builds a trip from our own truck's despatches and checks its load", function* () {
    const date = pastDate();
    const lorry = yield* newTruck({ floorSpots: 3, maxWeightLb: 1000 });
    const c = yield* customerAt(HERE);
    const two = yield* shipPallets(c, date, { pallets: 2, grossWeight: 600 });
    const one = yield* shipPallets(c, date);
    const carried = yield* shipPallets(c, date, { deliveryMethod: "carrier" });

    const waiting = yield* waitingOn(date);
    expect(despatchNosOf(waiting)).toEqual([two, one]);
    expect(waiting[0]).toMatchObject({
      pallets: 2,
      spots: 2,
      spotsSet: false,
      weightLb: 600,
      deliverTo: { lines: ["1 ZZ Road"] },
      customerPos: ["PO-ZZ1"],
    });

    const trip = yield* newTrip(date, lorry, [two, one]);
    const { tripNo } = trip;
    expect(trip).toMatchObject({
      status: "planned",
      driverCode: lorry.usualDriverCode,
      floorSpots: 3,
      spotsUsed: 3,
      weightLb: 600,
      stopsWithoutWeight: 1,
      stops: [
        { seq: 1, despatchNo: two },
        { seq: 2, despatchNo: one },
      ],
    });
    expect(yield* waitingOn(date)).toEqual([]);

    // A despatch goes on one trip, and only on our own truck.
    const other = yield* newTrip(date, lorry);
    for (const despatchNo of [two, carried]) {
      yield* rpc
        .setTripStops({ tripNo: other.tripNo, stops: [{ despatchNo }] })
        .pipe(refusedAs("InvalidState"));
    }
    yield* rpc.deleteTrip({ tripNo: other.tripNo });

    // Reordered, with a sheet pallet taking two spots: over the truck's three.
    const called = yield* rpc.setStopCalled({ tripNo, despatchNo: two, called: true });
    expect(called.stops[0]!.calledAt).not.toBeNull();
    const stops = [{ despatchNo: one, spots: 2 }, { despatchNo: two }];
    const reordered = yield* rpc.setTripStops({ tripNo, stops });
    expect(reordered.stops.map((s) => [s.despatchNo, s.spots, s.spotsSet])).toEqual([
      [one, 2, true],
      [two, 2, false],
    ]);
    expect(reordered.spotsUsed).toBe(4);
    // The call-ahead tick stays with its despatch.
    expect(reordered.stops[1]!.calledAt).not.toBeNull();

    // A change made from an older look at the trip is refused, not put back as it was.
    yield* rpc
      .setTripStops({ tripNo, stops: [{ despatchNo: two }], seen: [two, one] })
      .pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getTrip({ tripNo })).stops).toHaveLength(2);

    // Adding asks for no list: it goes after what is on the trip now, once.
    const [three, four] = [yield* shipPallets(c, date), yield* shipPallets(c, date)];
    const added = yield* Effect.all(
      [three, four, three].map((no) => rpc.addTripStops({ tripNo, despatchNos: [no] })),
      { concurrency: "unbounded" },
    );
    expect(added).toHaveLength(3);
    const all = (yield* rpc.getTrip({ tripNo })).stops;
    expect(despatchNosOf(all).slice(0, 2)).toEqual([one, two]);
    expect(new Set(despatchNosOf(all).slice(2))).toEqual(new Set([three, four]));
    // Spots set by hand and the call-ahead tick stay.
    expect(all[0]).toMatchObject({ spots: 2, spotsSet: true });
    expect(all[1]!.calledAt).not.toBeNull();
    yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo: one }, { despatchNo: two }] });
    // Shipped and off a trip, they would wait on every later day, the next tests' too.
    for (const despatchNo of [three, four]) {
      yield* update("despatch_notes", { despatchNo }, { status: "cancelled" });
    }

    // The shop floor sees where it goes by name only.
    const floor = yield* rpc.getTrip({ tripNo }).pipe(asRoles(["shopfloor"]));
    expect(floor.stops[0]).toMatchObject({
      deliverTo: { lines: [], phone: "", city: "" },
      location: null,
    });
    const set = (status: "planned" | "dispatched" | "done") =>
      rpc.setTripStatus({ tripNo, status });
    yield* set("dispatched").pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));

    // Out on the road it is locked; back to planned to change it.
    yield* set("done").pipe(refusedAs("InvalidState"));
    expect((yield* set("dispatched")).dispatchedAt).not.toBeNull();
    yield* rpc
      .setTripStops({ tripNo, stops: [{ despatchNo: one }] })
      .pipe(refusedAs("InvalidState"));
    yield* rpc.addTripStops({ tripNo, despatchNos: [three] }).pipe(refusedAs("InvalidState"));
    yield* rpc.deleteTrip({ tripNo }).pipe(refusedAs("InvalidState"));
    expect((yield* set("done")).doneAt).not.toBeNull();
    yield* set("dispatched");
    yield* set("planned");

    // A cancelled despatch comes off its trip; so does one handed to a carrier.
    yield* rpc.cancelDespatch({ despatchNo: one, reason: "ZZ test" });
    yield* rpc.setDespatchDelivery({ despatchNo: two, deliveryMethod: "carrier" });
    expect((yield* rpc.getTrip({ tripNo })).stops).toEqual([]);
    // A trip with no stops can't leave.
    yield* set("dispatched").pipe(refusedAs("InvalidState"));
    yield* rpc.deleteTrip({ tripNo });
    yield* rpc.getTrip({ tripNo }).pipe(refusedAs("NotFound"));
  });

  // Plan the day keeps a pasted place on it: without it the place went on the customer's own.
  it.rolledBack(
    "says which delivery address a stop goes to, on a trip or waiting for one",
    function* () {
      yield* takeNumbers;
      const date = pastDate();
      const c = yield* customerAt(null);
      const site = yield* deliveryAddress(c.customerCode, 1);
      const toSite = yield* shipPallets(c, date, { deliveryAddressId: site });
      const toAccount = yield* shipPallets(c, date);
      const goesTo = (stops: ReadonlyArray<TripStop>) =>
        new Map(stops.map((s) => [s.despatchNo, s.deliveryAddressId]));
      const expected = new Map([
        [toSite, site],
        [toAccount, null],
      ]);

      expect(goesTo(yield* waitingOn(date))).toEqual(expected);
      const trip = yield* newTrip(date, yield* newTruck(), [toSite, toAccount]);
      expect(goesTo(trip.stops)).toEqual(expected);
    },
  );

  it.rolledBack("plans the day into the fewest trips, morning stops first", function* () {
    yield* takeNumbers;
    const date = pastDate();
    const settings = yield* rpc.updateTransportSettings({ plantLocation: null });
    const lorry = yield* newTruck({ floorSpots: 2 });
    const north = yield* customerAt(NORTH);
    const east = yield* customerAt(EAST);
    const lost = yield* customerAt(null);
    const anyTime = yield* shipPallets(north, date, { grossWeight: 500 });
    const am = { grossWeight: 500, deliveryWindow: "am" };
    const morning = yield* shipPallets(east, date, am);
    const third = yield* shipPallets(north, date, { grossWeight: 500 });
    const nowhere = yield* shipPallets(lost, date);

    const plan = (more: { apply?: boolean } = {}) =>
      rpc.planTrips({ date, truckCodes: [lorry.code], ...more });
    yield* plan().pipe(refusedAs("ValidationFailed"));
    yield* rpc.updateTransportSettings({ plantLocation: PLANT });

    const { trips, notPlanned } = yield* plan();
    expect(trips).toHaveLength(2);
    expect(trips.every((t) => t.spots <= 2 && t.tripNo === null)).toBe(true);
    expect(trips[0]!.despatchNos[0]).toBe(morning);
    expect(trips.flatMap((t) => t.despatchNos).sort()).toEqual([anyTime, morning, third].sort());
    expect(notPlanned).toEqual([{ despatchNo: nowhere, reason: "no_location" }]);
    // The second trip leaves once the first is back and reloaded.
    expect(trips[1]!.departAt > trips[0]!.backAt).toBe(true);
    // Only a preview: nothing changed.
    expect((yield* rpc.getTripBoard({ date })).trips).toEqual([]);

    const applied = yield* plan({ apply: true });
    const board = yield* rpc.getTripBoard({ date });
    expect(board.trips.map((t) => t.tripNo)).toEqual(applied.trips.map((t) => t.tripNo));
    expect(board.trips[0]).toMatchObject({
      driverCode: lorry.usualDriverCode,
      departAt: null,
      estimate: { leavesAt: settings.departAt },
    });
    expect(board.trips[1]!.departAt).toBe(applied.trips[1]!.departAt);
    expect(despatchNosOf(board.waiting)).toEqual([nowhere]);

    // Planning again replaces the planned trips but keeps one that has left.
    yield* rpc.setTripStatus({ tripNo: board.trips[0]!.tripNo, status: "dispatched" });
    expect((yield* plan({ apply: true })).trips).toHaveLength(1);
    const after = yield* rpc.getTripBoard({ date });
    expect(after.trips.map((t) => t.status)).toEqual(["dispatched", "planned"]);
    expect(after.trips.some((t) => t.tripNo === board.trips[1]!.tripNo)).toBe(false);
  });

  it.rolledBack("never waits for a trip with a BOL the supplier delivers", function* () {
    const date = pastDate();
    const c = yield* customerAt(HERE);
    const ours = yield* shipPallets(c, date);
    const direct = yield* shipPallets(c, date);
    yield* update("despatch_lines", { despatchNo: direct }, { dropShip: true });
    expect(despatchNosOf(yield* waitingOn(date))).toEqual([ours]);
    yield* newTrip(date, yield* newTruck(), [direct]).pipe(refusedAs("InvalidState"));
    // With no driver of ours, the office says what became of it.
    const capturedAt = new Date(`${date}T20:00:00Z`);
    yield* rpc.recordDeliveryWithoutTrip(handedOver(direct, { capturedAt }));
  });

  it.rolledBack("warns of one driver on two trucks at once, naming the other trip", function* () {
    yield* takeNumbers;
    const date = pastDate();
    const one = yield* newTruck();
    const two = yield* newTruck();
    const first = yield* newTrip(date, one);
    expect(first.clashes).toEqual([]);
    const second = yield* newTrip(date, two, [], { driverCode: one.usualDriverCode });
    const names = (clashes = second.clashes) => clashes?.map((c) => [c.kind, c.tripNo]);
    expect(names()).toEqual([["driver", first.tripNo]]);
    // Both trips say so, wherever they are read.
    const board = yield* rpc.getTripBoard({ date });
    expect(names(board.trips.find((t) => t.tripNo === first.tripNo)!.clashes)).toEqual([
      ["driver", second.tripNo],
    ]);
    // The delivery board says it in the same words.
    const week = yield* rpc.deliveryBoard({ weekOf: date });
    expect(week.trips.find((t) => t.tripNo === second.tripNo)!.warnings).toEqual([
      expect.stringContaining("ZZ Driver is on two trucks at once"),
    ]);
    // Later in the day the driver is free again.
    const later = yield* rpc.updateTrip({ tripNo: second.tripNo, departAt: "14:00" });
    expect(later.clashes).toEqual([]);
    // A trip put on a truck that is out then.
    const despatchNo = yield* shipPallets(yield* customerAt(null), date);
    yield* rpc.setTripStops({ tripNo: first.tripNo, stops: [{ despatchNo }] });
    yield* rpc.setTripStatus({ tripNo: first.tripNo, status: "dispatched" });
    const toOne = { tripNo: second.tripNo, truckCode: one.code, departAt: null };
    expect((yield* rpc.updateTrip(toOne)).clashes).toMatchObject([
      { kind: "truck", tripNo: first.tripNo, out: true },
    ]);
  });

  it.rolledBack("plans to each site's needs, and says which it could not meet", function* () {
    yield* takeNumbers;
    const date = pastDate();
    yield* rpc.updateTransportSettings(fromPlant);
    const plain = yield* newTruck({ maxWeightLb: 50_000 });
    const lift = yield* newTruck({
      floorSpots: 4,
      maxWeightLb: 50_000,
      tailLift: true,
      usualDriverCode: plain.usualDriverCode,
    });
    const far = yield* customerAt(HERE);
    const site = yield* customerAt(NORTH, {
      deliveryRestrictions: ["tail_lift", "booking_24h"],
      callAhead: true,
    });
    const big = yield* shipPallets(far, date, { pallets: 8 });
    const needy = yield* shipPallets(site, date, { pallets: 3 });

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
    expect(tripOf(needy, alone.trips).stops.find((s) => s.despatchNo === needy)!.unmet).toEqual([
      "tail_lift",
    ]);
    expect(alone).toMatchObject({ departAt: "15:00", dayEndsAt: "15:30" });
    expect(alone.trips.every((t) => t.overMinutes > 0)).toBe(true);
    // The settings stay as they were.
    expect((yield* rpc.getTransportSettings()).departAt).toBe("07:30");
  });

  it.rolledBack("moves what a broken-down truck has left to another trip", function* () {
    yield* takeNumbers;
    yield* rpc.updateTransportSettings(fromPlant);
    const date = cameBackDate();
    const spare = yield* newTruck();
    const c = yield* customerAt(HERE);
    const nos = yield* Effect.replicateEffect(shipPallets(c, date), 3);
    const { tripNo } = yield* newTrip(date, yield* newTruck(), nos);
    const move = {
      tripNo,
      to: { truckCode: spare.code, driverCode: spare.usualDriverCode, departAt: null },
      reason: "Truck broke down",
    };
    // Nothing is on the road to move yet.
    yield* rpc.moveRestOfTrip(move).pipe(refusedAs("InvalidState"));
    // 22:30 in Vancouver: the stops after it are expected later than that.
    const capturedAt = new Date(Date.parse(`${date}T22:30:00Z`) + 7 * 3_600_000);
    const out = yield* rpc.recordDelivery(
      signedFor({ tripNo, despatchNo: nos[0]! }, { capturedAt }),
    );
    expect(out.stops.map((s) => s.arriveAt)).toEqual(["22:30", "22:30", "22:50"]);
    expect(out.estimate!.overMinutes).toBeGreaterThan(300);

    const rest = yield* rpc.moveRestOfTrip(move);
    expect(rest).toMatchObject({ tripDate: date, truckCode: spare.code, status: "planned" });
    expect(despatchNosOf(rest.stops)).toEqual(nos.slice(1));
    expect(rest.stops[0]!.cameBack).toMatchObject({ note: "Truck broke down" });
    const first = yield* rpc.getTrip({ tripNo });
    expect(first.stops.map((s) => s.delivery?.outcome)).toEqual([
      "delivered",
      "not_delivered",
      "not_delivered",
    ]);
    // It is back: nothing on it is late any more.
    expect(first).toMatchObject({ status: "done", estimate: { lateStops: 0, overMinutes: 0 } });
  });

  it.rolledBack(
    "keeps where a stop was sent, place and all, when its address changes later",
    function* () {
      yield* takeNumbers;
      yield* rpc.updateTransportSettings(fromPlant);
      const date = cameBackDate();
      const lorry = yield* newTruck({ maxWeightLb: 50_000 });
      const c = yield* customerAt(HERE);
      const unplaced = yield* customerAt(null);
      const goes = (to: typeof c) =>
        Effect.gen(function* () {
          const despatchNo = yield* shipPallets(to, date);
          const { tripNo } = yield* newTrip(date, lorry, [despatchNo]);
          return { tripNo, despatchNo };
        });
      const delivered = yield* goes(c);
      const cameBack = yield* goes(c);
      const out = yield* goes(c);
      const planned = yield* goes(c);
      const lost = yield* goes(unplaced);
      for (const { tripNo } of [delivered, cameBack, out, lost])
        yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
      const capturedAt = new Date(`${date}T18:00:00Z`);
      yield* rpc.recordDelivery(signedFor(delivered, { capturedAt }));
      yield* rpc.recordNotDelivered(notDelivered(cameBack, { capturedAt }));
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
        location: HERE,
        km: expect.any(Number),
      });

      // A place put right moves none of them; an address that had none helps the truck out.
      const change = (to: typeof c, columns: Columns) =>
        update("customers", { code: to.customerCode }, columns);
      yield* change(c, { latitude: 50, longitude: -121 });
      expect(yield* all).toEqual(before);
      yield* change(unplaced, { latitude: 49.3, longitude: -122.5 });
      expect((yield* where(lost)).location).toEqual({ lat: 49.3, lng: -122.5 });

      // The customer moves: only what is still here goes to the new address, and its place.
      yield* change(c, { city: "Newville", latitude: 51, longitude: -120 });
      expect(yield* all).toEqual(before);
      const location = { lat: 51, lng: -120 };
      expect(yield* where(planned)).toMatchObject({ city: "Newville", location });
      const waiting = yield* waitingOn(date);
      expect(waiting.find((s) => s.despatchNo === cameBack.despatchNo)).toMatchObject({
        deliverTo: { city: "Newville" },
        location,
      });
      // The driver reads the same address the map is sent to.
      const day = yield* rpc.getDriverDay({ date, driverCode: lorry.usualDriverCode! });
      expect(day.trips.find((t) => t.tripNo === out.tripNo)!.stops[0]).toMatchObject({
        deliverTo: { city: "Testville" },
        location: HERE,
      });

      // It had not left after all: its BOL follows the change again.
      yield* rpc.setTripStatus({ tripNo: out.tripNo, status: "planned" });
      expect(yield* where(out)).toMatchObject({ city: "Newville", location });
    },
  );

  it.rolledBack(
    "lists the addresses with deliveries to come that are not on the map",
    function* () {
      const c = yield* customerAt(null);
      const placed = yield* customerAt(HERE);
      yield* openLine(c);
      yield* openLine(c);
      yield* openLine(placed);
      const codes: Array<string> = [c.customerCode, placed.customerCode];
      const found = (yield* rpc.listUnmappedPlaces()).filter((p) => codes.includes(p.customerCode));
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
    },
  );

  it.rolledBack(
    "plans the day round trips with order lines on them, and says what it replaces",
    function* () {
      yield* takeNumbers;
      const date = pastDate();
      yield* rpc.updateTransportSettings({ plantLocation: PLANT });
      const lorry = yield* newTruck();
      const relief = yield* rpc.saveDriver({ code: zz("D"), name: "ZZ Relief" });
      const c = yield* customerAt(NORTH);
      const waiting = yield* shipPallets(c, date);
      const nowhere = yield* shipPallets(yield* customerAt(null), date);
      const lineId = yield* openLine(c);

      // One trip holds an order line, set up by hand; the other only a BOL not on the map.
      const byHand = { driverCode: relief.code, departAt: "08:15", notes: "ZZ ring first" };
      const held = yield* newTrip(date, lorry, [], byHand);
      yield* rpc.planOrderLines({ tripNo: held.tripNo, salesOrderLineIds: [lineId] });
      const bare = yield* newTrip(date, lorry, [nowhere], {
        driverCode: relief.code,
        departAt: "13:00",
        notes: "ZZ take straps",
      });

      const preview = yield* rpc.planTrips({ date, truckCodes: [lorry.code] });
      expect(preview).toMatchObject({
        kept: [held.tripNo],
        notPlanned: [{ despatchNo: nowhere, reason: "no_location" }],
      });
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
      // The truck is out with the order line first: over 16 km each way and 20 minutes there.
      expect(preview.trips).toHaveLength(1);
      expect(preview.trips[0]!.departAt > "09:15").toBe(true);

      // A line planned onto the other trip since: the plan on screen didn't say it would stay.
      const salesOrderLineIds = [yield* openLine(c)];
      yield* rpc.planOrderLines({ tripNo: bare.tripNo, salesOrderLineIds });
      const replaces = preview.replaced.map((t) => t.tripNo);
      const use = { date, truckCodes: [lorry.code], apply: true, replaces };
      yield* rpc.planTrips(use).pipe(refusedAs("ValidationFailed"));
      expect((yield* rpc.getTripBoard({ date })).trips).toHaveLength(2);
      yield* rpc.planOrderLines({ tripNo: null, salesOrderLineIds });

      const applied = yield* rpc.planTrips(use);
      const board = yield* rpc.getTripBoard({ date });
      expect(board.trips.map((t) => t.tripNo).sort()).toEqual(
        [held.tripNo, applied.trips[0]!.tripNo!].sort(),
      );
      expect(board.trips.find((t) => t.tripNo === held.tripNo)).toMatchObject({
        ...byHand,
        lines: [{ salesOrderLineId: lineId }],
      });
      expect(applied.trips[0]!.despatchNos).toEqual([waiting]);
      expect(despatchNosOf(board.waiting)).toEqual([nowhere]);
    },
  );

  it.rolledBack(
    "counts the drops of its planned lines in a trip's return time and km",
    function* () {
      yield* takeNumbers;
      const date = pastDate();
      const settings = yield* rpc.updateTransportSettings({ plantLocation: PLANT });
      const north = yield* customerAt(NORTH);
      const east = yield* customerAt(EAST);
      const lost = yield* customerAt(null);
      const { tripNo } = yield* newTrip(date, yield* newTruck());
      /** What the trip comes to with a new order line of the customer's on it too. */
      const withLineFor = (c: typeof north) =>
        Effect.gen(function* () {
          yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [yield* openLine(c)] });
          return (yield* rpc.getTrip({ tripNo })).estimate;
        });

      // Only a line not on the map: there is nothing to work a time out from.
      expect(yield* withLineFor(lost)).toBeNull();
      const one = (yield* withLineFor(north))!;
      // 16.7 km each way in a straight line.
      expect(one).toMatchObject({
        totalKm: expect.closeTo(2 * 16.68 * settings.roadFactor, 0),
        lateStops: 0,
      });
      expect(one.backAt > one.leavesAt).toBe(true);
      // Another line for the same place is the same drop; one for elsewhere is a drop more.
      expect(yield* withLineFor(north)).toEqual(one);
      const two = (yield* withLineFor(east))!;
      expect(two.totalKm).toBeGreaterThan(one.totalKm);
      expect(two.backAt > one.backAt).toBe(true);

      // A BOL to the first place takes over its lines' drop.
      const despatchNo = yield* shipPallets(north, date);
      const withBol = yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo }] });
      expect(withBol.estimate).toEqual(two);
      // The truck leaves without the lines that have not shipped.
      expect((yield* rpc.setTripStatus({ tripNo, status: "dispatched" })).estimate).toEqual(one);
    },
  );

  it.rolledBack("plans each load onto a truck that can carry it", function* () {
    yield* takeNumbers;
    const date = pastDate();
    yield* rpc.updateTransportSettings({ plantLocation: PLANT });
    const big = yield* newTruck({ floorSpots: 12, maxWeightLb: 20_000 });
    const small = yield* newTruck({ floorSpots: 6, maxWeightLb: 8000 });
    const far = yield* customerAt({ lat: 49.2, lng: -122.8 });
    const near = yield* customerAt(EAST);
    const large = yield* shipPallets(far, date, { pallets: 10, grossWeight: 9000 });
    // The morning stop goes out first, and not on the truck the big load needs.
    const am = { grossWeight: 2000, deliveryWindow: "am" };
    const morning = yield* shipPallets(near, date, { pallets: 5, ...am });

    yield* rpc.planTrips({ date, truckCodes: [big.code, small.code], apply: true });
    const board = yield* rpc.getTripBoard({ date });
    const loads = board.trips.map((t) => [t.truckCode, t.stops.map((s) => s.despatchNo)]);
    expect(Object.fromEntries(loads)).toEqual({ [big.code]: [large], [small.code]: [morning] });
  });

  it("shows a driver their own trips and records deliveries into the proof", function* () {
    const date = pastDate();
    const { code, driver, lorry } = yield* driverWithTruck;
    const someoneElse = yield* newTruck();
    const c = yield* customerAt(HERE, { phone: "604-555-0101" });
    const first = yield* shipPallets(c, date);
    // The second goes to a site with its own contact and no phone of its own.
    const contact = { contactName: "Zed Dock", contactEmail: "dock@zz.example" };
    const site = yield* deliveryAddress(c.customerCode, 1, { name: "ZZ Dock", ...contact });
    const second = yield* shipPallets(c, date, { deliveryAddressId: site });
    const other = yield* shipPallets(c, date);
    const { tripNo } = yield* newTrip(date, lorry, [first, second]);
    const notMine = yield* newTrip(date, someoneElse, [other]);

    const mine = yield* rpc.getDriverDay({ date }).pipe(driver);
    expect(mine).toMatchObject({ driver: { code }, trips: [{ tripNo }] });
    // A driver sees where to go and who to ring, but no prices come with a trip.
    const [toAccount, toSite] = mine.trips[0]!.stops.map((s) => s.deliverTo);
    expect(toAccount).toMatchObject({ lines: ["1 ZZ Road"], phone: "604-555-0101" });
    expect(toAccount!.contactName).toBeUndefined();
    // With no phone of its own, a site still rings the account's.
    expect(toSite).toMatchObject({
      name: "ZZ Dock",
      phone: "604-555-0101",
      contactName: "Zed Dock",
    });
    expect(JSON.stringify(mine)).not.toContain("dock@zz.example");
    const onFloor = rpc.getTrip({ tripNo }).pipe(asRoles(["shopfloor"]));
    const floorSite = (yield* onFloor).stops[1]!.deliverTo;
    expect(floorSite).toMatchObject({ name: "ZZ Dock", phone: "" });
    expect(floorSite.contactName).toBeUndefined();
    // Not another driver's day, nor their trip.
    const theirDay = rpc.getDriverDay({ date, driverCode: someoneElse.usualDriverCode! });
    yield* theirDay.pipe(driver, refusedAs("Forbidden"));
    // Despatch staff can open any driver's day, to cover.
    expect((yield* theirDay).trips.map((t) => t.tripNo)).toEqual([notMine.tripNo]);
    // Someone with no driver record and no despatch rights gets nothing.
    yield* rpc.getDriverDay({ date }).pipe(asRoles(["sales"]), refusedAs("Forbidden"));

    const called = yield* rpc
      .markStopCalled({ tripNo, despatchNo: first, called: true })
      .pipe(driver);
    expect(called.stops[0]!.calledAt).not.toBeNull();

    const capturedAt = new Date("2040-01-01T17:00:00Z");
    const delivery = signedFor(
      { tripNo, despatchNo: first },
      { receiverName: " ZZ Receiver ", location: HERE, capturedAt },
    );
    const refused = (change: Partial<typeof delivery>) =>
      rpc.recordDelivery({ ...delivery, ...change }).pipe(driver);
    yield* refused({ outcome: "short" }).pipe(refusedAs("ValidationFailed"));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    yield* refused({ receipt: png }).pipe(refusedAs("ValidationFailed"));
    yield* refused({ tripNo: notMine.tripNo, despatchNo: other }).pipe(refusedAs("Forbidden"));

    const out = yield* rpc.recordDelivery(delivery).pipe(driver);
    // The first delivery puts the trip on the road.
    expect(out.status).toBe("dispatched");
    expect(out.stops[0]!.delivery).toMatchObject({
      outcome: "delivered",
      receiverName: "ZZ Receiver",
      location: HERE,
      recordedBy: testUser.name,
    });
    // Sent again from the phone's queue: recorded once.
    expect((yield* rpc.recordDelivery(delivery).pipe(driver)).status).toBe("dispatched");

    // It is the despatch's proof of delivery.
    const bol = rpc.getDespatch({ despatchNo: first });
    expect(yield* bol).toMatchObject({
      proofOfDelivery: {
        fileName: `delivery-${first}.jpg`,
        contentType: "image/jpeg",
        sizeBytes: RECEIPT.length,
      },
      delivery: { receiverName: "ZZ Receiver" },
    });
    // Who signed is a contact: the shop floor sees that it was delivered.
    const hidden = { delivery: { outcome: "delivered", receiverName: "" } };
    expect(yield* bol.pipe(asRoles(["shopfloor"]))).toMatchObject(hidden);
    expect((yield* onFloor).stops.find((s) => s.despatchNo === first)).toMatchObject(hidden);
    expect([...(yield* rpc.getProofOfDelivery({ despatchNo: first })).data]).toEqual([...RECEIPT]);

    // A trip with deliveries on it can't go back to planned.
    yield* rpc.setTripStatus({ tripNo, status: "planned" }).pipe(refusedAs("InvalidState"));

    // A scan uploaded by hand is kept over the phone's receipt.
    yield* rpc.uploadProofOfDelivery({
      despatchNo: second,
      fileName: "signed-bol.pdf",
      contentType: "application/pdf",
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
    });
    const note = "ZZ corner crushed on one pallet";
    const damaged = signedFor({ tripNo, despatchNo: second }, { outcome: "damaged", note });
    const last = yield* rpc.recordDelivery({ ...damaged, capturedAt }).pipe(driver);
    // The last delivery brings the trip home.
    expect(last.status).toBe("done");
    expect(last.stops[1]!.delivery).toMatchObject({ outcome: "damaged", location: null });
    expect((yield* rpc.getDespatch({ despatchNo: second })).proofOfDelivery?.fileName).toBe(
      "signed-bol.pdf",
    );
  });

  it("frees a load that came back for another trip, keeping what happened on the first", function* () {
    const date = cameBackDate();
    const later = addDays(date, 365);
    const lorry = yield* newTruck();
    const c = yield* customerAt(null);
    const back = yield* shipPallets(c, date);
    const good = yield* shipPallets(c, date);
    const { tripNo } = yield* newTrip(date, lorry, [back, good]);
    const capturedAt = new Date(`${date}T20:00:00Z`);
    const failure = notDelivered({ tripNo, despatchNo: back }, { capturedAt });
    yield* rpc.recordNotDelivered({ ...failure, reason: " " }).pipe(refusedAs("ValidationFailed"));
    const out = yield* rpc.recordNotDelivered(failure);
    expect(out.status).toBe("dispatched");
    expect(out.stops[0]!.delivery).toMatchObject({
      outcome: "not_delivered",
      note: "ZZ customer closed",
    });
    // Sent again by the phone, it is one attempt; recorded by someone else, it is refused.
    yield* rpc.recordNotDelivered(failure);
    yield* rpc
      .recordNotDelivered({ ...failure, idempotencyKey: zz("K") })
      .pipe(refusedAs("InvalidState"));
    // It is no proof of delivery, and it counts as done: the last delivery brings the trip home.
    const bol = rpc.getDespatch({ despatchNo: back });
    const waitingBol = yield* bol;
    expect(waitingBol).toMatchObject({ delivery: null, proofOfDelivery: null, tripNo: null });
    expect(waitingBol.pastDeliveries).toHaveLength(1);
    const sign = (stop: { tripNo: number; despatchNo: number }) =>
      rpc.recordDelivery(signedFor(stop, { capturedAt: new Date(`${date}T21:00:00Z`) }));
    expect((yield* sign({ tripNo, despatchNo: good })).status).toBe("done");

    // It waits on any later day, and on the delivery board, until it is planned again.
    const waiting = yield* waitingOn(later);
    expect(waiting.find((s) => s.despatchNo === back)?.cameBack).toMatchObject({
      tripNo,
      note: "ZZ customer closed",
    });
    const cameBack = Effect.map(rpc.deliveryBoard({ weekOf: date }), (b) =>
      b.cameBack.map((x) => x.despatchNo),
    );
    expect(yield* cameBack).toContain(back);
    const second = yield* newTrip(later, lorry, [back]);
    expect(second.stops[0]).toMatchObject({ delivery: null, cameBack: { tripNo } });
    expect(yield* cameBack).not.toContain(back);
    expect((yield* bol).tripNo).toBe(second.tripNo);
    // The first trip says where it is now, and can't sign for it: the new trip still has it to do.
    const wentAgain = Effect.map(
      rpc.getTrip({ tripNo }),
      (trip) => trip.stops.find((s) => s.despatchNo === back)?.wentAgain,
    );
    expect(yield* wentAgain).toEqual({ tripNo: second.tripNo, delivered: false, outcome: null });
    yield* sign({ tripNo, despatchNo: back }).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getTrip({ tripNo: second.tripNo })).stops[0]!.delivery).toBeNull();
    // On its way again, it can't be said to have arrived the first time.
    const arrived = { outcome: "delivered", receiverName: "ZZ Receiver", note: "" } as const;
    yield* rpc.changeDelivery({ despatchNo: back, ...arrived }).pipe(refusedAs("InvalidState"));

    expect((yield* sign({ tripNo: second.tripNo, despatchNo: back })).status).toBe("done");
    expect(yield* wentAgain).toEqual({
      tripNo: second.tripNo,
      delivered: true,
      outcome: "delivered",
    });
    const firstAgain = yield* rpc.getTrip({ tripNo });
    expect(firstAgain.stops.map((s) => s.delivery?.outcome)).toEqual([
      "not_delivered",
      "delivered",
    ]);
    expect(yield* bol).toMatchObject({
      delivery: { tripNo: second.tripNo, outcome: "delivered" },
      pastDeliveries: [{ outcome: "not_delivered", replacedAt: null }],
    });
  });

  it("says when a load that came back was cancelled, so nobody counts its BOL to print", function* () {
    const date = cameBackDate();
    const c = yield* customerAt(null);
    const back = yield* shipPallets(c, date);
    const good = yield* shipPallets(c, date);
    const { tripNo } = yield* newTrip(date, yield* newTruck(), [back, good]);
    const capturedAt = new Date(`${date}T20:00:00Z`);
    yield* rpc.recordNotDelivered(notDelivered({ tripNo, despatchNo: back }, { capturedAt }));
    yield* rpc.cancelDespatch({ despatchNo: back, reason: "ZZ test" });
    const { stops } = yield* rpc.getTrip({ tripNo });
    expect(stops.map((s) => [s.despatchNo, s.cancelled])).toEqual([
      [back, true],
      [good, false],
    ]);
  });

  it("changes a delivery, keeping the record as it was", function* () {
    const date = cameBackDate();
    const { driver, lorry } = yield* driverWithTruck;
    const despatchNo = yield* shipPallets(yield* customerAt(null), date);
    const { tripNo } = yield* newTrip(date, lorry, [despatchNo]);
    const receipt = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 8, 9]);
    const change = { despatchNo, receiverName: "ZZ Receiver", note: "" };
    const arrived = rpc.changeDelivery({ ...change, outcome: "delivered" });
    yield* arrived.pipe(refusedAs("InvalidState"));
    const capturedAt = new Date(`${date}T20:00:00Z`);
    const delivery = signedFor({ tripNo, despatchNo }, { capturedAt, receipt });
    yield* rpc.recordDelivery(delivery).pipe(driver);

    // The driver may correct their own, for a while; then only the office.
    yield* rpc
      .changeDelivery({ ...change, outcome: "short", note: "ZZ one pallet short" })
      .pipe(driver);
    yield* sql`
      UPDATE stop_deliveries SET recorded_at = now() - interval '31 minutes'
      WHERE despatch_no = ${despatchNo}
    `;
    yield* sql`
      UPDATE delivery_history SET recorded_at = now() - interval '32 minutes'
      WHERE despatch_no = ${despatchNo}
    `;
    yield* arrived.pipe(driver, refusedAs("InvalidState"));
    yield* arrived.pipe(asRoles(["sales"]), refusedAs("Forbidden"));
    // The capture sent again by the phone does not undo the change.
    yield* rpc.recordDelivery(delivery).pipe(driver);
    const bol = rpc.getDespatch({ despatchNo });
    const short = yield* bol;
    expect(short).toMatchObject({
      delivery: { outcome: "short", note: "ZZ one pallet short" },
      pastDeliveries: [{ outcome: "delivered", hasReceipt: false }],
    });
    expect(short.proofOfDelivery).not.toBeNull();

    // It never arrived: the signed receipt leaves the BOL but is kept with the record.
    const never = rpc.changeDelivery({
      ...change,
      outcome: "not_delivered",
      note: "ZZ wrong BOL signed",
      reason: "ZZ office",
    });
    yield* never;
    // Saved twice, it is changed once.
    yield* never;
    const came = yield* bol;
    expect(came).toMatchObject({
      delivery: null,
      proofOfDelivery: null,
      tripNo: null,
      pastDeliveries: [
        { outcome: "delivered" },
        {
          outcome: "short",
          hasReceipt: true,
          replacedReason: "ZZ office",
          replacedBy: testUser.name,
        },
        { outcome: "not_delivered" },
      ],
    });
    const pastDeliveryId = came.pastDeliveries[1]!.id;
    const kept = yield* rpc.getPastReceipt({ despatchNo, pastDeliveryId });
    expect([...kept.data]).toEqual([...receipt]);

    // It did arrive after all: the stop is delivered again, and nothing is lost.
    yield* arrived;
    const after = yield* bol;
    expect(after).toMatchObject({
      tripNo,
      delivery: { outcome: "delivered", receiverName: "ZZ Receiver" },
    });
    expect(after.pastDeliveries.every((p) => p.replacedAt !== null)).toBe(true);
  });
});
