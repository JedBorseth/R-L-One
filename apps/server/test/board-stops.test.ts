import { expect, layer } from "@effect/vitest";
import {
  DeliveryBoardRpcs,
  DriverRpcs,
  type IsoDate,
  PurchasingRpcs,
  ROLE_DEFINITIONS,
  ROLES,
  type Role,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { CollectionTripHandlers } from "../src/transport/collectionTripHandlers.ts";
import { mondayOf } from "../src/transport/DeliveryBoardService.ts";
import { DeliveryBoardHandlers } from "../src/transport/deliveryBoardHandlers.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Stops on the delivery board that are not deliveries (Trello card 77; docs/transport.md,
 * "Board stops"): quick pick-ups and drop-offs typed in by hand, and PO pickups, placed in a
 * lane, on a day or on a delivery trip among its drops.
 */

/** A Monday far from any real one, so the board holds only this test's stops. */
const testMonday = (): IsoDate => {
  const base = Date.UTC(2040 + Math.floor(Math.random() * 50), 0, 1);
  const day = new Date(base + Math.floor(Math.random() * 300) * 86_400_000);
  return mondayOf(day.toISOString().slice(0, 10));
};
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10) as IsoDate;

const truck = () =>
  Effect.gen(function* () {
    const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
    const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    return yield* setup.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots: 10,
      maxWeightLb: 10_000,
      usualDriverCode: driver.code,
    });
  }).pipe(Effect.orDie);

