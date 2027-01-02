import { expect } from "@effect/vitest";
import type { IsoDate, ScheduleRow } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { callOff, deliveryAddress, intoStock, newItem, salesOrder } from "./records.ts";
import {
  asRoles,
  type Columns,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";
import {
  newTrip,
  newTruck,
  palletsOfTen,
  shipPalletsOf,
  testWeekday,
} from "./transport-records.ts";

/** A customer with an item packed 10 to a pallet, and a dock to deliver to. */
const customer = (deliveryRestrictions: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const zoneCode = yield* fixtures.referenceCode("zone", zz("Z").slice(0, 8));
    const made = yield* newItem({
      version: { palletQty: 10, customerRef: "ZZ-REF-9" },
      customer: { zoneCode },
    });
    const dock = { name: "ZZ Dock", city: "Dockton", deliveryRestrictions };
    return { ...made, zoneCode, addressId: yield* deliveryAddress(made.customerCode, 1, dock) };
  });

/** An order line for so many of the customer's item, going to its dock, with any other columns. */
const orderLine = (
  c: Effect.Success<ReturnType<typeof customer>>,
  dueOn: string,
  quantity: number,
  line: Columns & { readonly job?: ReadonlyArray<string> } = {},
) =>
  salesOrder(c.customerCode, [{ partId: c.partId, dueOn, quantity, ...line }], {
    customerPo: "PO-ZZ9",
    deliveryAddressId: c.addressId,
  });

const truck = (floorSpots: number, vehicle: Parameters<typeof newTruck>[0] = {}) =>
  newTruck({ floorSpots, maxWeightLb: 10_000, ...vehicle });

