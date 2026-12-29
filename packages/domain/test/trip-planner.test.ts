import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  minutesOfDay,
  orderStops,
  type PlanStop,
  planTrips,
  timeOfDay,
  tripTimeline,
} from "../src/TripPlanner.ts";

const plant = { lat: 49, lng: -122 };
const timing = { plant, averageKmh: 60, roadFactor: 1, stopMinutes: 10, reloadMinutes: 20 };
/** About 11 km per 0.1° of latitude. */
const stop = (id: number, lat: number, lng = -122, extra: Partial<PlanStop> = {}): PlanStop => ({
  id,
  location: { lat, lng },
  spots: 1,
  weightLb: 100,
  window: null,
  ...extra,
});

describe("trip times", () => {
  it("converts times of day", () => {
    expect(minutesOfDay("07:30")).toBe(450);
    expect(timeOfDay(450)).toBe("07:30");
    expect(timeOfDay(1439.6)).toBe("00:00");
  });

  it("drives out and back, waiting for a window and counting lateness", () => {
    const tl = tripTimeline(
      [
        stop(1, 49.1, -122, { window: [9 * 60, 10 * 60] }),
        stop(2, 49.2, -122, { window: [0, 8 * 60] }),
      ],
      8 * 60,
      timing,
    );
    // 11 km at 60 km/h: there at 08:11, then waits for 09:00.
    expect(tl.stops[0]).toMatchObject({ id: 1, arriveMin: 540, waitMin: 49, lateMin: 0 });
    expect(tl.stops[1]!.lateMin).toBeGreaterThan(60);
    expect(tl.totalKm).toBeCloseTo(44.5, 0);
    expect(tl.missing).toEqual([]);
  });

  it("leaves a stop with no location off the clock", () => {
    const tl = tripTimeline([{ ...stop(1, 0), location: null }], 450, timing);
    expect(tl).toMatchObject({ totalKm: 0, endMin: 450, missing: [1] });
    expect(tl.stops[0]!.arriveMin).toBeNull();
  });
});

describe("orderStops", () => {
  it("drives the nearest first, with morning stops before the rest", () => {
    const far = stop(1, 49.3);
    const near = stop(2, 49.1);
    const mid = stop(3, 49.2);
    expect(orderStops([far, near, mid], 450, timing).map((s) => s.id)).toEqual([2, 3, 1]);
    const morningFar = { ...far, window: [0, 12 * 60] as const };
    expect(orderStops([near, morningFar, mid], 450, timing)[0]!.id).toBe(1);
  });

  it("puts stops with no location last", () => {
    const lost = { ...stop(9, 0), location: null };
    expect(orderStops([lost, stop(1, 49.2), stop(2, 49.1)], 450, timing).map((s) => s.id)).toEqual([
      2, 1, 9,
    ]);
  });
});

