import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { newOrder } from "./records.ts";
import { asRoles, day, insert, rpc, sql, suite, update, zz } from "./support.ts";

/** A day far from any real one, a Wednesday so the plant works it. */
const testWednesday = (): IsoDate => {
  const base = Date.UTC(2040 + Math.floor(Math.random() * 50), 0, 1);
  const date = new Date(base + Math.floor(Math.random() * 300) * 86_400_000);
  date.setUTCDate(date.getUTCDate() + ((3 - date.getUTCDay() + 7) % 7));
  return date.toISOString().slice(0, 10) as IsoDate;
};

/** A planned trip on `date`, on a truck of its own. */
const plannedTrip = (date: IsoDate) =>
  Effect.gen(function* () {
    const driver = yield* rpc.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    const truck = yield* rpc.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots: 10,
      maxWeightLb: 10_000,
      usualDriverCode: driver.code,
    });
    return yield* rpc.createTrip({ tripDate: date, truckCode: truck.code });
  });

suite("order lines planned onto trips", (it) => {
  it.rolledBack(
    "shows the trip a line is planned on, and a new due date takes it off when asked",
    function* () {
      const date = testWednesday();
      const { customerCode, orderNo, line, lineId } = yield* newOrder();
      expect(line.plannedTrip).toBeNull();

      const { tripNo } = yield* plannedTrip(date);
      yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [lineId] });
      const on = { tripNo, tripDate: date, status: "planned" };
      // On the order, and on the order line lists.
      const order = yield* rpc.getSalesOrder({ orderNo });
      expect(order.lines[0]!.plannedTrip).toEqual(on);
      expect(yield* rpc.listOrderLines({ customerCode })).toMatchObject([{ plannedTrip: on }]);

      // The preview carries it. A new due date alone leaves the line on its trip.
      const later = { lineId, dueOn: day("2033-06-08") };
      expect((yield* rpc.previewOrderLineAmendment(later)).plannedTrip).toEqual(on);
      const kept = yield* rpc.amendOrderLine(later);
      expect(kept.lines[0]).toMatchObject({ dueOn: "2033-06-08", plannedTrip: on });
      expect(kept.amendments[0]!.note).toBe("");

      // Taking it off needs a new due date: a new quantity alone doesn't.
      const resized = yield* rpc.amendOrderLine({ lineId, quantity: 900, removeFromTrip: true });
      expect(resized.lines[0]!.plannedTrip).toEqual(on);

      // Dropped on the trip from the delivery board, it also has that day as its place.
      const place = { salesOrderLineId: lineId, lane: "day", planDate: date };
      yield* insert("delivery_board_places", place);

      // With a new due date and asked to, it comes off, which Sales / CSR may do.
      const off = yield* rpc
        .amendOrderLine({
          lineId,
          dueOn: day("2033-06-15"),
          removeFromTrip: true,
          note: "ZZ customer asked",
        })
        .pipe(asRoles(["sales"]));
      expect(off.lines[0]).toMatchObject({ dueOn: "2033-06-15", plannedTrip: null });
      expect(off.amendments[0]!.note).toBe(`ZZ customer asked · Taken off RT-${tripNo}`);
      expect((yield* rpc.getTrip({ tripNo })).lines).toEqual([]);
      // Off the trip it is back to unplanned on the board, not left on the trip's day.
      const places = yield* sql`
        SELECT 1 FROM delivery_board_places WHERE sales_order_line_id = ${lineId}
      `;
      expect(places).toEqual([]);

      // With no trip to leave, asking changes nothing more.
      const again = yield* rpc.amendOrderLine({
        lineId,
        dueOn: day("2033-06-22"),
        removeFromTrip: true,
      });
      expect(again.amendments[0]!.note).toBe("");
    },
  );

  it.rolledBack("leaves a line on a trip that has left", function* () {
    const date = testWednesday();
    const { lineId } = yield* newOrder();
    const { tripNo } = yield* plannedTrip(date);
    yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [lineId] });
    yield* update("trips", { tripNo }, { status: "dispatched", dispatchedAt: new Date() });
    const out = { tripNo, tripDate: date, status: "dispatched" };

    const later = { lineId, dueOn: day("2033-07-13") };
    expect((yield* rpc.previewOrderLineAmendment(later)).plannedTrip).toEqual(out);
    const amended = yield* rpc.amendOrderLine({ ...later, removeFromTrip: true });
    expect(amended.lines[0]).toMatchObject({ dueOn: "2033-07-13", plannedTrip: out });
    expect(amended.amendments[0]!.note).toBe("");
    expect((yield* rpc.getTrip({ tripNo })).lines).toHaveLength(1);
  });
});
