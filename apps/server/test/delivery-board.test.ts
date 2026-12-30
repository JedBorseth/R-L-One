import { describe, expect, it, layer } from "@effect/vitest";
import {
  DeliveryBoardRpcs,
  DespatchRpcs,
  type IsoDate,
  ROLE_DEFINITIONS,
  ROLES,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { boardDays, lanePositions, mondayOf } from "../src/transport/DeliveryBoardService.ts";
import { DeliveryBoardHandlers } from "../src/transport/deliveryBoardHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A Monday far from any real one, so the board holds only this test's deliveries. */
const testMonday = (): IsoDate => {
  const base = Date.UTC(2040 + Math.floor(Math.random() * 50), 0, 1);
  const day = new Date(base + Math.floor(Math.random() * 300) * 86_400_000);
  return mondayOf(day.toISOString().slice(0, 10));
};
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10) as IsoDate;

/** A ZZ customer's open order line for 100, due on `dueOn`. */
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
    return { customerCode, orderNo, lineId: line!.id };
  }).pipe(Effect.orDie);

const truck = () =>
  Effect.gen(function* () {
    const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
    return yield* setup.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots: 10,
      maxWeightLb: 10_000,
    });
  }).pipe(Effect.orDie);

describe("delivery board days", () => {
  it("shows this week's and next week's weekdays", () => {
    expect(boardDays("2026-12-23")).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
  });

  it("reorders a lane in the places its listed cards hold", () => {
    // Cards with no place yet go past the lane's last.
    expect(lanePositions([null, 1, null], 4)).toEqual([1, 5, 6]);
    // Two sharing a place are pulled apart.
    expect(lanePositions([2, 2, 2], 2)).toEqual([2, 3, 4]);
  });
});

