import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { describe, it as plain, vi } from "vitest";
import { happenedAt } from "../src/transport/DriverService.ts";
import { backTimes } from "../src/transport/tripTimes.ts";
import { rolledBack, rpc, suite, takeNumbers } from "./support.ts";
import {
  customerAt,
  newTrip,
  newTruck,
  notDelivered,
  shipPallets,
  signedFor,
} from "./transport-records.ts";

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

/** Runs a test that is undone after it, starting half an hour or so before the plant's midnight. */
const overMidnight = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  takeNumbers.pipe(
    Effect.andThen(clockAt(BEFORE)),
    Effect.andThen(test),
    Effect.ensuring(
      Effect.sync(() => {
        vi.useRealTimers();
      }),
    ),
    rolledBack,
  );

/** One pallet of a new customer's, shipped on our own truck on the last day of the year. */
const shipped = customerAt(null).pipe(Effect.flatMap((to) => shipPallets(to, EVE)));

suite("trips over midnight and the year end", (it) => {
  it.within(overMidnight)(
    "keeps a trip still out on the driver's phone, and what is left in sight",
    function* () {
      const lorry = yield* newTruck();
      const first = yield* shipped;
      const second = yield* shipped;
      yield* shipped;
      const { tripNo } = yield* newTrip(EVE, lorry, [first, second]);
      const notGone = yield* newTrip(EVE, lorry, [yield* shipped], { departAt: "06:00" });
      const empty = yield* newTrip(EVE, lorry);
      yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
      const driverCode = lorry.usualDriverCode!;
      const today = rpc.getDriverDay({ driverCode });
      const numbers = (day: { readonly trips: ReadonlyArray<{ readonly tripNo: number }> }) =>
        day.trips.map((t) => t.tripNo);
      const leftOf = (left: ReadonlyArray<{ readonly date: string }>) =>
        left.filter((l) => l.date === EVE);

      const eve = yield* today;
      expect(eve.date).toBe(EVE);
      // What is on the road first, though it was planned after the other.
      expect(numbers(eve)[0]).toBe(tripNo);
      expect(numbers(eve).toSorted()).toEqual([tripNo, notGone.tripNo, empty.tripNo]);
      expect(leftOf((yield* rpc.getTripBoard({ date: EVE })).left)).toEqual([]);

      yield* clockAt(AFTER);
      const after = yield* today;
      expect(after.date).toBe(NEW_YEAR);
      // The one that never left is still to do; the one with nothing on it never will be.
      expect(numbers(after)).toEqual([tripNo, notGone.tripNo]);
      expect(after.trips[0]!.tripDate).toBe(EVE);
      // A phone page from before the change asks for the day by name.
      const byName = yield* rpc.getDriverDay({ driverCode, date: NEW_YEAR });
      expect(numbers(byName)).toEqual([tripNo, notGone.tripNo]);
      const left = [{ date: EVE, loads: 1, tripsOut: 1, tripsNotStarted: 1 }];
      expect(leftOf((yield* rpc.getTripBoard({ date: NEW_YEAR })).left)).toEqual(left);
      expect(leftOf((yield* rpc.deliveryBoard({ weekOf: NEW_YEAR })).left)).toEqual(left);
      // The day itself lists them: it has nothing to point back to.
      expect((yield* rpc.getTripBoard({ date: EVE })).left).toEqual([]);

      // A phone two hours slow: the record says when it was by the plant's clock.
      const phone = AFTER.getTime() - 2 * 3_600_000;
      const sentAt = new Date(phone);
      // It waited ten minutes for a signal.
      const capturedAt = new Date(phone - 10 * 60_000);
      const signed = yield* rpc.recordDelivery({
        ...signedFor({ tripNo, despatchNo: first }, { capturedAt }),
        sentAt,
      });
      expect(signed.stops[0]!.delivery!.capturedAt).toEqual(
        new Date(AFTER.getTime() - 10 * 60_000),
      );
      const done = yield* rpc.recordNotDelivered({
        ...notDelivered({ tripNo, despatchNo: second }, { capturedAt: sentAt }),
        sentAt,
      });
      expect(done.status).toBe("done");
      expect(done.stops[1]!.delivery!.capturedAt).toEqual(AFTER);
      // Done just now, it stays while the driver may put right what they recorded.
      expect(numbers(yield* today).toSorted()).toEqual([tripNo, notGone.tripNo]);
      // The load that came back waits today, so only the one never on a trip is left.
      expect(leftOf((yield* rpc.getTripBoard({ date: NEW_YEAR })).left)).toEqual([
        { date: EVE, loads: 1, tripsOut: 0, tripsNotStarted: 1 },
      ]);
      // The office gives it to someone else: it is no longer this driver's.
      yield* rpc.updateTrip({ tripNo: notGone.tripNo, driverCode: null });
      expect(numbers(yield* today)).toEqual([tripNo]);
    },
  );

  it.within(overMidnight)(
    "sends what a truck broken down after midnight has left on a trip of today",
    function* () {
      const { tripNo } = yield* newTrip(EVE, yield* newTruck(), [yield* shipped]);
      const spare = yield* newTruck();
      yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
      yield* clockAt(AFTER);
      const rest = yield* rpc.moveRestOfTrip({
        tripNo,
        to: { truckCode: spare.code, driverCode: null, departAt: null },
        reason: "Truck broke down",
      });
      expect(rest.tripDate).toBe(NEW_YEAR);
    },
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
