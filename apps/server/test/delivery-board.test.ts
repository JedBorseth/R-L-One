import { describe, expect, it, layer } from "@effect/vitest";
import { DeliveryBoardRpcs, type IsoDate, TransportSetupRpcs, TripRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Sequences } from "../src/shared/index.ts";
import { boardDays, mondayOf } from "../src/transport/DeliveryBoardService.ts";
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
  },
);