layer(
  testLayer(
    Layer.mergeAll(DeliveryBoardHandlers, DespatchHandlers, TripHandlers, TransportSetupHandlers),
  ),
)("delivery board RPCs", (it) => {
  it.effect("moves a delivery between lanes, days and trips", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const tripRpc = yield* RpcTest.makeClient(TripRpcs);
        const monday = testMonday();
        const tuesday = plusDays(monday, 1);
        const thursday = plusDays(monday, 3);
        const { lineId } = yield* orderLine(plusDays(monday, 2));
        const key = { salesOrderLineId: lineId, callOffSeq: null };
        const card = (b: { cards: ReadonlyArray<{ salesOrderLineId: number }> }) =>
          b.cards.find((c) => c.salesOrderLineId === lineId);

        // Due on the Wednesday and planned nowhere: Unscheduled.
        const first = yield* board.deliveryBoard({ weekOf: monday });
        expect(first.days[0]).toBe(monday);
        expect(first.days).toHaveLength(10);
        expect(card(first)).toMatchObject({
          lane: "unscheduled",
          plannedOn: null,
          tagIds: [],
          appointment: null,
          deliveryWindow: "any",
          bolDraftNo: null,
        });

        // Put on Hold, then on Tuesday with no trip.
        yield* board.moveDeliveryCard({ ...key, lane: "hold" });
        expect(card(yield* board.deliveryBoard({ weekOf: monday }))).toMatchObject({
          lane: "hold",
          plannedOn: null,
        });
        yield* board.moveDeliveryCard({ ...key, lane: "day", date: tuesday });
        expect(card(yield* board.deliveryBoard({ weekOf: monday }))).toMatchObject({
          lane: "day",
          plannedOn: tuesday,
          tripNo: null,
        });

        // A day needs its date; a trip must be that day's.
        expect(
          (yield* board.moveDeliveryCard({ ...key, lane: "day" }).pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        const lorry = yield* truck();
        const trip = yield* tripRpc.createTrip({ tripDate: thursday, truckCode: lorry.code });
        expect(
          (yield* board
            .moveDeliveryCard({ ...key, lane: "day", date: tuesday, tripNo: trip.tripNo })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        // Onto Thursday's trip: the line is planned onto it.
        yield* board.moveDeliveryCard({
          ...key,
          lane: "day",
          date: thursday,
          tripNo: trip.tripNo,
        });
        const onTrip = yield* board.deliveryBoard({ weekOf: monday });
        expect(card(onTrip)).toMatchObject({
          lane: "day",
          plannedOn: thursday,
          tripNo: trip.tripNo,
        });
        expect(onTrip.trips.find((t) => t.tripNo === trip.tripNo)).toMatchObject({
          tripDate: thursday,
          status: "planned",
          truckName: "ZZ Truck",
          spots: 10,
        });
        expect(
          (yield* tripRpc.getTrip({ tripNo: trip.tripNo })).lines.map((l) => l.salesOrderLineId),
        ).toEqual([lineId]);

        // Out on the road, it stays put. (Set straight in the table: a trip with order lines
        // and no BOLs can't be sent out.)
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE trips SET status = 'dispatched' WHERE trip_no = ${trip.tripNo}`;
        expect(
          (yield* board.moveDeliveryCard({ ...key, lane: "pickup" }).pipe(Effect.flip))._tag,
        ).toBe("InvalidState");
        yield* sql`UPDATE trips SET status = 'planned' WHERE trip_no = ${trip.tripNo}`;

        // To the pick-up lane: off the trip.
        yield* board.moveDeliveryCard({ ...key, lane: "pickup" });
        expect(card(yield* board.deliveryBoard({ weekOf: monday }))).toMatchObject({
          lane: "pickup",
          tripNo: null,
        });
        expect((yield* tripRpc.getTrip({ tripNo: trip.tripNo })).lines).toEqual([]);

        // Tags stay with the card; back in Unscheduled it keeps them.
        const rush = first.tags.find((t) => t.name === "Rush")!;
        yield* board.setDeliveryCardTags({ ...key, tagIds: [rush.tagId, rush.tagId] });
        yield* board.moveDeliveryCard({ ...key, lane: "unscheduled" });
        expect(card(yield* board.deliveryBoard({ weekOf: monday }))).toMatchObject({
          lane: "unscheduled",
          tagIds: [rush.tagId],
        });

        // Ten weeks earlier the board doesn't list it: it isn't due by then...
        const early = plusDays(monday, -70);
        expect(card(yield* board.deliveryBoard({ weekOf: early }))).toBeUndefined();
        // ...but put on hold it shows whatever the week.
        yield* board.moveDeliveryCard({ ...key, lane: "hold" });
        expect(card(yield* board.deliveryBoard({ weekOf: early }))).toMatchObject({
          lane: "hold",
        });

        // Planning needs despatch.edit.
        const refused = yield* board
          .moveDeliveryCard({ ...key, lane: "unscheduled" })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");

        // An unknown line.
        expect(
          (yield* board
            .moveDeliveryCard({ salesOrderLineId: 2_000_000_000, callOffSeq: null, lane: "hold" })
            .pipe(Effect.flip))._tag,
        ).toBe("NotFound");
      }),
    ),
  );

  it.effect("adds trips and courier trips to a day and names them as staff do", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const tripRpc = yield* RpcTest.makeClient(TripRpcs);
        const monday = testMonday();
        const tuesday = plusDays(monday, 1);
        const wednesday = plusDays(monday, 2);
        const { lineId } = yield* orderLine(tuesday);
        const key = { salesOrderLineId: lineId, callOffSeq: null };
        const card = (b: { cards: ReadonlyArray<{ salesOrderLineId: number }> }) =>
          b.cards.find((c) => c.salesOrderLineId === lineId);

        // Two of our trips on Tuesday: Trip 1 leaves first, whatever order they were made in.
        const lorry = yield* truck();
        const later = yield* tripRpc.createTrip({
          tripDate: tuesday,
          truckCode: lorry.code,
          departAt: "11:00",
        });
        const early = yield* tripRpc.createTrip({
          tripDate: tuesday,
          truckCode: lorry.code,
          departAt: "07:00",
        });
        const onWednesday = yield* tripRpc.createTrip({
          tripDate: wednesday,
          truckCode: lorry.code,
        });
        const trips = (yield* board.deliveryBoard({ weekOf: monday })).trips;
        const dayNo = (tripNo: number) => trips.find((t) => t.tripNo === tripNo)?.dayNo;
        expect([dayNo(early.tripNo), dayNo(later.tripNo), dayNo(onWednesday.tripNo)]).toEqual([
          1, 2, 1,
        ]);

        // Two courier trips on Tuesday: Courier 1 and Courier 2, no truck of ours.
        const first = yield* board.saveCourierTrip({ date: tuesday });
        const second = yield* board.saveCourierTrip({ date: tuesday, carrier: "ZZ Couriers" });
        expect(first).toMatchObject({ tripDate: tuesday, dayNo: 1, carrier: "" });
        expect(second).toMatchObject({ tripDate: tuesday, dayNo: 2, carrier: "ZZ Couriers" });
        expect(
          yield* board.saveCourierTrip({
            courierTripId: first.courierTripId,
            carrier: "ZZ Fast",
          }),
        ).toMatchObject({ dayNo: 1, carrier: "ZZ Fast" });
        expect((yield* board.saveCourierTrip({ carrier: "ZZ" }).pipe(Effect.flip))._tag).toBe(
          "ValidationFailed",
        );
        // Not one of ours: the trips board doesn't list it.
        expect(
          (yield* tripRpc.listTrips({ from: tuesday, to: tuesday })).map((t) => t.tripNo).sort(),
        ).toEqual([early.tripNo, later.tripNo].sort());

        // Onto our Trip 1, then onto Courier 2: it comes off our trip.
        yield* board.moveDeliveryCard({
          ...key,
          lane: "day",
          date: tuesday,
          tripNo: early.tripNo,
        });
        expect((yield* tripRpc.getTrip({ tripNo: early.tripNo })).lines).toHaveLength(1);
        yield* board.moveDeliveryCard({
          ...key,
          lane: "day",
          date: tuesday,
          courierTripId: second.courierTripId,
        });
        const onCourier = yield* board.deliveryBoard({ weekOf: monday });
        expect(card(onCourier)).toMatchObject({
          lane: "day",
          plannedOn: tuesday,
          tripNo: null,
          courierTripId: second.courierTripId,
        });
        expect(onCourier.courierTrips.map((c) => c.courierTripId)).toEqual([
          first.courierTripId,
          second.courierTripId,
        ]);
        expect((yield* tripRpc.getTrip({ tripNo: early.tripNo })).lines).toEqual([]);

        // A courier trip is its day's; not both kinds of trip at once; only a day has trips.
        expect(
          (yield* board
            .moveDeliveryCard({
              ...key,
              lane: "day",
              date: wednesday,
              courierTripId: second.courierTripId,
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        expect(
          (yield* board
            .moveDeliveryCard({
              ...key,
              lane: "day",
              date: tuesday,
              tripNo: early.tripNo,
              courierTripId: second.courierTripId,
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        expect(
          (yield* board
            .moveDeliveryCard({ ...key, lane: "hold", courierTripId: second.courierTripId })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        expect(
          (yield* board
            .moveDeliveryCard({
              ...key,
              lane: "day",
              date: tuesday,
              courierTripId: 2_000_000_000,
            })
            .pipe(Effect.flip))._tag,
        ).toBe("NotFound");

        // Deleted, its delivery stays on the day with no trip; Courier 1 stays Courier 1.
        yield* board.deleteCourierTrip({ courierTripId: second.courierTripId });
        const after = yield* board.deliveryBoard({ weekOf: monday });
        expect(card(after)).toMatchObject({
          lane: "day",
          plannedOn: tuesday,
          courierTripId: null,
        });
        expect(after.courierTrips.map((c) => c.dayNo)).toEqual([1]);
        expect(
          (yield* board
            .deleteCourierTrip({ courierTripId: second.courierTripId })
            .pipe(Effect.flip))._tag,
        ).toBe("NotFound");

        // Adding one needs despatch.edit.
        expect(
          (yield* board
            .saveCourierTrip({ date: tuesday })
            .pipe(asRoles(["shopfloor"]), Effect.flip))._tag,
        ).toBe("Forbidden");
      }),
    ),
  );

  it.effect("keeps notes on a day and in the holding lanes", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const monday = testMonday();
        const friday = plusDays(monday, 4);
        const note = yield* board.saveDeliveryNote({
          lane: "day",
          date: friday,
          body: "ZZ pickup 10am ish",
        });
        expect(note).toMatchObject({ lane: "day", noteDate: friday, body: "ZZ pickup 10am ish" });
        const notes = (yield* board.deliveryBoard({ weekOf: monday })).notes;
        expect(notes.filter((n) => n.noteId === note.noteId)).toHaveLength(1);

        // Edited and moved to Hold: it shows on any week.
        const moved = yield* board.saveDeliveryNote({
          noteId: note.noteId,
          lane: "hold",
          body: "ZZ waiting on the dock",
        });
        expect(moved).toMatchObject({ lane: "hold", noteDate: null });
        expect(
          (yield* board.deliveryBoard({ weekOf: plusDays(monday, 70) })).notes.some(
            (n) => n.noteId === note.noteId,
          ),
        ).toBe(true);

        // A day note needs its day; an empty note is refused by the contract.
        expect(
          (yield* board.saveDeliveryNote({ lane: "day", body: "ZZ" }).pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        yield* board.deleteDeliveryNote({ noteId: note.noteId });
        expect(
          (yield* board.deleteDeliveryNote({ noteId: note.noteId }).pipe(Effect.flip))._tag,
        ).toBe("NotFound");
      }),
    ),
  );

  it.effect("puts notes among the cards, on trips and in colours (Trello card 81)", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const tripRpc = yield* RpcTest.makeClient(TripRpcs);
        const monday = testMonday();
        const wednesday = plusDays(monday, 2);
        const [a, b] = yield* Effect.all([orderLine(wednesday), orderLine(wednesday)]);
        const key = (l: { lineId: number }) => ({ salesOrderLineId: l.lineId, callOffSeq: null });
        const item = (l: { lineId: number }) => ({ kind: "delivery" as const, ...key(l) });
        const noteItem = (n: { noteId: number }) => ({ kind: "note" as const, noteId: n.noteId });
        const noteNow = (noteId: number) =>
          board
            .deliveryBoard({ weekOf: monday })
            .pipe(Effect.map((x) => x.notes.find((n) => n.noteId === noteId)!));

        // In Hold between two cards: the note takes a place in the lane's order.
        for (const l of [a, b]) yield* board.moveDeliveryCard({ ...key(l!), lane: "hold" });
        const note = yield* board.saveDeliveryNote({ lane: "hold", body: "ZZ call first" });
        expect(note).toMatchObject({
          colour: "yellow",
          position: null,
          tripNo: null,
          courierTripId: null,
        });
        yield* board.orderDeliveryLane({
          lane: "hold",
          items: [item(a!), noteItem(note), item(b!)],
        });
        const hold = yield* board.deliveryBoard({ weekOf: monday });
        const holdOrder = [
          ...hold.cards
            .filter(
              (c) => c.lane === "hold" && [a, b].some((l) => l!.lineId === c.salesOrderLineId),
            )
            .map((c) => ({ k: `d${c.salesOrderLineId}`, at: c.position })),
          ...hold.notes
            .filter((n) => n.noteId === note.noteId)
            .map((n) => ({ k: "note", at: n.position })),
        ]
          .sort((p, q) => (p.at ?? Infinity) - (q.at ?? Infinity))
          .map((e) => e.k);
        expect(holdOrder).toEqual([`d${a!.lineId}`, "note", `d${b!.lineId}`]);

        // Recoloured and reworded where it is: it keeps its place.
        const placed = yield* noteNow(note.noteId);
        const green = yield* board.saveDeliveryNote({
          noteId: note.noteId,
          lane: "hold",
          body: "ZZ call first!",
          colour: "green",
        });
        expect(green).toMatchObject({ colour: "green", position: placed.position });

        // Onto a trip between its lines: the lines keep the trip's order.
        const lorry = yield* truck();
        const trip = yield* tripRpc.createTrip({ tripDate: wednesday, truckCode: lorry.code });
        const onTrip = { lane: "day" as const, date: wednesday, tripNo: trip.tripNo };
        for (const l of [a, b]) yield* board.moveDeliveryCard({ ...key(l!), ...onTrip });
        yield* board.moveDeliveryNote({
          noteId: note.noteId,
          ...onTrip,
          order: [item(a!), noteItem(note), item(b!)],
        });
        const after = yield* board.deliveryBoard({ weekOf: monday });
        const moved = after.notes.find((n) => n.noteId === note.noteId)!;
        expect(moved).toMatchObject({
          lane: "day",
          noteDate: wednesday,
          tripNo: trip.tripNo,
          courierTripId: null,
          colour: "green",
        });
        const seq = (l: { lineId: number }) =>
          after.cards.find((c) => c.salesOrderLineId === l.lineId)!.position!;
        expect(seq(a!)).toBeLessThan(moved.position!);
        expect(moved.position!).toBeLessThan(seq(b!));
        expect(
          (yield* tripRpc.getTrip({ tripNo: trip.tripNo })).lines.map((l) => l.salesOrderLineId),
        ).toEqual([a!.lineId, b!.lineId]);

        // The trip's Google Maps route calls at its planned lines (Trello card 82).
        expect(after.trips.find((t) => t.tripNo === trip.tripNo)!.route).toHaveLength(2);

        // Moved without an order (the Move dialog): at the top of a courier trip.
        const courier = yield* board.saveCourierTrip({ date: wednesday });
        yield* board.moveDeliveryNote({
          noteId: note.noteId,
          lane: "day",
          date: wednesday,
          courierTripId: courier.courierTripId,
        });
        expect(yield* noteNow(note.noteId)).toMatchObject({
          tripNo: null,
          courierTripId: courier.courierTripId,
          position: null,
        });

        // Never in Unscheduled, nor on a trip of another day.
        expect(
          (yield* board
            .moveDeliveryNote({ noteId: note.noteId, lane: "unscheduled" })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        expect(
          (yield* board
            .moveDeliveryNote({
              noteId: note.noteId,
              lane: "day",
              date: monday,
              tripNo: trip.tripNo,
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        // A courier trip deleted leaves its notes on the day.
        yield* board.deleteCourierTrip({ courierTripId: courier.courierTripId });
        expect(yield* noteNow(note.noteId)).toMatchObject({
          lane: "day",
          noteDate: wednesday,
          courierTripId: null,
        });
      }),
    ),
  );

  it.effect("shows each delivery's town and route to staff who see contacts", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const tripRpc = yield* RpcTest.makeClient(TripRpcs);
        const sql = yield* SqlClient.SqlClient;
        const monday = testMonday();
        const [ours, sent] = yield* Effect.all([orderLine(monday), orderLine(monday)]);
        for (const l of [ours!, sent!])
          yield* sql`
            UPDATE customers SET address_lines = ARRAY['5 ZZ Street'], city = 'ZZ Town',
                   postcode = 'ZZ1 1ZZ', latitude = 49.2, longitude = -122.3
            WHERE code = ${l.customerCode}
          `.pipe(Effect.orDie);
        const key = (l: { lineId: number }) => ({ salesOrderLineId: l.lineId, callOffSeq: null });
        const lorry = yield* truck();
        const trip = yield* tripRpc.createTrip({ tripDate: monday, truckCode: lorry.code });
        const courier = yield* board.saveCourierTrip({ date: monday });
        const onDay = { lane: "day" as const, date: monday };
        yield* board.moveDeliveryCard({ ...key(ours!), ...onDay, tripNo: trip.tripNo });
        yield* board.moveDeliveryCard({
          ...key(sent!),
          ...onDay,
          courierTripId: courier.courierTripId,
        });
        yield* board.setDeliveryCardAppointment({
          ...key(ours!),
          appointment: { from: "08:00", to: null, note: "ZZ dock 4, 604-555-0103" },
        });
        const note = yield* board.saveDeliveryNote({ lane: "hold", body: "ZZ ring 604-555-0104" });

        for (const role of ROLES.filter((r) =>
          ROLE_DEFINITIONS[r].permissions.includes("despatch.view"),
        )) {
          const seen = yield* board.deliveryBoard({ weekOf: monday }).pipe(asRoles([role]));
          const card = seen.cards.find((c) => c.salesOrderLineId === ours!.lineId)!;
          const route = seen.trips.find((t) => t.tripNo === trip.tripNo)!.route;
          const courierStops = seen.courierRoutes.find(
            (r) => r.courierTripId === courier.courierTripId,
          )!.stops;
          const body = seen.notes.find((n) => n.noteId === note.noteId)!.body;
          const line = (yield* tripRpc.getTrip({ tripNo: trip.tripNo }).pipe(asRoles([role])))
            .lines[0]!;
          // Who it is for and when is everyone's.
          expect(card, role).toMatchObject({ customerCode: ours!.customerCode, plannedOn: monday });
          expect(card.appointment?.from, role).toBe("08:00");
          if (role === "shopfloor") {
            expect(card).toMatchObject({ city: "", postcode: "" });
            expect(card.appointment?.note).toBe("ZZ dock 4, [contact hidden]");
            expect(route).toEqual([]);
            expect(courierStops).toEqual([]);
            expect(body).toBe("ZZ ring [contact hidden]");
            expect(line).toMatchObject({ location: null, deliverTo: { lines: [], city: "" } });
          } else {
            expect(card, role).toMatchObject({ city: "ZZ Town", postcode: "ZZ1 1ZZ" });
            expect(card.appointment?.note, role).toBe("ZZ dock 4, 604-555-0103");
            for (const stops of [route, courierStops]) {
              expect(stops, role).toHaveLength(1);
              expect(stops[0]!.location, role).toEqual({ lat: 49.2, lng: -122.3 });
              expect(stops[0]!.address, role).toContain("5 ZZ Street");
            }
            expect(body, role).toBe("ZZ ring 604-555-0104");
            expect(line.location, role).toEqual({ lat: 49.2, lng: -122.3 });
          }
        }
      }),
    ),
  );

  it.effect("keeps the order staff drag cards into, in a lane and on a trip", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const tripRpc = yield* RpcTest.makeClient(TripRpcs);
        const monday = testMonday();
        const wednesday = plusDays(monday, 2);
        const [a, b, c, d, e] = yield* Effect.all(
          Array.from({ length: 5 }, () => orderLine(wednesday)),
        );
        const key = (l: { lineId: number }) => ({ salesOrderLineId: l.lineId, callOffSeq: null });
        const item = (l: { lineId: number }) => ({ kind: "delivery" as const, ...key(l) });
        /** The lines in a lane, top first, as the board puts them. */
        const laneOf = (
          cards: ReadonlyArray<{
            salesOrderLineId: number;
            lane: string;
            tripNo: number | null;
            position: number | null;
          }>,
          lane: string,
          tripNo: number | null = null,
        ) =>
          cards
            .filter((x) => x.lane === lane && x.tripNo === tripNo)
            .filter((x) => [a, b, c, d, e].some((l) => l!.lineId === x.salesOrderLineId))
            .sort((x, y) => (x.position ?? Infinity) - (y.position ?? Infinity))
            .map((x) => x.salesOrderLineId);
        const lane = (name: string, tripNo: number | null = null) =>
          board
            .deliveryBoard({ weekOf: monday })
            .pipe(Effect.map((x) => laneOf(x.cards, name, tripNo)));

        // Put on Hold one by one: each goes last.
        for (const l of [a, b, c]) yield* board.moveDeliveryCard({ ...key(l!), lane: "hold" });
        expect(yield* lane("hold")).toEqual([a!.lineId, b!.lineId, c!.lineId]);

        // Dragged into the order wanted.
        yield* board.orderDeliveryLane({ lane: "hold", items: [item(c!), item(a!), item(b!)] });
        expect(yield* lane("hold")).toEqual([c!.lineId, a!.lineId, b!.lineId]);

        // A card the list leaves out (hidden by a filter) keeps its place among the others.
        yield* board.orderDeliveryLane({ lane: "hold", items: [item(b!), item(c!)] });
        expect(yield* lane("hold")).toEqual([b!.lineId, a!.lineId, c!.lineId]);

        // Dragged in from Unscheduled: where it was let go.
        yield* board.moveDeliveryCard({
          ...key(d!),
          lane: "hold",
          order: [item(b!), item(d!), item(a!), item(c!)],
        });
        expect(yield* lane("hold")).toEqual([b!.lineId, d!.lineId, a!.lineId, c!.lineId]);
        // Moved without an order (the Move dialog): last.
        yield* board.moveDeliveryCard({ ...key(e!), lane: "hold" });
        expect(yield* lane("hold")).toEqual([
          b!.lineId,
          d!.lineId,
          a!.lineId,
          c!.lineId,
          e!.lineId,
        ]);

        // Unscheduled cards can be put in order too, and keep it when moved within the lane.
        yield* board.moveDeliveryCard({ ...key(a!), lane: "unscheduled" });
        yield* board.moveDeliveryCard({ ...key(b!), lane: "unscheduled" });
        yield* board.orderDeliveryLane({ lane: "unscheduled", items: [item(b!), item(a!)] });
        expect(yield* lane("unscheduled")).toEqual([b!.lineId, a!.lineId]);

        // On a trip the order is the trip's own: its lines follow it.
        const lorry = yield* truck();
        const trip = yield* tripRpc.createTrip({ tripDate: wednesday, truckCode: lorry.code });
        const onTrip = { lane: "day" as const, date: wednesday, tripNo: trip.tripNo };
        for (const l of [c, d, e]) yield* board.moveDeliveryCard({ ...key(l!), ...onTrip });
        expect(yield* lane("day", trip.tripNo)).toEqual([c!.lineId, d!.lineId, e!.lineId]);
        yield* board.orderDeliveryLane({ ...onTrip, items: [item(e!), item(c!), item(d!)] });
        expect(yield* lane("day", trip.tripNo)).toEqual([e!.lineId, c!.lineId, d!.lineId]);
        expect(
          (yield* tripRpc.getTrip({ tripNo: trip.tripNo })).lines.map((l) => l.salesOrderLineId),
        ).toEqual([e!.lineId, c!.lineId, d!.lineId]);
        // Dropped onto the trip between two of its lines.
        yield* board.moveDeliveryCard({
          ...key(a!),
          ...onTrip,
          order: [item(e!), item(a!), item(c!), item(d!)],
        });
        expect(
          (yield* tripRpc.getTrip({ tripNo: trip.tripNo })).lines.map((l) => l.salesOrderLineId),
        ).toEqual([e!.lineId, a!.lineId, c!.lineId, d!.lineId]);

        // A courier trip is a lane of its own: dropped in where let go, then reordered.
        const courier = yield* board.saveCourierTrip({ date: wednesday });
        const onCourier = {
          lane: "day" as const,
          date: wednesday,
          courierTripId: courier.courierTripId,
        };
        const courierLane = () =>
          board.deliveryBoard({ weekOf: monday }).pipe(
            Effect.map((x) =>
              x.cards
                .filter((c) => c.courierTripId === courier.courierTripId)
                .sort((p, q) => (p.position ?? Infinity) - (q.position ?? Infinity))
                .map((c) => c.salesOrderLineId),
            ),
          );
        yield* board.moveDeliveryCard({ ...key(b!), ...onCourier });
        yield* board.moveDeliveryCard({
          ...key(a!),
          ...onCourier,
          order: [item(a!), item(b!)],
        });
        expect(yield* courierLane()).toEqual([a!.lineId, b!.lineId]);
        yield* board.orderDeliveryLane({ ...onCourier, items: [item(b!), item(a!)] });
        expect(yield* courierLane()).toEqual([b!.lineId, a!.lineId]);
        // The day's own no-trip cards are another lane: listing these there changes nothing.
        yield* board.orderDeliveryLane({
          lane: "day",
          date: wednesday,
          items: [item(a!), item(b!)],
        });
        expect(yield* courierLane()).toEqual([b!.lineId, a!.lineId]);

        // A trip that has left keeps its order.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE trips SET status = 'dispatched' WHERE trip_no = ${trip.tripNo}`;
        expect(
          (yield* board
            .orderDeliveryLane({ ...onTrip, items: [item(d!), item(c!)] })
            .pipe(Effect.flip))._tag,
        ).toBe("InvalidState");

        // Ordering needs despatch.edit, and a day its date.
        expect(
          (yield* board
            .orderDeliveryLane({ lane: "hold", items: [] })
            .pipe(asRoles(["shopfloor"]), Effect.flip))._tag,
        ).toBe("Forbidden");
        expect(
          (yield* board.orderDeliveryLane({ lane: "day", items: [] }).pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
      }),
    ),
  );

  it.effect("keeps the list of tags, and tags cards from it", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const monday = testMonday();
        const { lineId } = yield* orderLine(plusDays(monday, 1));
        const key = { salesOrderLineId: lineId, callOffSeq: null };
        const card = (b: {
          cards: ReadonlyArray<{ salesOrderLineId: number; tagIds: ReadonlyArray<number> }>;
        }) => b.cards.find((c) => c.salesOrderLineId === lineId);

        // Rush, Morning and Blind ship to start; Blind ship makes BOLs blind.
        const start = yield* board.listDeliveryTags();
        expect(start.map((t) => t.name)).toEqual(
          expect.arrayContaining(["Rush", "Morning", "Blind ship"]),
        );
        expect(start.find((t) => t.name === "Blind ship")).toMatchObject({
          colour: "purple",
          blind: true,
        });
        const morning = start.find((t) => t.name === "Morning")!;

        // Staff add one; a name already used (any case) is refused.
        const dock = yield* board.saveDeliveryTag({ name: "ZZ Dock 4", colour: "green" });
        expect(dock).toMatchObject({ name: "ZZ Dock 4", colour: "green", blind: false });
        expect(
          (yield* board.saveDeliveryTag({ name: "rush", colour: "blue" }).pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        // On the card, in the list's order; the board lists every tag.
        yield* board.setDeliveryCardTags({ ...key, tagIds: [dock.tagId, morning.tagId] });
        const tagged = yield* board.deliveryBoard({ weekOf: monday });
        expect(card(tagged)?.tagIds).toEqual([morning.tagId, dock.tagId]);
        expect(tagged.tags.map((t) => t.tagId)).toContain(dock.tagId);

        // Renamed and recoloured, it keeps its cards.
        const renamed = yield* board.saveDeliveryTag({
          tagId: dock.tagId,
          name: "ZZ Dock 5",
          colour: "orange",
        });
        expect(renamed).toMatchObject({ tagId: dock.tagId, name: "ZZ Dock 5", blind: false });
        expect((yield* board.listDeliveryTags()).find((t) => t.tagId === dock.tagId)?.name).toBe(
          "ZZ Dock 5",
        );

        // Removed, it comes off every card.
        yield* board.deleteDeliveryTag({ tagId: dock.tagId });
        expect(card(yield* board.deliveryBoard({ weekOf: monday }))?.tagIds).toEqual([
          morning.tagId,
        ]);
        expect((yield* board.deleteDeliveryTag({ tagId: dock.tagId }).pipe(Effect.flip))._tag).toBe(
          "NotFound",
        );
        expect(
          (yield* board.setDeliveryCardTags({ ...key, tagIds: [dock.tagId] }).pipe(Effect.flip))
            ._tag,
        ).toBe("NotFound");
        expect(
          (yield* board
            .saveDeliveryTag({ tagId: dock.tagId, name: "ZZ Gone", colour: "grey" })
            .pipe(Effect.flip))._tag,
        ).toBe("NotFound");

        // Untagged: none left.
        yield* board.setDeliveryCardTags({ ...key, tagIds: [] });
        expect(card(yield* board.deliveryBoard({ weekOf: monday }))?.tagIds).toEqual([]);

        // Changing the list needs despatch.edit.
        const refused = yield* board
          .saveDeliveryTag({ name: "ZZ Nope", colour: "red" })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
      }),
    ),
  );

  it.effect("sets an appointment time or delivery window on a card", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const monday = testMonday();
        const { lineId } = yield* orderLine(plusDays(monday, 2));
        const key = { salesOrderLineId: lineId, callOffSeq: null };
        const appointment = Effect.gen(function* () {
          const b = yield* board.deliveryBoard({ weekOf: monday });
          return b.cards.find((c) => c.salesOrderLineId === lineId)?.appointment;
        });

        // A window, with a note.
        yield* board.setDeliveryCardAppointment({
          ...key,
          appointment: { from: "08:00", to: "12:00", note: "ZZ dock 4" },
        });
        expect(yield* appointment).toEqual({ from: "08:00", to: "12:00", note: "ZZ dock 4" });

        // A time.
        yield* board.setDeliveryCardAppointment({
          ...key,
          appointment: { from: "10:30", to: null, note: "" },
        });
        expect(yield* appointment).toEqual({ from: "10:30", to: null, note: "" });

        // Wanted, time not set yet (as the old Appointment label became).
        yield* board.setDeliveryCardAppointment({
          ...key,
          appointment: { from: null, to: null, note: "" },
        });
        expect(yield* appointment).toEqual({ from: null, to: null, note: "" });

        // A window needs its start, and must end after it.
        expect(
          (yield* board
            .setDeliveryCardAppointment({
              ...key,
              appointment: { from: null, to: "12:00", note: "" },
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");
        expect(
          (yield* board
            .setDeliveryCardAppointment({
              ...key,
              appointment: { from: "12:00", to: "08:00", note: "" },
            })
            .pipe(Effect.flip))._tag,
        ).toBe("ValidationFailed");

        // Cleared.
        yield* board.setDeliveryCardAppointment({ ...key, appointment: null });
        expect(yield* appointment).toBeNull();

        expect(
          (yield* board
            .setDeliveryCardAppointment({
              salesOrderLineId: 2_000_000_000,
              callOffSeq: null,
              appointment: null,
            })
            .pipe(Effect.flip))._tag,
        ).toBe("NotFound");
      }),
    ),
  );

  it.effect("says which of its order's lines a card is, and the order's instructions", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const sql = yield* SqlClient.SqlClient;
        const monday = testMonday();
        const { orderNo, lineId } = yield* orderLine(monday);
        yield* sql`
          UPDATE sales_orders SET special_instructions = 'ZZ tail lift' WHERE order_no = ${orderNo}
        `.pipe(Effect.orDie);
        const added = yield* sql`
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         price_unit_code, cost_price, due_on, status)
          SELECT order_no, n, part_id, order_type, quantity, price, price_unit_code, cost_price,
                 due_on, CASE n WHEN 2 THEN 'cancelled' ELSE 'open' END
          FROM sales_order_lines, generate_series(2, 3) n
          WHERE id = ${lineId}
          ORDER BY n
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const { cards } = yield* board.deliveryBoard({ weekOf: monday });
        const placed = [lineId, added[1]!.id].map((id) => {
          const card = cards.find((c) => c.salesOrderLineId === id);
          return [card?.orderLineIndex, card?.orderLineCount, card?.specialInstructions];
        });
        // The cancelled line is not one of them.
        expect(placed).toEqual([
          [1, 2, "ZZ tail lift"],
          [2, 2, "ZZ tail lift"],
        ]);
      }),
    ),
  );

  it.effect("shows the card's BOL (draft note) and when it was printed", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const despatch = yield* RpcTest.makeClient(DespatchRpcs);
        const monday = testMonday();
        const tuesday = plusDays(monday, 1);
        const { customerCode, lineId } = yield* orderLine(tuesday);
        const card = Effect.gen(function* () {
          const b = yield* board.deliveryBoard({ weekOf: monday });
          return b.cards.find((c) => c.salesOrderLineId === lineId)!;
        });
        expect(yield* card).toMatchObject({
          bolDraftNo: null,
          bolPrintedAt: null,
          callOffId: null,
          unscheduled: false,
          deliveryAddressId: null,
        });

        // Print BOL makes the draft note the Shipping screen would.
        const draft = yield* despatch.createDraftDespatch({
          customerCode: customerCode as never,
          despatchDate: tuesday,
          lines: [{ salesOrderLineId: lineId, quantity: 100, palletCount: 1 }],
        });
        expect(draft.printedAt).toBeNull();
        expect(yield* card).toMatchObject({
          bolDraftNo: draft.draftNo,
          bolPrintedAt: null,
          bolBlind: false,
        });

        // Printing it is recorded: the card says Reprint.
        const printed = yield* despatch.markDraftDespatchPrinted({ draftNo: draft.draftNo });
        expect(printed.printedAt).toBeInstanceOf(Date);
        const after = yield* card;
        expect(after.bolPrintedAt).toBeInstanceOf(Date);
        expect(after.bolPrintedBy).toBe(printed.printedBy);
        expect(
          (yield* despatch.getDraftDespatch({ draftNo: draft.draftNo })).printedAt,
        ).toBeInstanceOf(Date);

        // Read-only staff can print it, but change nothing: their print isn't recorded.
        const readOnly = yield* despatch
          .markDraftDespatchPrinted({ draftNo: draft.draftNo })
          .pipe(asRoles(["readonly"]), Effect.flip);
        expect(readOnly._tag).toBe("Forbidden");

        // Cancelled, the card is on no BOL again, and the draft can't be printed.
        yield* despatch.cancelDraftDespatch({ draftNo: draft.draftNo, reason: "ZZ test" });
        expect((yield* card).bolDraftNo).toBeNull();
        expect(
          (yield* despatch.markDraftDespatchPrinted({ draftNo: draft.draftNo }).pipe(Effect.flip))
            ._tag,
        ).toBe("InvalidState");
        expect(
          (yield* despatch.markDraftDespatchPrinted({ draftNo: 2_000_000_000 }).pipe(Effect.flip))
            ._tag,
        ).toBe("NotFound");
      }),
    ),
  );
});