/** A sundry PO of `n` lines of 10 from a new ZZ supplier. */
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

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A ZZ customer's open order line for 100, due on `dueOn`: a delivery card on the board. */
const orderLine = (dueOn: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ7')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 100, 1, 'EAC', 0.5, ${dueOn}::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return line!.id;
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      DeliveryBoardHandlers,
      TripHandlers,
      CollectionTripHandlers,
      TransportSetupHandlers,
      DriverHandlers,
      PurchasingHandlers,
    ),
  ),
)("board stops", (it) => {
  it.effect("adds a quick stop and moves it between lanes, days and a trip", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const monday = testMonday();
        const tuesday = plusDays(monday, 1);
        const thursday = plusDays(monday, 3);
        const stopOf = <S extends { stopId: number }>(b: { stops: ReadonlyArray<S> }, id: number) =>
          b.stops.find((s) => s.stopId === id);

        // In Hold: it shows whatever the week.
        const added = yield* board.saveQuickStop({
          kind: "pickup",
          description: "ZZ 6 empty pallets",
          address: "12 ZZ Road\nZZ Town",
          contact: "ZZ Sam",
          phone: "555-0100",
          pallets: 6,
          lane: "hold",
        });
        expect(added).toMatchObject({
          kind: "pickup",
          lane: "hold",
          plannedOn: null,
          tripNo: null,
          description: "ZZ 6 empty pallets",
          address: "12 ZZ Road\nZZ Town",
          pallets: 6,
          doneAt: null,
          lines: [],
        });
        expect(stopOf(yield* board.deliveryBoard({ weekOf: monday }), added.stopId)).toBeDefined();
        expect(
          stopOf(yield* board.deliveryBoard({ weekOf: plusDays(monday, 70) }), added.stopId),
        ).toBeDefined();

        // On Tuesday with no trip: only that fortnight's board shows it.
        yield* board.moveBoardStop({ stopId: added.stopId, lane: "day", date: tuesday });
        expect(stopOf(yield* board.deliveryBoard({ weekOf: monday }), added.stopId)).toMatchObject({
          lane: "day",
          plannedOn: tuesday,
          tripNo: null,
        });
        expect(
          stopOf(yield* board.deliveryBoard({ weekOf: plusDays(monday, 70) }), added.stopId),
        ).toBeUndefined();

        // A day needs its date, and a trip must be that day's.
        expect(
          (yield* board.moveBoardStop({ stopId: added.stopId, lane: "day" }).pipe(Effect.flip))
            ._tag,
        ).toBe("ValidationFailed");
        const lorry = yield* truck();
        const trip = yield* trips.createTrip({ tripDate: thursday, truckCode: lorry.code });
        expect(
          (yield* board
            .moveBoardStop({
              stopId: added.stopId,
              lane: "day",
              date: tuesday,
              tripNo: trip.tripNo,
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        // Onto Thursday's trip: one of its stops, on its load, off the clock (not on the map).
        yield* board.moveBoardStop({
          stopId: added.stopId,
          lane: "day",
          date: thursday,
          tripNo: trip.tripNo,
        });
        const onTrip = yield* trips.getTrip({ tripNo: trip.tripNo });
        expect(onTrip.pickups).toHaveLength(1);
        expect(onTrip.pickups[0]).toMatchObject({
          pickupId: added.stopId,
          kind: "pickup",
          description: "ZZ 6 empty pallets",
          supplierCode: null,
          afterStops: 0,
          pallets: 6,
          location: null,
          collections: [],
        });
        expect(onTrip.pickups[0]!.collectFrom).toMatchObject({
          lines: ["12 ZZ Road", "ZZ Town"],
          phone: "555-0100",
          contactName: "ZZ Sam",
        });
        expect(onTrip.spotsUsed).toBe(6);
        expect(stopOf(yield* board.deliveryBoard({ weekOf: monday }), added.stopId)).toMatchObject({
          lane: "day",
          plannedOn: thursday,
          tripNo: trip.tripNo,
          tripStatus: "planned",
          seq: 1,
        });

        // A drop-off rides from the plant: the load counts it from the start.
        const sample = yield* board.saveQuickStop({
          kind: "dropoff",
          description: "ZZ sample box",
          address: "ZZ Co, 1 ZZ Street",
          pallets: 1,
          lane: "day",
          date: thursday,
          tripNo: trip.tripNo,
        });
        const both = yield* trips.getTrip({ tripNo: trip.tripNo });
        expect(both.pickups.map((p) => [p.pickupId, p.kind])).toEqual([
          [added.stopId, "pickup"],
          [sample.stopId, "dropoff"],
        ]);
        expect(both.spotsUsed).toBe(7);

        // The driver ticks both done: the trip goes out with the first and is done with the last.
        const first = yield* drive.markQuickStopDone({
          tripNo: trip.tripNo,
          pickupId: added.stopId,
          done: true,
        });
        expect(first.status).toBe("dispatched");
        expect(first.pickups[0]!.doneAt).not.toBeNull();
        const last = yield* drive.markQuickStopDone({
          tripNo: trip.tripNo,
          pickupId: sample.stopId,
          done: true,
        });
        expect(last.status).toBe("done");
        // Not done after all: the trip is back on the road.
        const undone = yield* drive.markQuickStopDone({
          tripNo: trip.tripNo,
          pickupId: sample.stopId,
          done: false,
        });
        expect(undone.status).toBe("dispatched");

        // On a trip that has left it stays put.
        expect(
          (yield* board.moveBoardStop({ stopId: sample.stopId, lane: "hold" }).pipe(Effect.flip))
            ._tag,
        ).toBe("InvalidState");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          UPDATE trips SET status = 'planned', dispatched_at = NULL, done_at = NULL
          WHERE trip_no = ${trip.tripNo}
        `;

        // Taken off on the trip's page, a quick stop waits on the trip's day.
        yield* trips.removeTripPickup({ tripNo: trip.tripNo, pickupId: sample.stopId });
        expect(stopOf(yield* board.deliveryBoard({ weekOf: monday }), sample.stopId)).toMatchObject(
          { lane: "day", plannedOn: thursday, tripNo: null },
        );

        // Deleting the trip puts its quick stops back on its day too.
        yield* trips.deleteTrip({ tripNo: trip.tripNo });
        expect(stopOf(yield* board.deliveryBoard({ weekOf: monday }), added.stopId)).toMatchObject({
          lane: "day",
          plannedOn: thursday,
          tripNo: null,
          seq: null,
        });

        // Edited, ticked done in the office, and deleted.
        const edited = yield* board.saveQuickStop({
          stopId: added.stopId,
          kind: "pickup",
          description: "ZZ 8 empty pallets",
          address: "12 ZZ Road",
          lane: "hold",
        });
        expect(edited).toMatchObject({ description: "ZZ 8 empty pallets", plannedOn: thursday });
        yield* board.setBoardStopDone({ stopId: added.stopId, done: true });
        expect(
          stopOf(yield* board.deliveryBoard({ weekOf: monday }), added.stopId)?.doneAt,
        ).not.toBeNull();
        yield* board.deleteBoardStop({ stopId: added.stopId });
        expect(
          (yield* board.deleteBoardStop({ stopId: added.stopId }).pipe(Effect.flip))._tag,
        ).toBe("NotFound");

        // Adding stops needs despatch.edit.
        const refused = yield* board
          .saveQuickStop({ kind: "pickup", description: "ZZ", address: "ZZ", lane: "hold" })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
      }),
    ),
  );

  it.effect("shows where a stop is and who to call to staff who see contacts", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const monday = testMonday();
        const lorry = yield* truck();
        const trip = yield* trips.createTrip({
          tripDate: monday,
          truckCode: lorry.code,
          notes: "ZZ gate, 604-555-0109",
        });
        const { stopId } = yield* board.saveQuickStop({
          kind: "pickup",
          description: "ZZ pallets, call 604-555-0101",
          address: "12 ZZ Road\nZZ Town",
          contact: "ZZ Sam",
          phone: "604-555-0102",
          notes: "ZZ rear door, sam@zz.example",
          location: { lat: 49.2, lng: -122.3 },
          lane: "day",
          date: monday,
          tripNo: trip.tripNo,
        });
        const seenBy = (role: Role) =>
          Effect.gen(function* () {
            const week = yield* board.deliveryBoard({ weekOf: monday });
            const onTrip = yield* trips.getTrip({ tripNo: trip.tripNo });
            return {
              stop: week.stops.find((s) => s.stopId === stopId)!,
              route: week.trips.find((t) => t.tripNo === trip.tripNo)!.route,
              notes: onTrip.notes,
              pickup: onTrip.pickups[0]!,
            };
          }).pipe(asRoles([role]));

        for (const role of ROLES.filter((r) =>
          ROLE_DEFINITIONS[r].permissions.includes("despatch.view"),
        )) {
          const { stop, route, notes, pickup } = yield* seenBy(role);
          // What it is, and when, is everyone's.
          expect(stop, role).toMatchObject({ kind: "pickup", plannedOn: monday, seq: 1 });
          if (role === "shopfloor") {
            expect(stop).toMatchObject({
              description: "ZZ pallets, call [contact hidden]",
              address: "",
              contact: "",
              phone: "",
              notes: "ZZ rear door, [contact hidden]",
              location: null,
            });
            expect(route).toEqual([]);
            expect(notes).toBe("ZZ gate, [contact hidden]");
            expect(pickup).toMatchObject({
              description: "ZZ pallets, call [contact hidden]",
              notes: "ZZ rear door, [contact hidden]",
              location: null,
              collectFrom: { lines: [], phone: "" },
            });
          } else {
            expect(stop, role).toMatchObject({
              description: "ZZ pallets, call 604-555-0101",
              address: "12 ZZ Road\nZZ Town",
              contact: "ZZ Sam",
              phone: "604-555-0102",
              notes: "ZZ rear door, sam@zz.example",
              location: { lat: 49.2, lng: -122.3 },
            });
            expect(route, role).toHaveLength(1);
            expect(notes, role).toBe("ZZ gate, 604-555-0109");
            expect(pickup, role).toMatchObject({
              notes: "ZZ rear door, sam@zz.example",
              location: { lat: 49.2, lng: -122.3 },
              collectFrom: { lines: ["12 ZZ Road", "ZZ Town"], phone: "604-555-0102" },
            });
          }
        }
      }),
    ),
  );

  it.effect("puts PO lines on the board for pickup, and on a trip collects them", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const monday = testMonday();
        const wednesday = plusDays(monday, 2);
        const mill = yield* poLines(2, wednesday);
        const shop = yield* poLines(1, wednesday);

        // One PO pickup per supplier, waiting on Wednesday with their lines.
        const made = yield* board.addPoPickup({
          poLineIds: [mill.ids[0]!, mill.ids[1]!, shop.ids[0]!],
          lane: "day",
          date: wednesday,
          notes: "ZZ dock 2",
        });
        expect(made.map((s) => [s.kind, s.supplierCode, s.lines.map((l) => l.poLineId)])).toEqual([
          ["collect", mill.supplierCode, mill.ids],
          ["collect", shop.supplierCode, shop.ids],
        ]);
        expect(made[0]).toMatchObject({
          lane: "day",
          plannedOn: wednesday,
          tripNo: null,
          notes: "ZZ dock 2",
        });
        expect(made[0]!.lines[0]).toMatchObject({
          poNo: mill.poNo,
          poType: "sundry",
          toCollectQty: 10,
          collected: false,
        });
        const [millStop, shopStop] = made;

        // The supplier's address is for staff who see contacts.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          UPDATE suppliers SET address_lines = ARRAY['7 ZZ Road'], phone = '604-555-0105'
          WHERE code = ${mill.supplierCode}
        `.pipe(Effect.orDie);
        for (const [role, address] of [
          ["readonly", "7 ZZ Road"],
          ["shopfloor", ""],
        ] as const) {
          const seen = yield* board.deliveryBoard({ weekOf: monday }).pipe(asRoles([role]));
          const stop = seen.stops.find((s) => s.stopId === millStop!.stopId)!;
          expect(stop.supplierCode).toBe(mill.supplierCode);
          expect(stop.lines).toHaveLength(2);
          if (address === "") expect(stop.address).toBe("");
          else expect(stop.address).toContain(address);
        }

        // A line is in one place: put on another pickup, it leaves the first.
        yield* board.addPoPickup({ poLineIds: [shop.ids[0]!], lane: "hold" });
        const moved = yield* board.deliveryBoard({ weekOf: monday });
        expect(moved.stops.some((s) => s.stopId === shopStop!.stopId)).toBe(false);

        // Onto a trip: the trip's collection stop, its lines the trip's collections.
        const lorry = yield* truck();
        const trip = yield* trips.createTrip({ tripDate: wednesday, truckCode: lorry.code });
        yield* board.moveBoardStop({
          stopId: millStop!.stopId,
          lane: "day",
          date: wednesday,
          tripNo: trip.tripNo,
        });
        const onTrip = yield* trips.getTrip({ tripNo: trip.tripNo });
        expect(onTrip.pickups).toHaveLength(1);
        expect(onTrip.pickups[0]).toMatchObject({
          pickupId: millStop!.stopId,
          kind: "collect",
          supplierCode: mill.supplierCode,
          notes: "ZZ dock 2",
        });
        expect(onTrip.pickups[0]!.collections.map((c) => c.poLineId)).toEqual(mill.ids);
        expect(
          (yield* board.deliveryBoard({ weekOf: monday })).stops.find(
            (s) => s.stopId === millStop!.stopId,
          ),
        ).toMatchObject({ tripNo: trip.tripNo, lane: "day", plannedOn: wednesday });

        // Off the trip again before anything is collected: the lines wait on it.
        yield* board.moveBoardStop({ stopId: millStop!.stopId, lane: "hold" });
        expect((yield* trips.getTrip({ tripNo: trip.tripNo })).pickups).toEqual([]);
        const waiting = (yield* board.deliveryBoard({ weekOf: monday })).stops.find(
          (s) => s.stopId === millStop!.stopId,
        );
        expect(waiting).toMatchObject({ lane: "hold", tripNo: null });
        expect(waiting!.lines.map((l) => l.poLineId)).toEqual(mill.ids);

        // Back on, the driver collects a line: then it can't come off.
        yield* board.moveBoardStop({
          stopId: millStop!.stopId,
          lane: "day",
          date: wednesday,
          tripNo: trip.tripNo,
        });
        yield* drive.confirmCollection({
          tripNo: trip.tripNo,
          poLineId: mill.ids[0]!,
          collected: true,
        });
        yield* sql`UPDATE trips SET status = 'planned' WHERE trip_no = ${trip.tripNo}`;
        expect(
          (yield* board.moveBoardStop({ stopId: millStop!.stopId, lane: "hold" }).pipe(Effect.flip))
            ._tag,
        ).toBe("InvalidState");
        expect(
          (yield* board.deleteBoardStop({ stopId: millStop!.stopId }).pipe(Effect.flip))._tag,
        ).toBe("InvalidState");
        expect(
          (yield* board
            .setBoardStopDone({ stopId: millStop!.stopId, done: true })
            .pipe(Effect.flip))._tag,
        ).toBe("InvalidState");
        const shown = (yield* board.deliveryBoard({ weekOf: monday })).stops.find(
          (s) => s.stopId === millStop!.stopId,
        );
        expect(shown!.lines.map((l) => l.collected)).toEqual([true, false]);

        // A line received in full has nothing left to collect: refused.
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        yield* purchasing.receiveGoods({
          poNo: shop.poNo,
          lines: [{ poLineId: shop.ids[0]!, quantity: 10 }],
        });
        expect(
          (yield* board.addPoPickup({ poLineIds: [shop.ids[0]!], lane: "hold" }).pipe(Effect.flip))
            ._tag,
        ).toBe("InvalidState");
      }),
    ),
  );

  it.effect("puts stops in a lane's order among its deliveries (Trello card 75)", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const monday = testMonday();
        const wednesday = plusDays(monday, 2);
        const [a, b] = yield* Effect.all([orderLine(wednesday), orderLine(wednesday)]);
        const line = (id: number) => ({ salesOrderLineId: id, callOffSeq: null });
        const delivery = (id: number) => ({ kind: "delivery" as const, ...line(id) });
        const stop = (id: number) => ({ kind: "stop" as const, stopId: id });
        /** A lane's cards and stops, top first, as the board orders them: `c<line>`, `s<stop>`. */
        const lane = (name: string, date: string | null = null, tripNo: number | null = null) =>
          Effect.gen(function* () {
            const shown = yield* board.deliveryBoard({ weekOf: monday });
            const at = (x: { lane: string; plannedOn: string | null; tripNo: number | null }) =>
              x.lane === name && (name !== "day" || x.plannedOn === date) && x.tripNo === tripNo;
            return [
              ...shown.cards
                .filter((x) => at(x) && (x.salesOrderLineId === a || x.salesOrderLineId === b))
                .map((x) => ({ key: `c${x.salesOrderLineId}`, position: x.position })),
              ...shown.stops.filter(at).map((x) => ({ key: `s${x.stopId}`, position: x.position })),
            ]
              .sort((x, y) => (x.position ?? Infinity) - (y.position ?? Infinity))
              .map((x) => x.key);
          });

        // Deliveries on Hold, then a quick stop: it goes last, after them.
        yield* board.moveDeliveryCard({ ...line(a!), lane: "hold" });
        yield* board.moveDeliveryCard({ ...line(b!), lane: "hold" });
        const pallets = yield* board.saveQuickStop({
          kind: "pickup",
          description: "ZZ 6 empty pallets",
          address: "12 ZZ Road",
          lane: "hold",
        });
        const s = `s${pallets.stopId}`;
        expect(yield* lane("hold")).toEqual([`c${a}`, `c${b}`, s]);

        // Dragged to the top: the stop and the deliveries share one order.
        yield* board.orderDeliveryLane({
          lane: "hold",
          items: [stop(pallets.stopId), delivery(a!), delivery(b!)],
        });
        expect(yield* lane("hold")).toEqual([s, `c${a}`, `c${b}`]);
        // Reordered again around it: the stop keeps the top.
        yield* board.orderDeliveryLane({
          lane: "hold",
          items: [stop(pallets.stopId), delivery(b!), delivery(a!)],
        });
        expect(yield* lane("hold")).toEqual([s, `c${b}`, `c${a}`]);

        // A PO pickup added to Hold goes last.
        const supplies = yield* poLines(1, wednesday);
        const [po] = yield* board.addPoPickup({ poLineIds: supplies.ids, lane: "hold" });
        const p = `s${po!.stopId}`;
        expect(yield* lane("hold")).toEqual([s, `c${b}`, `c${a}`, p]);

        // Off to Wednesday and back, dropped between the deliveries: where it was let go.
        yield* board.moveBoardStop({ stopId: pallets.stopId, lane: "day", date: wednesday });
        expect(yield* lane("day", wednesday)).toEqual([s]);
        yield* board.moveBoardStop({
          stopId: pallets.stopId,
          lane: "hold",
          order: [delivery(b!), stop(pallets.stopId), delivery(a!), stop(po!.stopId)],
        });
        expect(yield* lane("hold")).toEqual([`c${b}`, s, `c${a}`, p]);
        // A delivery dropped in front of the stop.
        yield* board.moveDeliveryCard({ ...line(a!), lane: "day", date: wednesday });
        yield* board.moveDeliveryCard({
          ...line(a!),
          lane: "hold",
          order: [delivery(b!), delivery(a!), stop(pallets.stopId), stop(po!.stopId)],
        });
        expect(yield* lane("hold")).toEqual([`c${b}`, `c${a}`, s, p]);

        // On a trip it keeps the trip's order of stops: a lane order leaves it be.
        const lorry = yield* truck();
        const trip = yield* trips.createTrip({ tripDate: wednesday, truckCode: lorry.code });
        const onTrip = { lane: "day" as const, date: wednesday, tripNo: trip.tripNo };
        yield* board.moveDeliveryCard({ ...line(a!), ...onTrip });
        yield* board.moveBoardStop({
          stopId: pallets.stopId,
          ...onTrip,
          order: [stop(pallets.stopId), delivery(a!)],
        });
        yield* board.orderDeliveryLane({
          ...onTrip,
          items: [stop(pallets.stopId), delivery(a!)],
        });
        const onIt = (yield* board.deliveryBoard({ weekOf: monday })).stops.find(
          (x) => x.stopId === pallets.stopId,
        );
        expect(onIt).toMatchObject({ tripNo: trip.tripNo, seq: 1, position: 1 });
        expect(yield* lane("hold")).toEqual([`c${b}`, p]);

        // Back off the trip onto its day: last among the day's cards on no trip.
        yield* board.moveDeliveryCard({ ...line(b!), lane: "day", date: wednesday });
        yield* board.moveBoardStop({ stopId: pallets.stopId, lane: "day", date: wednesday });
        expect(yield* lane("day", wednesday)).toEqual([`c${b}`, s]);
      }),
    ),
  );
});
