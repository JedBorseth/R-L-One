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
