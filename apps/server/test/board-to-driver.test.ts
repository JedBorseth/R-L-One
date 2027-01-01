import { expect, layer } from "@effect/vitest";
import {
  BLIND_TAG_NEEDS_ADDRESS,
  DeliveryBoardRpcs,
  DespatchRpcs,
  type IsoDate,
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
import { DeliveryBoardHandlers } from "../src/transport/deliveryBoardHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { fixtures, orderEntry, rolledBack, testLayer, zz } from "./support.ts";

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
    const sql = yield* SqlClient.SqlClient;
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
  const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
  return yield* setup.saveTruck({
    code: zz("T"),
    name: "ZZ Truck",
    floorSpots: 10,
    maxWeightLb: 10_000,
  });
}).pipe(Effect.orDie);

/** Tags of this test's own: one that ships blind, one for the morning, one that only says so. */
const tags = Effect.gen(function* () {
  const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
  const blind = yield* board.saveDeliveryTag({ name: zz("Blind"), colour: "grey", blind: true });
  const morning = yield* board.saveDeliveryTag({
    name: zz("Early"),
    colour: "blue",
    deliveryWindow: "am",
  });
  const rush = yield* board.saveDeliveryTag({ name: zz("Rush"), colour: "red" });
  return { blind, morning, rush };
}).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(DeliveryBoardHandlers, DespatchHandlers, TripHandlers, TransportSetupHandlers),
  ),
)("from the delivery board to the driver", (it) => {
  it.effect("ships a delivery tagged blind on a blind BOL, with its morning window", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const { blind, morning, rush } = yield* tags;
        const order = yield* orderLine("ZZ Consignee");
        const lorry = yield* truck;
        const trip = yield* trips.createTrip({ tripDate: DAY, truckCode: lorry.code });
        yield* trips.planOrderLines({
          tripNo: trip.tripNo,
          salesOrderLineIds: [order.key.salesOrderLineId],
        });
        yield* board.setDeliveryCardTags({
          ...order.key,
          add: [blind.tagId, morning.tagId, rush.tagId],
          remove: [],
        });

        // Planned, before its BOL: the printed trip has it already.
        const [planned] = (yield* trips.getTrip({ tripNo: trip.tripNo })).lines;
        expect(planned).toMatchObject({ deliveryWindow: "am", appointment: null });
        expect(planned!.tags).toEqual([blind.name, rush.name]);

        // Ship says nothing of blind or of the time: both come from the board.
        const made = yield* despatches.createDespatch({ ...order.payload, tripNo: trip.tripNo });
        expect(made).toMatchObject({ blind: true, deliveryWindow: "am" });
        const [stop] = (yield* trips.getTrip({ tripNo: trip.tripNo })).stops;
        expect(stop).toMatchObject({ despatchNo: made.despatchNo, deliveryWindow: "am" });
        expect(stop!.tags).toEqual([blind.name, rush.name]);
      }),
    ),
  );

  it.effect("carries an appointment onto the BOL and the trip", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const order = yield* orderLine("ZZ Consignee");
        const lorry = yield* truck;
        const appointment = { from: "13:00", to: "15:00", note: "dock 4" };
        yield* board.setDeliveryCardAppointment({ ...order.key, appointment });
        const made = yield* despatches.createDespatch(order.payload);
        expect(made).toMatchObject({ blind: false, deliveryWindow: "13:00-15:00", appointment });
        const trip = yield* trips.createTrip({
          tripDate: DAY,
          truckCode: lorry.code,
          despatchNos: [made.despatchNo],
        });
        expect(trip.stops[0]).toMatchObject({ deliveryWindow: "13:00-15:00", appointment });

        // Another window given to the BOL by hand replaces the appointment.
        const changed = yield* despatches.setDespatchDelivery({
          despatchNo: made.despatchNo,
          deliveryMethod: made.deliveryMethod,
          deliveryWindow: "am",
          freightTerms: made.freightTerms,
          callAhead: made.callAhead,
          callAheadNote: made.callAheadNote,
        });
        expect(changed).toMatchObject({ deliveryWindow: "am", appointment: null });
      }),
    ),
  );

  it.effect("makes a printed draft blind when its delivery is tagged afterwards", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const { blind } = yield* tags;
        const order = yield* orderLine("ZZ Consignee");
        const { deliveryMethod: _, ...payload } = order.payload;
        const draft = yield* despatches.createDraftDespatch(payload);
        expect(draft.blind).toBe(false);
        yield* board.setDeliveryCardTags({ ...order.key, add: [blind.tagId], remove: [] });
        expect((yield* despatches.getDraftDespatch({ draftNo: draft.draftNo })).blind).toBe(true);
        const made = yield* despatches.confirmDraftDespatch({ draftNo: draft.draftNo });
        expect(made.blind).toBe(true);
      }),
    ),
  );

  it.effect("refuses a BOL under our name for a delivery tagged blind to an unnamed address", () =>
    rolledBack(
      Effect.gen(function* () {
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const { blind } = yield* tags;
        const order = yield* orderLine("");
        yield* board.setDeliveryCardTags({ ...order.key, add: [blind.tagId], remove: [] });
        const { deliveryMethod: _, ...draft } = order.payload;
        for (const refused of [
          yield* despatches.createDespatch(order.payload).pipe(Effect.flip),
          yield* despatches.createDraftDespatch(draft).pipe(Effect.flip),
        ])
          expect(refused).toMatchObject({
            _tag: "ValidationFailed",
            message: BLIND_TAG_NEEDS_ADDRESS,
          });
      }),
    ),
  );

  it.effect("keeps a shipped BOL off its trip in sight, and puts it on another", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const board = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const trips = yield* RpcTest.makeClient(TripRpcs);
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const order = yield* orderLine("ZZ Consignee");
        const lorry = yield* truck;
        const { despatchNo } = yield* despatches.createDespatch(order.payload);
        const invoice = sql`
          SELECT i.*, i.xmin::text AS version
          FROM invoices i WHERE i.despatch_no = ${despatchNo}
        `;
        const before = yield* invoice;
        const first = yield* trips.createTrip({
          tripDate: NEXT,
          truckCode: lorry.code,
          despatchNos: [despatchNo],
        });
        const second = yield* trips.createTrip({ tripDate: NEXT, truckCode: lorry.code });
        const waiting = (date: IsoDate) =>
          Effect.map(trips.getTripBoard({ date }), (b) =>
            b.waiting
              .filter((s) => s.despatchNo === despatchNo)
              .map((s) => ({ offTripNo: s.offTripNo })),
          );
        const offTrip = Effect.map(board.deliveryBoard({ weekOf: DAY }), (b) =>
          b.offTrip.filter((o) => o.despatchNo === despatchNo),
        );

        // Straight to the other trip.
        yield* trips.moveTripStop({ despatchNo, tripNo: second.tripNo });
        expect((yield* trips.getTrip({ tripNo: first.tripNo })).stops).toEqual([]);
        expect(
          (yield* trips.getTrip({ tripNo: second.tripNo })).stops.map((s) => s.despatchNo),
        ).toEqual([despatchNo]);
        expect(yield* offTrip).toEqual([]);

        // Taken off: it waits on its ship date, the trip's day and every day after.
        yield* trips.setTripStops({ tripNo: second.tripNo, stops: [], seen: [despatchNo] });
        for (const date of [DAY, NEXT, "2091-04-01" as IsoDate])
          expect(yield* waiting(date)).toEqual([{ offTripNo: second.tripNo }]);
        expect(yield* offTrip).toMatchObject([{ tripNo: second.tripNo, tripDate: NEXT }]);

        // Off a trip that is then deleted: the same.
        yield* trips.moveTripStop({ despatchNo, tripNo: first.tripNo });
        expect(yield* waiting(DAY)).toEqual([]);
        yield* trips.deleteTrip({ tripNo: first.tripNo });
        expect(yield* waiting(DAY)).toEqual([{ offTripNo: first.tripNo }]);

        // Its signed copy is on file, so it got there: it waits for no trip, not even on its day.
        const onFile = (is: boolean) =>
          despatches.setProofOnFile({ despatchNos: [despatchNo], onFile: is });
        yield* onFile(true);
        for (const date of [DAY, NEXT]) expect(yield* waiting(date)).toEqual([]);
        expect(yield* offTrip).toEqual([]);
        yield* onFile(false);
        expect(yield* waiting(DAY)).toEqual([{ offTripNo: first.tripNo }]);

        // Back on a trip, and its invoice was never touched.
        yield* trips.moveTripStop({ despatchNo, tripNo: second.tripNo });
        expect(yield* offTrip).toEqual([]);
        expect(yield* invoice).toEqual(before);
        expect((yield* despatches.getDespatch({ despatchNo })).despatchDate).toBe(DAY);

        // A trip that has left keeps its stops.
        yield* trips.setTripStatus({ tripNo: second.tripNo, status: "dispatched" });
        expect(
          (yield* trips.moveTripStop({ despatchNo, tripNo: null }).pipe(Effect.flip))._tag,
        ).toBe("InvalidState");
      }),
    ),
  );
});
