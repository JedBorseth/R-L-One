import { expect, layer } from "@effect/vitest";
import {
  DeliveryBoardRpcs,
  DespatchRpcs,
  DriverRpcs,
  type IsoDate,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it as plain, vi } from "vitest";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { happenedAt } from "../src/transport/DriverService.ts";
import { DeliveryBoardHandlers } from "../src/transport/deliveryBoardHandlers.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { backTimes } from "../src/transport/tripTimes.ts";
import { fixtures, orderEntry, rolledBack, takeNumbers, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

// A year end no other test uses, far enough on that nothing else of it is on a board.
const EVE = "2037-12-31" as IsoDate;
const NEW_YEAR = "2038-01-01" as IsoDate;
/** The plant is 7 or 8 hours behind UTC: before its midnight and after it, either way. */
const BEFORE = new Date("2038-01-01T06:30:00Z");
const AFTER = new Date("2038-01-01T08:30:00Z");

const clockAt = (at: Date) =>
  Effect.sync(() => {
    vi.useFakeTimers({ now: at, toFake: ["Date"] });
  });
const clockBack = Effect.sync(() => {
  vi.useRealTimers();
});

/** One pallet of a new customer's, shipped on our own truck on `date`. */
const shipped = (date: IsoDate) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, created_by)
      VALUES (${orderNo}, ${customerCode}, ${yield* orderEntry})
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 10, 1, 'EAC', 0.5, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const palletId = yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 10,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: null,
    });
    const client = yield* RpcTest.makeClient(DespatchRpcs);
    const made = yield* client.createDespatch({
      customerCode,
      despatchDate: date,
      deliveryMethod: "own_truck",
      lines: [{ salesOrderLineId: line!.id, quantity: 10, pallets: [{ palletId, quantity: 10 }] }],
    });
    return made.despatchNo;
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      TripHandlers,
      TransportSetupHandlers,
      DespatchHandlers,
      DriverHandlers,
      DeliveryBoardHandlers,
    ),
  ),
)("trips over midnight and the year end", (it) => {
  it.effect("keeps a trip still out on the driver's phone, and what is left in sight", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const delivery = yield* RpcTest.makeClient(DeliveryBoardRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        yield* clockAt(BEFORE);
        const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
        const lorry = yield* setup.saveTruck({
          code: zz("T"),
          name: "ZZ Truck",
          floorSpots: 10,
          maxWeightLb: 5000,
          usualDriverCode: driver.code,
        });
        const first = yield* shipped(EVE);
        const second = yield* shipped(EVE);
        yield* shipped(EVE);
        const trip = yield* rpc.createTrip({
          tripDate: EVE,
          truckCode: lorry.code,
          despatchNos: [first, second],
        });
        const notGone = yield* rpc.createTrip({
          tripDate: EVE,
          truckCode: lorry.code,
          departAt: "06:00",
          despatchNos: [yield* shipped(EVE)],
        });
        const empty = yield* rpc.createTrip({ tripDate: EVE, truckCode: lorry.code });
        yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
        const today = drive.getDriverDay({ driverCode: driver.code });
        const numbers = (day: { readonly trips: ReadonlyArray<{ readonly tripNo: number }> }) =>
          day.trips.map((t) => t.tripNo);
        const leftOf = (left: ReadonlyArray<{ readonly date: string }>) =>
          left.filter((l) => l.date === EVE);

        const eve = yield* today;
        expect(eve.date).toBe(EVE);
        // What is on the road first, though it was planned after the other.
        expect(numbers(eve)[0]).toBe(trip.tripNo);
        expect(numbers(eve).toSorted()).toEqual([trip.tripNo, notGone.tripNo, empty.tripNo]);
        expect(leftOf((yield* rpc.getTripBoard({ date: EVE })).left)).toEqual([]);

        yield* clockAt(AFTER);
        const after = yield* today;
        expect(after.date).toBe(NEW_YEAR);
        // The one that never left is still to do; the one with nothing on it never will be.
        expect(numbers(after)).toEqual([trip.tripNo, notGone.tripNo]);
        expect(after.trips[0]!.tripDate).toBe(EVE);
        // A phone page from before the change asks for the day by name.
        expect(
          numbers(yield* drive.getDriverDay({ driverCode: driver.code, date: NEW_YEAR })),
        ).toEqual([trip.tripNo, notGone.tripNo]);
        const left = [{ date: EVE, loads: 1, tripsOut: 1, tripsNotStarted: 1 }];
        expect(leftOf((yield* rpc.getTripBoard({ date: NEW_YEAR })).left)).toEqual(left);
        expect(leftOf((yield* delivery.deliveryBoard({ weekOf: NEW_YEAR })).left)).toEqual(left);
        // The day itself lists them: it has nothing to point back to.
        expect((yield* rpc.getTripBoard({ date: EVE })).left).toEqual([]);

        // A phone two hours slow: the record says when it was by the plant's clock.
        const phone = AFTER.getTime() - 2 * 3_600_000;
        const at = { tripNo: trip.tripNo, location: null, sentAt: new Date(phone) };
        const signed = yield* drive.recordDelivery({
          ...at,
          despatchNo: first,
          outcome: "delivered",
          receiverName: "ZZ Receiver",
          note: "",
          // It waited ten minutes for a signal.
          capturedAt: new Date(phone - 10 * 60_000),
          receipt: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]),
          idempotencyKey: zz("K"),
        });
        expect(signed.stops[0]!.delivery!.capturedAt).toEqual(
          new Date(AFTER.getTime() - 10 * 60_000),
        );
        const done = yield* drive.recordNotDelivered({
          ...at,
          despatchNo: second,
          reason: "Customer closed",
          capturedAt: new Date(phone),
          idempotencyKey: zz("K"),
        });
        expect(done.status).toBe("done");
        expect(done.stops[1]!.delivery!.capturedAt).toEqual(AFTER);
        // Done just now, it stays while the driver may put right what they recorded.
        expect(numbers(yield* today).toSorted()).toEqual([trip.tripNo, notGone.tripNo]);
        // The load that came back waits today, so only the one never on a trip is left.
        expect(leftOf((yield* rpc.getTripBoard({ date: NEW_YEAR })).left)).toEqual([
          { date: EVE, loads: 1, tripsOut: 0, tripsNotStarted: 1 },
        ]);
        // The office gives it to someone else: it is no longer this driver's.
        yield* rpc.updateTrip({ tripNo: notGone.tripNo, driverCode: null });
        expect(numbers(yield* today)).toEqual([trip.tripNo]);
      }).pipe(Effect.ensuring(clockBack)),
    ),
  );

  it.effect("sends what a truck broken down after midnight has left on a trip of today", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* takeNumbers;
        const rpc = yield* RpcTest.makeClient(TripRpcs);
        const drive = yield* RpcTest.makeClient(DriverRpcs);
        const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
        yield* clockAt(BEFORE);
        const lorry = { name: "ZZ Truck", floorSpots: 10, maxWeightLb: 5000 };
        const one = yield* setup.saveTruck({ ...lorry, code: zz("T") });
        const spare = yield* setup.saveTruck({ ...lorry, code: zz("T") });
        const despatchNo = yield* shipped(EVE);
        const trip = yield* rpc.createTrip({
          tripDate: EVE,
          truckCode: one.code,
          despatchNos: [despatchNo],
        });
        yield* rpc.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
        yield* clockAt(AFTER);
        const rest = yield* drive.moveRestOfTrip({
          tripNo: trip.tripNo,
          to: { truckCode: spare.code, driverCode: null, departAt: null },
          reason: "Truck broke down",
        });
        expect(rest.tripDate).toBe(NEW_YEAR);
      }).pipe(Effect.ensuring(clockBack)),
    ),
  );
});

