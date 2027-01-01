import { expect, layer } from "@effect/vitest";
import {
  DeliveryScheduleRpcs,
  DespatchRpcs,
  type IsoDate,
  type ScheduleRow,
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
import { ScheduleHandlers } from "../src/transport/scheduleHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A day far from any real one, a Wednesday so the plant works it, and the day after. */
const testWednesday = (): IsoDate => {
  const base = Date.UTC(2040 + Math.floor(Math.random() * 50), 0, 1);
  const day = new Date(base + Math.floor(Math.random() * 300) * 86_400_000);
  // Move to the next Wednesday (getUTCDay 3).
  day.setUTCDate(day.getUTCDate() + ((3 - day.getUTCDay() + 7) % 7));
  return day.toISOString().slice(0, 10) as IsoDate;
};
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** A customer with a finished part packed 10 to a pallet, and a delivery address. */
const customer = (restrictions: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const zone = yield* fixtures.referenceCode("zone", zz("Z").slice(0, 8));
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    yield* sql`
      UPDATE customers SET city = 'Testville', postcode = 'V0V 0V0', zone_code = ${zone},
                           address_lines = ${["1 ZZ Road"]}
      WHERE code = ${customerCode}
    `;
    const [address] = yield* sql`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city,
                                      delivery_restrictions)
      VALUES (${customerCode}, 1, 'ZZ Dock', ${["2 ZZ Lane"]}, 'Dockton', ${restrictions})
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const { specVersionId } = yield* fixtures.spec(customerCode);
    yield* sql`
      UPDATE spec_versions SET pallet_qty = 10, customer_ref = 'ZZ-REF-9' WHERE id = ${specVersionId}
    `;
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return { customerCode, partId, zone, addressId: address!.id };
  }).pipe(Effect.orDie);

/** An order line for `quantity` due on `dueOn`, delivering to the customer's address. */
const orderLine = (
  c: { customerCode: string; partId: number; addressId: number },
  dueOn: string,
  quantity: number,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id)
      VALUES (${orderNo}, ${c.customerCode}, 'PO-ZZ9', ${c.addressId})
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${c.partId}, 'sales_and_works', ${quantity}, 1, 'EAC', 0.5,
              ${dueOn}::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return { orderNo, lineId: line!.id };
  }).pipe(Effect.orDie);

/** Free stock of the part: `pallets` pallets of 10 in location WHSE. */
const stock = (partId: number, pallets: number) =>
  Effect.gen(function* () {
    const ids: Array<number> = [];
    for (let i = 0; i < pallets; i++) {
      ids.push(
        yield* (yield* StockLedger).receive({
          type: "production_receipt",
          partId,
          quantity: 10,
          unitCost: 0.4,
          reference: "test stock",
          worksOrderNo: null,
        }),
      );
    }
    return ids;
  }).pipe(Effect.orDie);

const truck = (
  floorSpots: number,
  vehicle: { tailLift?: boolean; shortVehicle?: boolean; stackHigh?: number } = {},
) =>
  Effect.gen(function* () {
    const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
    const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    return yield* setup.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots,
      maxWeightLb: 10_000,
      usualDriverCode: driver.code,
      ...vehicle,
    });
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(TripHandlers, TransportSetupHandlers, DespatchHandlers, ScheduleHandlers),
  ),
)("transport planning RPCs", (it) => {
  it.effect("keeps a vehicle's details and counts its stacked pallets", () =>
    rolledBack(
      Effect.gen(function* () {
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        const saved = yield* setup.saveTruck({
          code: zz("T"),
          name: "ZZ Box truck",
          floorSpots: 10,
          maxWeightLb: 12_000,
          registration: " zz 123 ",
          vehicleType: "Box truck",
          heightFt: 12.5,
          grossWeightLb: 26_000,
          tailLift: true,
          rearLoading: true,
          palletLengthIn: 48,
          palletWidthIn: 40,
          palletHeightIn: 60,
          stackHigh: 2,
        });
        expect(saved).toMatchObject({
          registration: "ZZ 123",
          vehicleType: "Box truck",
          heightFt: 12.5,
          grossWeightLb: 26_000,
          tailLift: true,
          rearLoading: true,
          shortVehicle: false,
          palletLengthIn: 48,
          palletWidthIn: 40,
          palletHeightIn: 60,
          stackHigh: 2,
        });
        // Saving without the vehicle's details leaves them as they are.
        const renamed = yield* setup.saveTruck({
          code: saved.code,
          name: "ZZ Renamed",
          floorSpots: 10,
          maxWeightLb: 12_000,
        });
        expect(renamed).toMatchObject({ name: "ZZ Renamed", registration: "ZZ 123", stackHigh: 2 });
        const cleared = yield* setup.saveTruck({
          code: saved.code,
          name: "ZZ Renamed",
          floorSpots: 10,
          maxWeightLb: 12_000,
          heightFt: null,
          tailLift: false,
        });
        expect(cleared).toMatchObject({ heightFt: null, tailLift: false, rearLoading: true });
      }),
    ),
  );

  it.effect("plans order lines onto a trip, checks the site's restrictions and releases them", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const date = testWednesday();
        // Two floor spots, two high: four pallets.
        const lorry = yield* truck(2, { stackHigh: 2 });
        const c = yield* customer(["tail_lift", "booking_24h"]);
        const big = yield* orderLine(c, date, 30);
        const small = yield* orderLine(c, date, 10);

        const trip = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        expect(trip.stackHigh).toBe(2);
        yield* rpc.planOrderLines({
          tripNo: trip.tripNo,
          salesOrderLineIds: [big.lineId, small.lineId],
        });
        const planned = yield* rpc.getTrip({ tripNo: trip.tripNo });
        expect(planned.lines.map((l) => [l.salesOrderLineId, l.quantity, l.pallets])).toEqual([
          [big.lineId, 30, 3],
          [small.lineId, 10, 1],
        ]);
        expect(planned.lines[0]).toMatchObject({
          customerPo: "PO-ZZ9",
          dueOn: date,
          restrictions: ["tail_lift", "booking_24h"],
        });
        expect(planned.lines[0]!.deliverTo).toMatchObject({ name: "ZZ Dock", city: "Dockton" });
        // 4 pallets on a truck taking 2 x 2.
        expect(planned.spotsUsed).toBe(4);
        // The site needs a tail lift and the truck has none; the 24-hour booking isn't checked.
        expect(planned.restrictionProblems).toEqual([
          {
            despatchNo: null,
            salesOrderLineId: big.lineId,
            customerName: expect.any(String),
            restriction: "tail_lift",
          },
          {
            despatchNo: null,
            salesOrderLineId: small.lineId,
            customerName: expect.any(String),
            restriction: "tail_lift",
          },
        ]);
        // A truck with a tail lift meets it.
        const lifter = yield* truck(4, { tailLift: true });
        const lifted = yield* rpc.updateTrip({ tripNo: trip.tripNo, truckCode: lifter.code });
        expect(lifted.restrictionProblems).toEqual([]);

        // The staff without contacts see the ship-to by name.
        const floor = yield* rpc.getTrip({ tripNo: trip.tripNo }).pipe(asRoles(["shopfloor"]));
        expect(floor.lines[0]!.deliverTo).toMatchObject({ name: "ZZ Dock", city: "", lines: [] });

        // A line moves from one planned trip to another, and comes off with null.
        const other = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        yield* rpc.planOrderLines({ tripNo: other.tripNo, salesOrderLineIds: [small.lineId] });
        expect((yield* rpc.getTrip({ tripNo: trip.tripNo })).lines).toHaveLength(1);
        expect((yield* rpc.getTrip({ tripNo: other.tripNo })).lines).toHaveLength(1);
        yield* rpc.planOrderLines({ tripNo: null, salesOrderLineIds: [small.lineId] });
        expect((yield* rpc.getTrip({ tripNo: other.tripNo })).lines).toEqual([]);

        // A line on a trip that has left stays there; a trip that has left takes no lines.
        yield* rpc.setTripStops({ tripNo: trip.tripNo, stops: [] });
        const despatchNo = yield* shipLine(c, big.lineId, date, 30);
        yield* rpc.setTripStops({ tripNo: trip.tripNo, stops: [{ despatchNo }] });
        // Despatched in full, the line drops off the trip; the BOL is the stop.
        const loaded = yield* rpc.getTrip({ tripNo: trip.tripNo });
        expect(loaded.lines).toEqual([]);
        expect(loaded.stops[0]!.restrictions).toEqual(["tail_lift", "booking_24h"]);
        yield* rpc.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [small.lineId] });
        yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
        const stuck = yield* rpc
          .planOrderLines({ tripNo: other.tripNo, salesOrderLineIds: [small.lineId] })
          .pipe(Effect.flip);
        expect(stuck._tag).toBe("InvalidState");
        const closed = yield* rpc
          .planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [big.lineId] })
          .pipe(Effect.flip);
        expect(closed._tag).toBe("InvalidState");

        // The pick list's goods: the BOL's pallets, then the planned line's.
        yield* stock(c.partId, 2);
        const sheet = yield* rpc.getTripSheet({ tripNo: trip.tripNo });
        expect(sheet.items.map((i) => [i.despatchNo, i.salesOrderLineId, i.quantity])).toEqual([
          [despatchNo, big.lineId, 30],
          [null, small.lineId, 10],
        ]);
        expect(sheet.items[0]!.pallets.reduce((n, p) => n + p.quantity, 0)).toBe(30);
        // One free pallet of 10 covers the planned line.
        expect(sheet.items[1]!.pallets).toEqual([
          { palletId: expect.any(Number), locationCode: "WHSE", quantity: 10 },
        ]);

        // Done: the planned line that didn't ship goes back to unplanned.
        yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "done" });
        expect((yield* rpc.getTrip({ tripNo: trip.tripNo })).lines).toEqual([]);
        yield* rpc.planOrderLines({ tripNo: other.tripNo, salesOrderLineIds: [small.lineId] });

        // Trips across days, by status, truck and driver.
        const later = yield* rpc.createTrip({
          tripDate: plusDays(date, 7) as IsoDate,
          truckCode: lifter.code,
        });
        const range = { from: date, to: plusDays(date, 7) as IsoDate };
        // Other test files commit trips, and one may fall in these days: only this test's count.
        const ours = new Set<number>([trip.tripNo, other.tripNo, later.tripNo]);
        const all = yield* rpc.listTrips(range);
        expect(new Set(all.map((t) => t.tripNo).filter((no) => ours.has(no)))).toEqual(ours);
        const outstanding = yield* rpc.listTrips({ ...range, status: "outstanding" });
        expect(
          outstanding
            .map((t) => t.tripNo)
            .filter((no) => ours.has(no))
            .sort(),
        ).toEqual([other.tripNo, later.tripNo].sort());
        const done = yield* rpc.listTrips({ ...range, status: "done" });
        expect(done.map((t) => t.tripNo).filter((no) => ours.has(no))).toEqual([trip.tripNo]);
        const byTruck = yield* rpc.listTrips({ ...range, truckCode: lifter.code });
        expect(byTruck.map((t) => t.tripNo).sort()).toEqual([trip.tripNo, later.tripNo].sort());
        // The first trip kept its driver when it changed truck.
        const byDriver = yield* rpc.listTrips({ ...range, driverCode: lorry.usualDriverCode! });
        expect(byDriver.map((t) => t.tripNo).sort()).toEqual([trip.tripNo, other.tripNo].sort());
      }),
    ),
  );

  it.effect("estimates what planned lines and unweighed BOLs weigh from their board", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const date = testWednesday();
        const lorry = yield* truck(10);
        const c = yield* customer();
        const unknown = yield* customer();
        // Boxes of 293 x 736 sixteenths (5.8498 ft2) on board of 200 lb per 1,000 ft2, 10 to a
        // pallet of 20 kg (44.09 lb).
        const sheet = yield* fixtures.boardPart();
        yield* sql`UPDATE materials SET lbs_per_msf = 200 WHERE id = ${sheet.materialId}`;
        const pallet = yield* fixtures.referenceCode("pallet_type", zz("P"), { weightKg: 20 });
        yield* sql`
          UPDATE spec_versions SET stock_board_part_id = ${sheet.partId}, pallet_type_code = ${pallet}
          WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${c.partId})
        `;
        const planned = yield* orderLine(c, date, 100);
        const weightless = yield* orderLine(unknown, date, 10);
        const shipped = yield* orderLine(c, date, 30);

        const [ready] = yield* despatches.listDespatchableLines({
          orderNo: planned.orderNo,
          includeWithoutStock: true,
        });
        expect(ready!.unitWeightLb).toBeCloseTo(1.17, 3);
        expect(ready!.piecesPerPallet).toBe(10);

        const trip = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        yield* rpc.planOrderLines({
          tripNo: trip.tripNo,
          salesOrderLineIds: [planned.lineId, weightless.lineId],
        });
        // 100 boxes (117 lb) on 10 pallets (440.9 lb).
        const loaded = yield* rpc.getTrip({ tripNo: trip.tripNo });
        expect(loaded.lines.map((l) => l.weightLb)).toEqual([558, null]);
        expect(loaded).toMatchObject({
          weightLb: 558,
          weightEstimated: true,
          linesWithoutWeight: 1,
          stopsWithoutWeight: 0,
        });

        // A BOL with no gross weight is weighed from its lines; one with a weight keeps it.
        const despatchNo = yield* shipLine(c, shipped.lineId, date, 30);
        yield* sql`UPDATE despatch_notes SET gross_weight = NULL WHERE despatch_no = ${despatchNo}`;
        const withStop = yield* rpc.setTripStops({ tripNo: trip.tripNo, stops: [{ despatchNo }] });
        // 30 boxes (35.1 lb) on the 3 pallets they were taken from (132.3 lb).
        expect(withStop.stops[0]).toMatchObject({ weightLb: 167, weightEstimated: true });
        expect(withStop.weightLb).toBe(725);
        yield* sql`UPDATE despatch_notes SET gross_weight = 150 WHERE despatch_no = ${despatchNo}`;
        const weighed = yield* rpc.getTrip({ tripNo: trip.tripNo });
        expect(weighed.stops[0]).toMatchObject({ weightLb: 150, weightEstimated: false });
      }),
    ),
  );

  it.effect("lists each pallet of the goods once on the pick list, and no board", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const date = testWednesday();
        const lorry = yield* truck(10);
        const c = yield* customer();
        const lines = [yield* orderLine(c, date, 15), yield* orderLine(c, date, 10)];
        const [older, newer] = yield* stock(c.partId, 2);
        // A job's board is held for it as its boxes are.
        const jobLine = yield* orderLine(c, date, 10);
        const woNo = jobLine.orderNo * 100 + 1;
        yield* sql`
          INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
          VALUES (${woNo}, ${jobLine.lineId}, ${c.partId}, 10, ${date}::date)
        `;
        const board = yield* fixtures.boardPart();
        const held = (partId: number) =>
          Effect.flatMap(StockLedger, (ledger) =>
            ledger.receive({
              type: "production_receipt",
              partId,
              quantity: 10,
              unitCost: 0.4,
              reference: "test stock",
              worksOrderNo: woNo,
            }),
          );
        yield* held(board.partId);
        const boxes = yield* held(c.partId);

        const trip = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        yield* rpc.planOrderLines({
          tripNo: trip.tripNo,
          salesOrderLineIds: [...lines, jobLine].map((l) => l.lineId),
        });
        const sheet = yield* rpc.getTripSheet({ tripNo: trip.tripNo });
        expect(sheet.items.map((i) => i.pallets.map((p) => [p.palletId, p.quantity]))).toEqual([
          [
            [older, 10],
            [newer, 10],
          ],
          // What the first line leaves on its second pallet: there is no more.
          [[newer, 5]],
          [[boxes, 10]],
        ]);
      }),
    ),
  );

  it.effect("counts a stop's pallets from the BOL's recorded count, else its stock pallets", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const date = testWednesday();
        const c = yield* customer();
        const counted = yield* orderLine(c, date, 30);
        const uncounted = yield* orderLine(c, date, 20);
        // Taken from three stock pallets of 10, but loaded on five.
        const countedNo = yield* shipLine(c, counted.lineId, date, 30, { palletCount: 5 });
        // Taken from two stock pallets, no count recorded.
        const uncountedNo = yield* shipLine(c, uncounted.lineId, date, 20);
        const lorry = yield* truck(10);
        const trip = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        const loaded = yield* rpc.setTripStops({
          tripNo: trip.tripNo,
          stops: [{ despatchNo: countedNo }, { despatchNo: uncountedNo }],
        });
        expect(loaded.stops.map((s) => [s.despatchNo, s.pallets, s.spots])).toEqual([
          [countedNo, 5, 5],
          [uncountedNo, 2, 2],
        ]);
        expect(loaded.spotsUsed).toBe(7);
      }),
    ),
  );

  it.effect("lists the lines due with their stock, job, zone and trip, and by working day", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const schedule = yield* RpcTest.makeClient(DeliveryScheduleRpcs);
        const date = testWednesday();
        const c = yield* customer();
        const covered = yield* orderLine(c, date, 20);
        const short = yield* orderLine(c, plusDays(date, 1), 500);
        // Short of stock with no job to make it: not late until its day has passed.
        const noJob = yield* orderLine(c, plusDays(date, 2), 1000);
        // Due on Saturday: by day it shows on Friday.
        const saturday = yield* orderLine(c, plusDays(date, 3), 10);
        yield* stock(c.partId, 2);
        // The short line's job is at a machine, its last step planned after it is due.
        const machine = yield* fixtures.machine();
        const woNo = short.orderNo * 100 + 1;
        yield* sql`
          INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
          VALUES (${woNo}, ${short.lineId}, ${c.partId}, 500, ${plusDays(date, 1)}::date)
        `;
        yield* sql`
          INSERT INTO job_operations (wo_no, seq, machine_code, booked_qty, planned_on)
          VALUES (${woNo}, 10, ${machine}, 300, ${date}::date),
                 (${woNo}, 20, ${machine}, 0, ${plusDays(date, 5)}::date)
        `;
        const lorry = yield* truck(10);
        const trip = yield* rpc.createTrip({ tripDate: date, truckCode: lorry.code });
        yield* rpc.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [covered.lineId] });

        const mine = <R extends { customerCode: string }>(rows: ReadonlyArray<R>) =>
          rows.filter((r) => r.customerCode === c.customerCode);
        const range = { from: date, to: plusDays(date, 3) as IsoDate };
        const rows = mine(yield* schedule.deliverySchedule(range));
        expect(rows.map((r) => r.salesOrderLineId)).toEqual([
          covered.lineId,
          short.lineId,
          noJob.lineId,
          saturday.lineId,
        ]);
        expect(rows[2]).toMatchObject({ covered: false, late: false, worksOrderNo: null });
        expect(rows[0]).toMatchObject({
          dueOn: date,
          deliverToName: "ZZ Dock",
          city: "Dockton",
          zoneCode: c.zone,
          customerPo: "PO-ZZ9",
          customerRef: "ZZ-REF-9",
          quantity: 20,
          pallets: 2,
          freeStock: 20,
          covered: true,
          late: false,
          tripNo: trip.tripNo,
          tripStatus: "planned",
          deliveryMethod: "own_truck",
        });
        expect(rows[1]).toMatchObject({
          covered: false,
          pallets: 50,
          worksOrderNo: woNo,
          lastMachine: machine,
          late: true,
          tripNo: null,
        });

        const planned = mine(yield* schedule.deliverySchedule({ ...range, planned: "planned" }));
        expect(planned.map((r) => r.salesOrderLineId)).toEqual([covered.lineId]);
        const unplanned = mine(
          yield* schedule.deliverySchedule({
            ...range,
            planned: "unplanned",
            stock: "insufficient",
          }),
        );
        // Saturday's 10 would fit in the 20 free, but the lines due before it need them.
        expect(unplanned.map((r) => r.salesOrderLineId)).toEqual([
          short.lineId,
          noJob.lineId,
          saturday.lineId,
        ]);
        const byTrip = mine(yield* schedule.deliverySchedule({ ...range, sortBy: "trip" }));
        expect(byTrip[0]!.salesOrderLineId).toBe(covered.lineId);

        const backwards = yield* schedule
          .deliverySchedule({ from: range.to, to: range.from })
          .pipe(Effect.flip);
        expect(backwards._tag).toBe("ValidationFailed");

        // Ten working days from Wednesday: weekends skipped, Saturday's line on Friday.
        const days = yield* schedule.deliveryScheduleByDay({ from: date });
        expect(days).toHaveLength(10);
        expect(days.map((d) => d.date).slice(0, 3)).toEqual([
          date,
          plusDays(date, 1),
          plusDays(date, 2),
        ]);
        expect(mine(days[2]!.rows).map((r) => r.salesOrderLineId)).toEqual([
          noJob.lineId,
          saturday.lineId,
        ]);
        expect(days.some((d) => d.date === plusDays(date, 3))).toBe(false);
      }),
    ),
  );

  it.effect("leaves off what nobody has called off yet", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const schedule = yield* RpcTest.makeClient(DeliveryScheduleRpcs);
        const date = testWednesday();
        const c = yield* customer();
        const line = yield* orderLine(c, date, 500);
        const range = { from: date, to: plusDays(date, 3) as IsoDate };
        const mine = schedule.deliverySchedule(range).pipe(
          Effect.map((rows) => rows.filter((r) => r.customerCode === c.customerCode)),
          Effect.map((rows) => rows.map((r) => r.quantity)),
        );
        expect(yield* mine).toEqual([500]);
        // 100 of it called off: that is what is to deliver, and the other 400 have no day.
        yield* sql`
          INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
          VALUES (${line.lineId}, 1, ${plusDays(date, 1)}::date, 100)
        `;
        expect(yield* mine).toEqual([100]);
        const days = yield* schedule.deliveryScheduleByDay({ from: date });
        expect(
          days
            .flatMap((d) => d.rows)
            .filter((r) => r.customerCode === c.customerCode)
            .map((r) => r.quantity),
        ).toEqual([100]);
      }),
    ),
  );

  it.effect("gives free stock to the orders due first, and never the same stock twice", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const schedule = yield* RpcTest.makeClient(DeliveryScheduleRpcs);
        const date = testWednesday();
        const c = yield* customer();
        const later = yield* orderLine(c, plusDays(date, 2), 85);
        const first = yield* orderLine(c, date, 85);
        // Its own job made 60 of its 70, so it takes only 10 of the free stock.
        const withJob = yield* orderLine(c, plusDays(date, 1), 70);
        const woNo = withJob.orderNo * 100 + 1;
        yield* sql`
          INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
          VALUES (${woNo}, ${withJob.lineId}, ${c.partId}, 70, ${plusDays(date, 1)}::date)
        `;
        yield* sql`
          INSERT INTO pallets (part_id, quantity, unit_cost, works_order_no)
          VALUES (${c.partId}, 60, 0.4, ${woNo})
        `;
        yield* stock(c.partId, 17);
        const read = (from: string) =>
          schedule
            .deliverySchedule({ from: from as IsoDate, to: plusDays(date, 2) as IsoDate })
            .pipe(
              Effect.map((rows) =>
                rows
                  .filter((r) => r.customerCode === c.customerCode)
                  .map((r) => [r.salesOrderLineId, r.allocatedStock, r.freeStock, r.covered]),
              ),
            );
        const last = [later.lineId, 0, 75, false];
        expect(yield* read(date)).toEqual([
          [first.lineId, 0, 170, true],
          [withJob.lineId, 60, 85, true],
          last,
        ]);
        // What is still owed from before comes first when asked for, and once.
        const overdue = yield* sql`
          UPDATE sales_order_lines SET due_on = current_date - 3 WHERE id = ${later.lineId}
          RETURNING due_on::text AS "dueOn"`;
        expect(overdue).toHaveLength(1);
        const range = { from: date, to: plusDays(date, 2) as IsoDate };
        const ids = (rows: ReadonlyArray<ScheduleRow>) =>
          rows.filter((r) => r.customerCode === c.customerCode).map((r) => r.salesOrderLineId);
        expect(ids(yield* schedule.deliverySchedule(range))).toEqual([
          first.lineId,
          withJob.lineId,
        ]);
        expect(ids(yield* schedule.deliverySchedule({ ...range, overdue: true }))).toEqual([
          later.lineId,
          first.lineId,
          withJob.lineId,
        ]);
        const days = yield* schedule.deliveryScheduleByDay({ from: date, overdue: true });
        expect(days).toHaveLength(11);
        expect([days[0]!.overdue, ids(days[0]!.rows)]).toEqual([true, [later.lineId]]);
        expect([days[1]!.date, ids(days[1]!.rows)]).toEqual([date, [first.lineId]]);
        yield* sql`UPDATE sales_order_lines SET due_on = ${plusDays(date, 2)}::date
                   WHERE id = ${later.lineId}`;
        // Asking for later days only doesn't hand it stock an earlier order needs.
        expect(yield* read(plusDays(date, 2))).toEqual([last]);
      }),
    ),
  );
});

/** Despatch `quantity` of the line from new free pallets, on our own truck. */
function shipLine(
  c: { customerCode: string; partId: number },
  lineId: number,
  date: IsoDate,
  quantity: number,
  extra: { readonly palletCount?: number } = {},
) {
  return Effect.gen(function* () {
    const pallets = yield* stock(c.partId, Math.ceil(quantity / 10));
    const despatches = yield* RpcTest.makeClient(DespatchRpcs);
    let left = quantity;
    const made = yield* despatches.createDespatch({
      customerCode: c.customerCode,
      despatchDate: date,
      deliveryMethod: "own_truck",
      ...extra,
      lines: [
        {
          salesOrderLineId: lineId,
          quantity,
          pallets: pallets.map((palletId) => {
            const q = Math.min(10, left);
            left -= q;
            return { palletId, quantity: q };
          }),
        },
      ],
    });
    return made.despatchNo;
  }).pipe(Effect.orDie);
}
