import { expect } from "@effect/vitest";
import { BLIND_TAG_NEEDS_ADDRESS, type IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { DeliveryBoardHandlers } from "../src/transport/deliveryBoardHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { fixtures, layer, orderEntry, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * What the delivery board says of a delivery reaches the BOL, the trip and the driver, however
 * the BOL is made; and a BOL taken off its trip after it shipped stays in sight
 * (docs/transport.md, "From the board to the driver" and "Shipped, not on a trip").
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const DAY = "2091-03-05" as IsoDate;
const NEXT = "2091-03-06" as IsoDate;

/** An order line for 10 with 10 in stock, going to a delivery address named `addressName`. */
const orderLine = (addressName: string) =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const [address] = yield* sql`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city)
      VALUES (${customerCode}, 1, ${addressName}, ${["1 ZZ Road"]}, 'Testville')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id,
                                created_by)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1', ${address!.id}, ${yield* orderEntry})
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 10, 1, 'EAC', 0.5, ${DAY}::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 10,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: null,
    });
    return {
      customerCode,
      addressId: address!.id,
      key: { salesOrderLineId: line!.id, callOffSeq: null },
      payload: {
        customerCode,
        deliveryAddressId: address!.id,
        despatchDate: DAY,
        deliveryMethod: "own_truck" as const,
        lines: [{ salesOrderLineId: line!.id, quantity: 10 }],
      },
    };
  }).pipe(Effect.orDie);

const truck = Effect.gen(function* () {
  return yield* rpc.saveTruck({
    code: zz("T"),
    name: "ZZ Truck",
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
}).pipe(Effect.orDie);

/** Tags of this test's own: one that ships blind, one for the morning, one that only says so. */
const tags = Effect.gen(function* () {
  const blind = yield* rpc.saveDeliveryTag({ name: zz("Blind"), colour: "grey", blind: true });
  const morning = yield* rpc.saveDeliveryTag({
    name: zz("Early"),
    colour: "blue",
    deliveryWindow: "am",
  });
  const rush = yield* rpc.saveDeliveryTag({ name: zz("Rush"), colour: "red" });
  return { blind, morning, rush };
}).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(DeliveryBoardHandlers, DespatchHandlers, TripHandlers, TransportSetupHandlers),
  ),
)("from the delivery board to the driver", (it) => {
  it.rolledBack(
    "ships a delivery tagged blind on a blind BOL, with its morning window",
    function* () {
      const { blind, morning, rush } = yield* tags;
      const order = yield* orderLine("ZZ Consignee");
      const lorry = yield* truck;
      const trip = yield* rpc.createTrip({ tripDate: DAY, truckCode: lorry.code });
      yield* rpc.planOrderLines({
        tripNo: trip.tripNo,
        salesOrderLineIds: [order.key.salesOrderLineId],
      });
      yield* rpc.setDeliveryCardTags({
        ...order.key,
        add: [blind.tagId, morning.tagId, rush.tagId],
        remove: [],
      });

      // Planned, before its BOL: the printed trip has it already.
      const [planned] = (yield* rpc.getTrip({ tripNo: trip.tripNo })).lines;
      expect(planned).toMatchObject({ deliveryWindow: "am", appointment: null });
      expect(planned!.tags).toEqual([blind.name, rush.name]);

      // Ship says nothing of blind or of the time: both come from the board.
      const made = yield* rpc.createDespatch({ ...order.payload, tripNo: trip.tripNo });
      expect(made).toMatchObject({ blind: true, deliveryWindow: "am" });
      const [stop] = (yield* rpc.getTrip({ tripNo: trip.tripNo })).stops;
      expect(stop).toMatchObject({ despatchNo: made.despatchNo, deliveryWindow: "am" });
      expect(stop!.tags).toEqual([blind.name, rush.name]);
    },
  );

  it.rolledBack("carries an appointment onto the BOL and the trip", function* () {
    const order = yield* orderLine("ZZ Consignee");
    const lorry = yield* truck;
    const appointment = { from: "13:00", to: "15:00", note: "dock 4" };
    yield* rpc.setDeliveryCardAppointment({ ...order.key, appointment });
    const made = yield* rpc.createDespatch(order.payload);
    expect(made).toMatchObject({ blind: false, deliveryWindow: "13:00-15:00", appointment });
    const trip = yield* rpc.createTrip({
      tripDate: DAY,
      truckCode: lorry.code,
      despatchNos: [made.despatchNo],
    });
    expect(trip.stops[0]).toMatchObject({ deliveryWindow: "13:00-15:00", appointment });

    // Another window given to the BOL by hand replaces the appointment.
    const changed = yield* rpc.setDespatchDelivery({
      despatchNo: made.despatchNo,
      deliveryMethod: made.deliveryMethod,
      deliveryWindow: "am",
      freightTerms: made.freightTerms,
      callAhead: made.callAhead,
      callAheadNote: made.callAheadNote,
    });
    expect(changed).toMatchObject({ deliveryWindow: "am", appointment: null });
  });

  it.rolledBack("makes a printed draft blind when its delivery is tagged afterwards", function* () {
    const { blind } = yield* tags;
    const order = yield* orderLine("ZZ Consignee");
    const { deliveryMethod: _, ...payload } = order.payload;
    const draft = yield* rpc.createDraftDespatch(payload);
    expect(draft.blind).toBe(false);
    yield* rpc.setDeliveryCardTags({ ...order.key, add: [blind.tagId], remove: [] });
    expect((yield* rpc.getDraftDespatch({ draftNo: draft.draftNo })).blind).toBe(true);
    const made = yield* rpc.confirmDraftDespatch({ draftNo: draft.draftNo });
    expect(made.blind).toBe(true);
  });

  it.rolledBack(
    "refuses a BOL under our name for a delivery tagged blind to an unnamed address",
    function* () {
      const { blind } = yield* tags;
      const order = yield* orderLine("");
      yield* rpc.setDeliveryCardTags({ ...order.key, add: [blind.tagId], remove: [] });
      const { deliveryMethod: _, ...draft } = order.payload;
      for (const refused of [
        yield* rpc.createDespatch(order.payload).pipe(Effect.flip),
        yield* rpc.createDraftDespatch(draft).pipe(Effect.flip),
      ])
        expect(refused).toMatchObject({
          _tag: "ValidationFailed",
          message: BLIND_TAG_NEEDS_ADDRESS,
        });
    },
  );

  it.rolledBack("keeps a shipped BOL off its trip in sight, and puts it on another", function* () {
    const order = yield* orderLine("ZZ Consignee");
    const lorry = yield* truck;
    const { despatchNo } = yield* rpc.createDespatch(order.payload);
    const invoice = sql`
          SELECT i.*, i.xmin::text AS version
          FROM invoices i WHERE i.despatch_no = ${despatchNo}
        `;
    const before = yield* invoice;
    const first = yield* rpc.createTrip({
      tripDate: NEXT,
      truckCode: lorry.code,
      despatchNos: [despatchNo],
    });
    const second = yield* rpc.createTrip({ tripDate: NEXT, truckCode: lorry.code });
    const waiting = (date: IsoDate) =>
      Effect.map(rpc.getTripBoard({ date }), (b) =>
        b.waiting
          .filter((s) => s.despatchNo === despatchNo)
          .map((s) => ({ offTripNo: s.offTripNo })),
      );
    const offTrip = Effect.map(rpc.deliveryBoard({ weekOf: DAY }), (b) =>
      b.offTrip.filter((o) => o.despatchNo === despatchNo),
    );

    // Straight to the other trip.
    yield* rpc.moveTripStop({ despatchNo, tripNo: second.tripNo });
    expect((yield* rpc.getTrip({ tripNo: first.tripNo })).stops).toEqual([]);
    expect((yield* rpc.getTrip({ tripNo: second.tripNo })).stops.map((s) => s.despatchNo)).toEqual([
      despatchNo,
    ]);
    expect(yield* offTrip).toEqual([]);

    // Taken off: it waits on its ship date, the trip's day and every day after.
    yield* rpc.setTripStops({ tripNo: second.tripNo, stops: [], seen: [despatchNo] });
    for (const date of [DAY, NEXT, "2091-04-01" as IsoDate])
      expect(yield* waiting(date)).toEqual([{ offTripNo: second.tripNo }]);
    expect(yield* offTrip).toMatchObject([{ tripNo: second.tripNo, tripDate: NEXT }]);

    // Off a trip that is then deleted: the same.
    yield* rpc.moveTripStop({ despatchNo, tripNo: first.tripNo });
    expect(yield* waiting(DAY)).toEqual([]);
    yield* rpc.deleteTrip({ tripNo: first.tripNo });
    expect(yield* waiting(DAY)).toEqual([{ offTripNo: first.tripNo }]);

    // Its signed copy is on file, so it got there: it waits for no trip, not even on its day.
    const onFile = (is: boolean) => rpc.setProofOnFile({ despatchNos: [despatchNo], onFile: is });
    yield* onFile(true);
    for (const date of [DAY, NEXT]) expect(yield* waiting(date)).toEqual([]);
    expect(yield* offTrip).toEqual([]);
    yield* onFile(false);
    expect(yield* waiting(DAY)).toEqual([{ offTripNo: first.tripNo }]);

    // Back on a trip, and its invoice was never touched.
    yield* rpc.moveTripStop({ despatchNo, tripNo: second.tripNo });
    expect(yield* offTrip).toEqual([]);
    expect(yield* invoice).toEqual(before);
    expect((yield* rpc.getDespatch({ despatchNo })).despatchDate).toBe(DAY);

    // A trip that has left keeps its stops.
    yield* rpc.setTripStatus({ tripNo: second.tripNo, status: "dispatched" });
    yield* rpc.moveTripStop({ despatchNo, tripNo: null }).pipe(refusedAs("InvalidState"));
  });
});