describe("planTrips", () => {
  const truck = { code: "ZZT", floorSpots: 4, maxWeightLb: 1000 };

  it("packs into the fewest trips by spots and weight", () => {
    const stops = [
      stop(1, 49.1, -122, { spots: 3 }),
      stop(2, 49.1, -121.9, { spots: 2 }),
      stop(3, 49.1, -121.8, { spots: 1 }),
      stop(4, 49.1, -121.7, { spots: 2 }),
    ];
    const plan = planTrips({ stops, trucks: [truck], timing, startMin: 450 });
    expect(plan.trips).toHaveLength(2);
    for (const trip of plan.trips) {
      const spots = trip.stopIds.reduce((n, id) => n + stops.find((s) => s.id === id)!.spots, 0);
      expect(spots).toBeLessThanOrEqual(4);
    }
    // One truck: the second trip leaves when the first is back and reloaded.
    expect(plan.trips[1]!.startMin).toBe(plan.trips[0]!.timeline.endMin + 20);

    const heavy = planTrips({
      stops: [stop(1, 49.1, -122, { weightLb: 700 }), stop(2, 49.1, -121.9, { weightLb: 700 })],
      trucks: [truck],
      timing,
      startMin: 450,
    });
    expect(heavy.trips).toHaveLength(2);
  });

  it("puts morning stops on the first trips", () => {
    const stops = [
      stop(1, 49.1, -122, { spots: 4 }),
      stop(2, 48.9, -122, { spots: 4, window: [0, 11 * 60] }),
    ];
    const plan = planTrips({ stops, trucks: [truck], timing, startMin: 450 });
    expect(plan.trips.map((t) => t.stopIds)).toEqual([[2], [1]]);
  });

  it("shares the day between trucks and starts a busy one when it is back", () => {
    const other = { code: "ZZU", floorSpots: 4, maxWeightLb: 1000 };
    const stops = [stop(1, 49.1, -122, { spots: 4 }), stop(2, 48.9, -122, { spots: 4 })];
    const plan = planTrips({
      stops,
      trucks: [truck, other],
      timing,
      startMin: 450,
      freeAt: { ZZU: 600 },
    });
    expect(plan.trips.map((t) => [t.truckCode, t.startMin])).toEqual([
      ["ZZT", 450],
      ["ZZU", 600],
    ]);
  });

  describe("with trucks of different sizes", () => {
    const big = { code: "ZZA", floorSpots: 12, maxWeightLb: 20_000 };
    const small = { code: "ZZB", floorSpots: 6, maxWeightLb: 8000 };
    const load = (id: number, lat: number, spots: number, extra: Partial<PlanStop> = {}) =>
      stop(id, lat, -122, { spots, weightLb: spots * 900, ...extra });
    /** Each planned trip as its truck and stops. */
    const planned = (stops: ReadonlyArray<PlanStop>, trucks = [big, small]) =>
      planTrips({ stops, trucks, timing, startMin: 450 }).trips.map((t) => [
        t.truckCode,
        t.stopIds,
      ]);

    it("keeps the big load on the big truck when the small one is for the morning", () => {
      const stops = [load(1, 49.2, 10), load(2, 48.9, 5, { window: [0, 12 * 60] })];
      expect(planned(stops)).toEqual([
        ["ZZB", [2]],
        ["ZZA", [1]],
      ]);
    });

    it("sends the big truck out twice rather than overload the small one", () => {
      expect(planned([load(1, 49.2, 10), load(2, 48.9, 10)]).map(([code]) => code)).toEqual([
        "ZZA",
        "ZZA",
      ]);
    });

    it("uses the big truck when the small one is listed first", () => {
      expect(planned([load(1, 49.2, 10)], [small, big])).toEqual([["ZZA", [1]]]);
    });
  });

  it("never overloads a truck, and plans every stop once or says why not", async () => {
    const between = (minimum: number, maximum: number) =>
      Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum, maximum })));
    const day = Arbitrary.schema(
      Schema.Struct({
        stops: Schema.Array(
          Schema.Struct({
            // Tenths of a degree from the plant; null is not on the map.
            north: Schema.NullOr(between(-9, 9)),
            east: between(-9, 9),
            spots: between(1, 14),
            weightLb: between(0, 14_000),
            window: Schema.Literals(["am", "pm", "any"]),
          }),
        ).pipe(Schema.check(Schema.isMaxLength(12))),
        trucks: Schema.Array(
          Schema.Struct({ floorSpots: between(1, 12), maxWeightLb: between(1000, 12_000) }),
        ).pipe(Schema.check(Schema.isMaxLength(4))),
      }),
    );
    const windows = { am: [0, 720], pm: [720, 1440], any: null } as const;
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(day, (made) => {
        const stops = made.stops.map(
          (s, id): PlanStop => ({
            id,
            location: s.north === null ? null : { lat: 49 + s.north / 10, lng: -122 + s.east / 10 },
            spots: s.spots,
            weightLb: s.weightLb,
            window: windows[s.window],
          }),
        );
        const trucks = made.trucks.map((t, i) => ({ ...t, code: `ZZ${i}` }));
        const plan = planTrips({ stops, trucks, timing, startMin: 450 });
        const within = plan.trips.every((trip) => {
          const on = trucks.find((t) => t.code === trip.truckCode)!;
          const sum = (of: "spots" | "weightLb") =>
            trip.stopIds.reduce((n, id) => n + stops[id]![of], 0);
          return sum("spots") <= on.floorSpots && sum("weightLb") <= on.maxWeightLb;
        });
        const accounted = [
          ...plan.trips.flatMap((t) => t.stopIds),
          ...plan.notPlanned.map((s) => s.id),
        ].sort((a, b) => a - b);
        return within && accounted.join() === stops.map((s) => s.id).join();
      }),
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
  });

  it("leaves out stops with no location or too big for any truck", () => {
    const plan = planTrips({
      stops: [{ ...stop(1, 0), location: null }, stop(2, 49.1, -122, { spots: 9 }), stop(3, 49.1)],
      trucks: [truck],
      timing,
      startMin: 450,
    });
    expect(plan.notPlanned).toEqual([
      { id: 1, reason: "no_location" },
      { id: 2, reason: "too_big" },
    ]);
    expect(plan.trips.map((t) => t.stopIds)).toEqual([[3]]);
  });
});