describe("how late a trip is back", () => {
  const at = (h: number, m: number) => h * 60 + m;
  plain.each([
    // Back at 02:10 the next day, having left at 20:00.
    ["01:00", 70],
    ["00:30", 100],
    ["23:00", 190],
    ["03:00", 0],
  ])("due back by %s, it is %i minutes over", (dayEndsAt, over) => {
    expect(backTimes(at(26, 10), at(20, 0), { departAt: "20:00", dayEndsAt })).toEqual({
      backAt: "02:10",
      backNextDay: true,
      overMinutes: over,
    });
  });

  plain("counts from when it left for one that leaves after trucks are due back", () => {
    expect(
      backTimes(at(18, 0), at(17, 0), { departAt: "07:30", dayEndsAt: "16:30" }).overMinutes,
    ).toBe(60);
  });
});

describe("when a delivery happened", () => {
  const now = new Date("2038-01-01T08:30:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  plain("counts back from RL One's clock, whatever the phone's says", () => {
    // Right, two hours slow, a day fast; sent at once and after 25 minutes with no signal.
    for (const wrong of [0, 120, -1440])
      for (const waited of [0, 25])
        expect(happenedAt({ capturedAt: ago(wrong + waited), sentAt: ago(wrong) }, now)).toEqual(
          ago(waited),
        );
  });
  plain("is now for a phone whose clock was set back while it waited", () => {
    expect(happenedAt({ capturedAt: ago(0), sentAt: ago(60) }, now)).toEqual(now);
  });
  plain("takes an older page's word", () => {
    expect(happenedAt({ capturedAt: ago(45) }, now)).toEqual(ago(45));
  });
});
