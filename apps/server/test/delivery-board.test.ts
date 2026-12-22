import { describe, expect, it, layer } from "@effect/vitest";
import { DeliveryBoardRpcs, type IsoDate, TransportSetupRpcs, TripRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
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
    return { orderNo, lineId: line!.id };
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
    // Reversed: the same places, the other way round.
    expect(lanePositions([3, 2, 1], 3)).toEqual([1, 2, 3]);
    // One left off the list (place 2) keeps its place between the others.
    expect(lanePositions([3, 1], 3)).toEqual([1, 3]);
    // Cards with no place yet go past the lane's last.
    expect(lanePositions([null, 1, null], 4)).toEqual([1, 5, 6]);
    // Two sharing a place are pulled apart.
    expect(lanePositions([2, 2, 2], 2)).toEqual([2, 3, 4]);
  });
});

layer(testLayer(Layer.mergeAll(DeliveryBoardHandlers, TripHandlers, TransportSetupHandlers)))(
  "delivery board RPCs",
  (it) => {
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
          expect(card(first)).toMatchObject({ lane: "unscheduled", plannedOn: null, labels: [] });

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

          // Labels stay with the card; back in Unscheduled it keeps them.
          yield* board.setDeliveryCardLabels({ ...key, labels: ["rush", "rush", "appointment"] });
          yield* board.moveDeliveryCard({ ...key, lane: "unscheduled" });
          expect(card(yield* board.deliveryBoard({ weekOf: monday }))).toMatchObject({
            lane: "unscheduled",
            labels: ["rush", "appointment"],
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
  },
);
