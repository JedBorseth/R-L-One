import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, layer, rpc, sql, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** A day far from any real one, a Wednesday so the plant works it. */
const testWednesday = (): IsoDate => {
  const base = Date.UTC(2040 + Math.floor(Math.random() * 50), 0, 1);
  const date = new Date(base + Math.floor(Math.random() * 300) * 86_400_000);
  date.setUTCDate(date.getUTCDate() + ((3 - date.getUTCDay() + 7) % 7));
  return date.toISOString().slice(0, 10) as IsoDate;
};

/** An open order line for 1,000 of an approved spec, with its job. */
const orderLine = (dueOn: IsoDate) =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer();
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const { specNo } = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    const { order, line } = yield* rpc.createOrderFromSpec({ specNo, quantity: 1000, dueOn });
    return { customerCode, orderNo: order.orderNo, line };
  }).pipe(Effect.orDie);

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
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(SalesOrderHandlers, TripHandlers, TransportSetupHandlers)))(
  "order lines planned onto trips",
  (it) => {
    it.rolledBack(
      "shows the trip a line is planned on, and a new due date takes it off when asked",
      function* () {
        const date = testWednesday();
        const { customerCode, orderNo, line } = yield* orderLine(day("2033-06-01"));
        expect(line.plannedTrip).toBeNull();

        const trip = yield* plannedTrip(date);
        yield* rpc.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [line.id] });
        const on = { tripNo: trip.tripNo, tripDate: date, status: "planned" };
        // On the order, and on the order line lists.
        const order = yield* rpc.getSalesOrder({ orderNo });
        expect(order.lines[0]!.plannedTrip).toEqual(on);
        const listed = yield* rpc.listOrderLines({ customerCode });
        expect(listed.map((l) => l.plannedTrip)).toEqual([on]);

        // The preview carries it. A new due date alone leaves the line on its trip.
        const preview = yield* rpc.previewOrderLineAmendment({
          lineId: line.id,
          dueOn: day("2033-06-08"),
        });
        expect(preview.plannedTrip).toEqual(on);
        const kept = yield* rpc.amendOrderLine({
          lineId: line.id,
          dueOn: day("2033-06-08"),
        });
        expect(kept.lines[0]).toMatchObject({ dueOn: "2033-06-08", plannedTrip: on });
        expect(kept.amendments[0]!.note).toBe("");

        // Taking it off needs a new due date: a new quantity alone doesn't.
        const resized = yield* rpc.amendOrderLine({
          lineId: line.id,
          quantity: 900,
          removeFromTrip: true,
        });
        expect(resized.lines[0]!.plannedTrip).toEqual(on);

        // Dropped on the trip from the delivery board, it also has that day as its place.
        yield* sql`
              INSERT INTO delivery_board_places (sales_order_line_id, lane, plan_date)
              VALUES (${line.id}, 'day', ${date}::date)
            `;

        // With a new due date and asked to, it comes off, which Sales / CSR may do.
        const off = yield* rpc
          .amendOrderLine({
            lineId: line.id,
            dueOn: day("2033-06-15"),
            removeFromTrip: true,
            note: "ZZ customer asked",
          })
          .pipe(asRoles(["sales"]));
        expect(off.lines[0]).toMatchObject({ dueOn: "2033-06-15", plannedTrip: null });
        expect(off.amendments[0]!.note).toBe(`ZZ customer asked · Taken off RT-${trip.tripNo}`);
        expect((yield* rpc.getTrip({ tripNo: trip.tripNo })).lines).toEqual([]);
        // Off the trip it is back to unplanned on the board, not left on the trip's day.
        const places = yield* sql`
              SELECT 1 FROM delivery_board_places WHERE sales_order_line_id = ${line.id}
            `;
        expect(places).toEqual([]);

        // With no trip to leave, asking changes nothing more.
        const again = yield* rpc.amendOrderLine({
          lineId: line.id,
          dueOn: day("2033-06-22"),
          removeFromTrip: true,
        });
        expect(again.amendments[0]!.note).toBe("");
      },
    );

    it.rolledBack("leaves a line on a trip that has left", function* () {
      const date = testWednesday();
      const { line } = yield* orderLine(day("2033-07-06"));
      const trip = yield* plannedTrip(date);
      yield* rpc.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [line.id] });
      yield* sql`
            UPDATE trips SET status = 'dispatched', dispatched_at = now()
            WHERE trip_no = ${trip.tripNo}
          `;
      const out = { tripNo: trip.tripNo, tripDate: date, status: "dispatched" };

      const preview = yield* rpc.previewOrderLineAmendment({
        lineId: line.id,
        dueOn: day("2033-07-13"),
      });
      expect(preview.plannedTrip).toEqual(out);
      const amended = yield* rpc.amendOrderLine({
        lineId: line.id,
        dueOn: day("2033-07-13"),
        removeFromTrip: true,
      });
      expect(amended.lines[0]).toMatchObject({ dueOn: "2033-07-13", plannedTrip: out });
      expect(amended.amendments[0]!.note).toBe("");
      expect((yield* rpc.getTrip({ tripNo: trip.tripNo })).lines).toHaveLength(1);
    });
  },
);