suite("transport planning RPCs", (it) => {
  it.rolledBack("keeps a vehicle's details and counts its stacked pallets", function* () {
    const details = {
      vehicleType: "Box truck",
      heightFt: 12.5,
      grossWeightLb: 26_000,
      tailLift: true,
      rearLoading: true,
      palletLengthIn: 48,
      palletWidthIn: 40,
      palletHeightIn: 60,
      stackHigh: 2,
    };
    const plain = { code: zz("T"), name: "ZZ Box truck", floorSpots: 10, maxWeightLb: 12_000 };
    const saved = yield* rpc.saveTruck({ ...plain, registration: " zz 123 ", ...details });
    expect(saved).toMatchObject({ registration: "ZZ 123", shortVehicle: false, ...details });
    // Saving without the vehicle's details leaves them as they are.
    const renamed = { ...plain, name: "ZZ Renamed" };
    expect(yield* rpc.saveTruck(renamed)).toMatchObject({
      name: "ZZ Renamed",
      registration: "ZZ 123",
      stackHigh: 2,
    });
    const cleared = yield* rpc.saveTruck({ ...renamed, heightFt: null, tailLift: false });
    expect(cleared).toMatchObject({ heightFt: null, tailLift: false, rearLoading: true });
  });

  it.rolledBack(
    "plans order lines onto a trip, checks the site's restrictions and releases them",
    function* () {
      const date = testWeekday(3);
      // Two floor spots, two high: four pallets.
      const lorry = yield* truck(2, { stackHigh: 2 });
      const c = yield* customer(["tail_lift", "booking_24h"]);
      const big = yield* orderLine(c, date, 30);
      const small = yield* orderLine(c, date, 10);

      const { tripNo, stackHigh } = yield* newTrip(date, lorry);
      expect(stackHigh).toBe(2);
      yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [big.lineId, small.lineId] });
      const planned = yield* rpc.getTrip({ tripNo });
      expect(planned.lines.map((l) => [l.salesOrderLineId, l.quantity, l.pallets])).toEqual([
        [big.lineId, 30, 3],
        [small.lineId, 10, 1],
      ]);
      expect(planned.lines[0]).toMatchObject({
        customerPo: "PO-ZZ9",
        dueOn: date,
        restrictions: ["tail_lift", "booking_24h"],
        deliverTo: { name: "ZZ Dock", city: "Dockton" },
      });
      // 4 pallets on a truck taking 2 x 2.
      expect(planned.spotsUsed).toBe(4);
      // The site needs a tail lift and the truck has none; the 24-hour booking isn't checked.
      expect(planned.restrictionProblems).toEqual(
        [big, small].map(({ lineId }) => ({
          despatchNo: null,
          salesOrderLineId: lineId,
          customerName: expect.any(String),
          restriction: "tail_lift",
        })),
      );
      // A truck with a tail lift meets it.
      const lifter = yield* truck(4, { tailLift: true });
      const lifted = yield* rpc.updateTrip({ tripNo, truckCode: lifter.code });
      expect(lifted.restrictionProblems).toEqual([]);

      // The staff without contacts see the ship-to by name.
      const floor = yield* rpc.getTrip({ tripNo }).pipe(asRoles(["shopfloor"]));
      expect(floor.lines[0]!.deliverTo).toMatchObject({ name: "ZZ Dock", city: "", lines: [] });

      // A line moves from one planned trip to another, and comes off with null.
      const other = yield* newTrip(date, lorry);
      const planSmall = (on: number | null) =>
        rpc.planOrderLines({ tripNo: on, salesOrderLineIds: [small.lineId] });
      const linesOn = (no: number) => Effect.map(rpc.getTrip({ tripNo: no }), (t) => t.lines);
      yield* planSmall(other.tripNo);
      expect(yield* linesOn(tripNo)).toHaveLength(1);
      expect(yield* linesOn(other.tripNo)).toHaveLength(1);
      yield* planSmall(null);
      expect(yield* linesOn(other.tripNo)).toEqual([]);

      // A line on a trip that has left stays there; a trip that has left takes no lines.
      yield* rpc.setTripStops({ tripNo, stops: [] });
      const despatchNo = yield* shipPalletsOf(c, big.lineId, date, 3);
      yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo }] });
      // Despatched in full, the line drops off the trip; the BOL is the stop.
      const loaded = yield* rpc.getTrip({ tripNo });
      expect(loaded.lines).toEqual([]);
      expect(loaded.stops[0]!.restrictions).toEqual(["tail_lift", "booking_24h"]);
      yield* planSmall(tripNo);
      yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
      yield* planSmall(other.tripNo).pipe(refusedAs("InvalidState"));
      yield* rpc
        .planOrderLines({ tripNo, salesOrderLineIds: [big.lineId] })
        .pipe(refusedAs("InvalidState"));

      // The pick list's goods: the BOL's pallets, then the planned line's.
      yield* palletsOfTen(c.partId, 2);
      const { items } = yield* rpc.getTripSheet({ tripNo });
      expect(items.map((i) => [i.despatchNo, i.salesOrderLineId, i.quantity])).toEqual([
        [despatchNo, big.lineId, 30],
        [null, small.lineId, 10],
      ]);
      expect(items[0]!.pallets.reduce((n, p) => n + p.quantity, 0)).toBe(30);
      // One free pallet of 10 covers the planned line.
      expect(items[1]!.pallets).toEqual([
        { palletId: expect.any(Number), locationCode: "WHSE", quantity: 10 },
      ]);

      // Done: the planned line that didn't ship goes back to unplanned.
      yield* rpc.setTripStatus({ tripNo, status: "done" });
      expect(yield* linesOn(tripNo)).toEqual([]);
      yield* planSmall(other.tripNo);

      // Trips across days, by status, truck and driver.
      const range = { from: date, to: addDays(date, 7) };
      const later = yield* newTrip(range.to, lifter);
      // Other test files commit trips, and one may fall in these days: only this test's count.
      const ours = [tripNo, other.tripNo, later.tripNo].sort();
      const listed = (by: Partial<Parameters<typeof rpc.listTrips>[0]> = {}) =>
        Effect.map(rpc.listTrips({ ...range, ...by }), (trips) =>
          trips
            .map((t) => t.tripNo)
            .filter((no) => ours.includes(no))
            .sort(),
        );
      expect(yield* listed()).toEqual(ours);
      expect(yield* listed({ status: "outstanding" })).toEqual([other.tripNo, later.tripNo].sort());
      expect(yield* listed({ status: "done" })).toEqual([tripNo]);
      expect(yield* listed({ truckCode: lifter.code })).toEqual([tripNo, later.tripNo].sort());
      // The first trip kept its driver when it changed truck.
      const driverCode = lorry.usualDriverCode!;
      expect(yield* listed({ driverCode })).toEqual([tripNo, other.tripNo].sort());
    },
  );

  it.rolledBack(
    "estimates what planned lines and unweighed BOLs weigh from their board",
    function* () {
      const date = testWeekday(3);
      const c = yield* customer();
      const unknown = yield* customer();
      // Boxes of 293 x 736 sixteenths (5.8498 ft2) on board of 200 lb per 1,000 ft2, 10 to a
      // pallet of 20 kg (44.09 lb).
      const sheet = yield* fixtures.boardPart();
      yield* update("materials", { id: sheet.materialId }, { lbsPerMsf: 200 });
      const palletTypeCode = yield* fixtures.referenceCode("pallet_type", zz("P"), {
        weightKg: 20,
      });
      yield* update(
        "spec_versions",
        { id: c.specVersionId },
        { stockBoardPartId: sheet.partId, palletTypeCode },
      );
      const planned = yield* orderLine(c, date, 100);
      const weightless = yield* orderLine(unknown, date, 10);
      const shipped = yield* orderLine(c, date, 30);

      const [ready] = yield* rpc.listDespatchableLines({
        orderNo: planned.orderNo,
        includeWithoutStock: true,
      });
      expect(ready).toMatchObject({ unitWeightLb: expect.closeTo(1.17, 3), piecesPerPallet: 10 });

      const { tripNo } = yield* newTrip(date, yield* truck(10));
      const salesOrderLineIds = [planned.lineId, weightless.lineId];
      yield* rpc.planOrderLines({ tripNo, salesOrderLineIds });
      // 100 boxes (117 lb) on 10 pallets (440.9 lb).
      const loaded = yield* rpc.getTrip({ tripNo });
      expect(loaded.lines.map((l) => l.weightLb)).toEqual([558, null]);
      expect(loaded).toMatchObject({
        weightLb: 558,
        weightEstimated: true,
        linesWithoutWeight: 1,
        stopsWithoutWeight: 0,
      });

      // A BOL with no gross weight is weighed from its lines; one with a weight keeps it.
      const despatchNo = yield* shipPalletsOf(c, shipped.lineId, date, 3);
      yield* update("despatch_notes", { despatchNo }, { grossWeight: null });
      // 30 boxes (35.1 lb) on the 3 pallets they were taken from (132.3 lb).
      expect(yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo }] })).toMatchObject({
        stops: [{ weightLb: 167, weightEstimated: true }],
        weightLb: 725,
      });
      yield* update("despatch_notes", { despatchNo }, { grossWeight: 150 });
      const weighed = yield* rpc.getTrip({ tripNo });
      expect(weighed.stops[0]).toMatchObject({ weightLb: 150, weightEstimated: false });
    },
  );

  it.rolledBack("lists each pallet of the goods once on the pick list, and no board", function* () {
    const date = testWeekday(3);
    const c = yield* customer();
    const lines = [yield* orderLine(c, date, 15), yield* orderLine(c, date, 10)];
    const [older, newer] = (yield* palletsOfTen(c.partId, 2)).map((p) => p.palletId);
    // A job's board is held for it as its boxes are.
    const jobLine = yield* orderLine(c, date, 10, { job: [] });
    const held = { worksOrderNo: jobLine.woNo };
    yield* intoStock((yield* fixtures.boardPart()).partId, 10, held);
    const boxes = yield* intoStock(c.partId, 10, held);

    const { tripNo } = yield* newTrip(date, yield* truck(10));
    const salesOrderLineIds = [...lines, jobLine].map((l) => l.lineId);
    yield* rpc.planOrderLines({ tripNo, salesOrderLineIds });
    const sheet = yield* rpc.getTripSheet({ tripNo });
    expect(sheet.items.map((i) => i.pallets.map((p) => [p.palletId, p.quantity]))).toEqual([
      [
        [older, 10],
        [newer, 10],
      ],
      // What the first line leaves on its second pallet: there is no more.
      [[newer, 5]],
      [[boxes, 10]],
    ]);
  });

  it.rolledBack(
    "counts a stop's pallets from the BOL's recorded count, else its stock pallets",
    function* () {
      const date = testWeekday(3);
      const c = yield* customer();
      const counted = yield* orderLine(c, date, 30);
      const uncounted = yield* orderLine(c, date, 20);
      // Taken from three stock pallets of 10, but loaded on five.
      const countedNo = yield* shipPalletsOf(c, counted.lineId, date, 3, { palletCount: 5 });
      // Taken from two stock pallets, no count recorded.
      const uncountedNo = yield* shipPalletsOf(c, uncounted.lineId, date, 2);
      const { tripNo } = yield* newTrip(date, yield* truck(10));
      const stops = [{ despatchNo: countedNo }, { despatchNo: uncountedNo }];
      const loaded = yield* rpc.setTripStops({ tripNo, stops });
      expect(loaded.stops.map((s) => [s.despatchNo, s.pallets, s.spots])).toEqual([
        [countedNo, 5, 5],
        [uncountedNo, 2, 2],
      ]);
      expect(loaded.spotsUsed).toBe(7);
    },
  );

  it.rolledBack(
    "lists the lines due with their stock, job, zone and trip, and by working day",
    function* () {
      const date = testWeekday(3);
      const thursday = addDays(date, 1);
      const friday = addDays(date, 2);
      const saturday = addDays(date, 3);
      const c = yield* customer();
      const covered = yield* orderLine(c, date, 20);
      const short = yield* orderLine(c, thursday, 500, { job: [] });
      // Short of stock with no job to make it: not late until its day has passed.
      const noJob = yield* orderLine(c, friday, 1000);
      // Due on Saturday: by day it shows on Friday.
      const last = yield* orderLine(c, saturday, 10);
      yield* palletsOfTen(c.partId, 2);
      // The short line's job is at a machine, its last step planned after it is due.
      const { woNo } = short;
      const step = { woNo, machineCode: yield* fixtures.machine() };
      yield* insert("job_operations", { ...step, seq: 10, bookedQty: 300, plannedOn: date });
      yield* insert("job_operations", { ...step, seq: 20, plannedOn: addDays(date, 5) });
      const { tripNo } = yield* newTrip(date, yield* truck(10));
      yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [covered.lineId] });

      const mine = <R extends { customerCode: string }>(rows: ReadonlyArray<R>) =>
        rows.filter((r) => r.customerCode === c.customerCode);
      const ids = (rows: ReadonlyArray<ScheduleRow>) => mine(rows).map((r) => r.salesOrderLineId);
      const range = { from: date, to: saturday };
      const rows = mine(yield* rpc.deliverySchedule(range));
      expect(ids(rows)).toEqual([covered.lineId, short.lineId, noJob.lineId, last.lineId]);
      expect(rows[2]).toMatchObject({ covered: false, late: false, worksOrderNo: null });
      expect(rows[0]).toMatchObject({
        dueOn: date,
        deliverToName: "ZZ Dock",
        city: "Dockton",
        zoneCode: c.zoneCode,
        customerPo: "PO-ZZ9",
        customerRef: "ZZ-REF-9",
        quantity: 20,
        pallets: 2,
        freeStock: 20,
        covered: true,
        late: false,
        tripNo,
        tripStatus: "planned",
        deliveryMethod: "own_truck",
      });
      expect(rows[1]).toMatchObject({
        covered: false,
        pallets: 50,
        worksOrderNo: woNo,
        lastMachine: step.machineCode,
        late: true,
        tripNo: null,
      });

      const planned = yield* rpc.deliverySchedule({ ...range, planned: "planned" });
      expect(ids(planned)).toEqual([covered.lineId]);
      const shortOfStock = { planned: "unplanned", stock: "insufficient" } as const;
      // Saturday's 10 would fit in the 20 free, but the lines due before it need them.
      expect(ids(yield* rpc.deliverySchedule({ ...range, ...shortOfStock }))).toEqual([
        short.lineId,
        noJob.lineId,
        last.lineId,
      ]);
      const byTrip = yield* rpc.deliverySchedule({ ...range, sortBy: "trip" });
      expect(ids(byTrip)[0]).toBe(covered.lineId);

      yield* rpc
        .deliverySchedule({ from: range.to, to: range.from })
        .pipe(refusedAs("ValidationFailed"));

      // Ten working days from Wednesday: weekends skipped, Saturday's line on Friday.
      const days = yield* rpc.deliveryScheduleByDay({ from: date });
      expect(days).toHaveLength(10);
      expect(days.map((d) => d.date).slice(0, 3)).toEqual([date, thursday, friday]);
      expect(ids(days[2]!.rows)).toEqual([noJob.lineId, last.lineId]);
      expect(days.some((d) => d.date === saturday)).toBe(false);
    },
  );

  it.rolledBack("leaves off what nobody has called off yet", function* () {
    const date = testWeekday(3);
    const c = yield* customer();
    const { lineId } = yield* orderLine(c, date, 500);
    const mine = (rows: ReadonlyArray<ScheduleRow>) =>
      rows.filter((r) => r.customerCode === c.customerCode).map((r) => r.quantity);
    const range = { from: date, to: addDays(date, 3) };
    expect(mine(yield* rpc.deliverySchedule(range))).toEqual([500]);
    // 100 of it called off: that is what is to deliver, and the other 400 have no day.
    yield* callOff(lineId, 1, addDays(date, 1), 100);
    expect(mine(yield* rpc.deliverySchedule(range))).toEqual([100]);
    const days = yield* rpc.deliveryScheduleByDay({ from: date });
    expect(mine(days.flatMap((d) => d.rows))).toEqual([100]);
  });

  it.rolledBack(
    "gives free stock to the orders due first, and never the same stock twice",
    function* () {
      const date = testWeekday(3);
      const friday = addDays(date, 2);
      const c = yield* customer();
      const later = yield* orderLine(c, friday, 85);
      const first = yield* orderLine(c, date, 85);
      // Its own job made 60 of its 70, so it takes only 10 of the free stock.
      const withJob = yield* orderLine(c, addDays(date, 1), 70, { job: [] });
      const made = { partId: c.partId, quantity: 60, unitCost: 0.4 };
      yield* insert("pallets", { ...made, worksOrderNo: withJob.woNo });
      yield* palletsOfTen(c.partId, 17);
      const mine = (rows: ReadonlyArray<ScheduleRow>) =>
        rows.filter((r) => r.customerCode === c.customerCode);
      const read = (from: IsoDate) =>
        Effect.map(rpc.deliverySchedule({ from, to: friday }), (rows) =>
          mine(rows).map((r) => [r.salesOrderLineId, r.allocatedStock, r.freeStock, r.covered]),
        );
      const last = [later.lineId, 0, 75, false];
      expect(yield* read(date)).toEqual([
        [first.lineId, 0, 170, true],
        [withJob.lineId, 60, 85, true],
        last,
      ]);
      // What is still owed from before comes first when asked for, and once.
      yield* sql`UPDATE sales_order_lines SET due_on = current_date - 3 WHERE id = ${later.lineId}`;
      const range = { from: date, to: friday };
      const ids = (rows: ReadonlyArray<ScheduleRow>) => mine(rows).map((r) => r.salesOrderLineId);
      expect(ids(yield* rpc.deliverySchedule(range))).toEqual([first.lineId, withJob.lineId]);
      expect(ids(yield* rpc.deliverySchedule({ ...range, overdue: true }))).toEqual([
        later.lineId,
        first.lineId,
        withJob.lineId,
      ]);
      const days = yield* rpc.deliveryScheduleByDay({ from: date, overdue: true });
      expect(days).toHaveLength(11);
      expect([days[0]!.overdue, ids(days[0]!.rows)]).toEqual([true, [later.lineId]]);
      expect([days[1]!.date, ids(days[1]!.rows)]).toEqual([date, [first.lineId]]);
      yield* update("sales_order_lines", { id: later.lineId }, { dueOn: friday });
      // Asking for later days only doesn't hand it stock an earlier order needs.
      expect(yield* read(friday)).toEqual([last]);
    },
  );
});
