import { type GeoPoint, straightKm } from "./Geo.ts";

/**
 * The trip clock and the load planner, ported from the reference app rl-erp
 * (docs/transport.md, "Trips"). Pure functions: the server plans with them and the web app
 * shows the same estimates.
 *
 * Distances are straight lines times the road factor, driven at the average speed, so every
 * time and distance here is an estimate.
 */

/** One stop as the planner sees it. */
export interface PlanStop {
  readonly id: number;
  readonly location: GeoPoint | null;
  readonly spots: number;
  readonly weightLb: number;
  /** Minutes after midnight the stop may be delivered, or null for any time. */
  readonly window: readonly [number, number] | null;
}

export interface PlanTruck {
  readonly code: string;
  readonly floorSpots: number;
  readonly maxWeightLb: number;
}

export interface PlanTiming {
  readonly plant: GeoPoint;
  readonly averageKmh: number;
  readonly roadFactor: number;
  readonly stopMinutes: number;
  readonly reloadMinutes: number;
}

export interface TimelineStop {
  readonly id: number;
  /** Road km from the previous stop (or the plant); null for a stop with no location. */
  readonly legKm: number | null;
  /** Minutes after midnight the truck gets there; null for a stop with no location. */
  readonly arriveMin: number | null;
  /** Minutes waiting for the window to open. */
  readonly waitMin: number;
  /** Minutes after the window closed. */
  readonly lateMin: number;
}

export interface Timeline {
  readonly stops: ReadonlyArray<TimelineStop>;
  readonly totalKm: number;
  readonly returnKm: number;
  readonly startMin: number;
  /** Back at the plant. */
  readonly endMin: number;
  readonly lateMin: number;
  readonly waitMin: number;
  /** Stops with no location: not on the clock. */
  readonly missing: ReadonlyArray<number>;
}

/** Morning (the window ends by noon), any time, afternoon (it starts at noon or later). */
const classOf = (stop: PlanStop): 0 | 1 | 2 => {
  if (!stop.window) return 1;
  if (stop.window[1] <= 12 * 60) return 0;
  return stop.window[0] >= 12 * 60 ? 2 : 1;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "07:30" → 450. */
export const minutesOfDay = (time: string): number => {
  const [h, m] = time.split(":");
  return Number(h) * 60 + Number(m);
};

/** 450 → "07:30". */
export const timeOfDay = (minutes: number): string => {
  const m = Math.round(minutes);
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
};

const roadKm = (a: GeoPoint, b: GeoPoint, timing: PlanTiming) =>
  straightKm(a, b) * timing.roadFactor;

/** The clock for stops driven in this order, leaving the plant at `startMin`. */
export const tripTimeline = (
  stops: ReadonlyArray<PlanStop>,
  startMin: number,
  timing: PlanTiming,
): Timeline => {
  let t = startMin;
  let prev = timing.plant;
  let km = 0;
  let late = 0;
  let wait = 0;
  let any = false;
  const out: Array<TimelineStop> = [];
  const missing: Array<number> = [];
  for (const stop of stops) {
    if (!stop.location) {
      missing.push(stop.id);
      out.push({ id: stop.id, legKm: null, arriveMin: null, waitMin: 0, lateMin: 0 });
      continue;
    }
    any = true;
    const leg = roadKm(prev, stop.location, timing);
    t += (leg / timing.averageKmh) * 60;
    let waited = 0;
    if (stop.window && t < stop.window[0]) {
      waited = stop.window[0] - t;
      t = stop.window[0];
    }
    const lateBy = stop.window && t > stop.window[1] ? t - stop.window[1] : 0;
    out.push({
      id: stop.id,
      legKm: round1(leg),
      arriveMin: Math.round(t),
      waitMin: Math.round(waited),
      lateMin: Math.round(lateBy),
    });
    t += timing.stopMinutes;
    km += leg;
    prev = stop.location;
    late += lateBy;
    wait += waited;
  }
  const back = any ? roadKm(prev, timing.plant, timing) : 0;
  km += back;
  t += (back / timing.averageKmh) * 60;
  return {
    stops: out,
    totalKm: round1(km),
    returnKm: round1(back),
    startMin,
    endMin: Math.round(t),
    lateMin: Math.round(late),
    waitMin: Math.round(wait),
    missing,
  };
};

/** Time on the road, with each minute late costing as much as 40 on the road. */
const clockCost = (order: ReadonlyArray<PlanStop>, startMin: number, timing: PlanTiming) => {
  const tl = tripTimeline(order, startMin, timing);
  return tl.endMin - startMin + 40 * tl.lateMin;
};

type Located = PlanStop & { readonly location: GeoPoint };

/** Nearest neighbour from the plant; with `morningFirst`, morning stops before the rest. */
const nearestNeighbour = <L extends Located>(
  stops: ReadonlyArray<L>,
  plant: GeoPoint,
  morningFirst: boolean,
): Array<L> => {
  const left = stops.slice();
  const out: Array<L> = [];
  let here = plant;
  while (left.length > 0) {
    const morningLeft = morningFirst && left.some((s) => classOf(s) === 0);
    let best = -1;
    let bestKm = Number.POSITIVE_INFINITY;
    left.forEach((s, i) => {
      if (morningLeft && classOf(s) !== 0) return;
      const d = straightKm(here, s.location);
      if (d < bestKm) {
        bestKm = d;
        best = i;
      }
    });
    const next = left.splice(best, 1)[0]!;
    out.push(next);
    here = next.location;
  }
  return out;
};

/** 2-opt and moving one stop elsewhere, until neither makes the order cheaper. */
const improve = <A>(order: ReadonlyArray<A>, cost: (o: ReadonlyArray<A>) => number): Array<A> => {
  let best = order.slice();
  let bestCost = cost(best);
  const n = best.length;
  if (n < 2) return best;
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 40) {
    changed = false;
    for (let i = 0; i < n - 1; i++) {
      for (let k = i + 1; k < n; k++) {
        const c = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)];
        const cc = cost(c);
        if (cc < bestCost - 1e-6) {
          best = c;
          bestCost = cc;
          changed = true;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const c = best.slice();
        const [moved] = c.splice(i, 1);
        c.splice(j, 0, moved!);
        const cc = cost(c);
        if (cc < bestCost - 1e-6) {
          best = c;
          bestCost = cc;
          changed = true;
        }
      }
    }
  }
  return best;
};

const isLocated = (s: PlanStop): s is Located => s.location !== null;

/**
 * The best order to drive these stops in: morning stops first by nearest neighbour, then
 * improved against the clock (drive time, waiting and lateness). Stops with no location go
 * last, in the order given.
 */
export const orderStops = <S extends PlanStop>(
  stops: ReadonlyArray<S>,
  startMin: number,
  timing: PlanTiming,
): Array<S> => {
  const located = stops.filter((s): s is S & Located => isLocated(s));
  const lost = stops.filter((s) => !isLocated(s));
  if (located.length < 2) return [...located, ...lost];
  const ordered = improve(nearestNeighbour(located, timing.plant, true), (o) =>
    clockCost(o, startMin, timing),
  );
  return [...ordered, ...lost];
};

const loopKm = (order: ReadonlyArray<Located>, plant: GeoPoint) => {
  let km = 0;
  let here = plant;
  for (const s of order) {
    km += straightKm(here, s.location);
    here = s.location;
  }
  return km + straightKm(here, plant);
};

const quickKm = (stops: ReadonlyArray<Located>, plant: GeoPoint) =>
  stops.length === 0
    ? 0
    : loopKm(
        improve(nearestNeighbour(stops, plant, false), (o) => loopKm(o, plant)),
        plant,
      );

interface Bin {
  items: Array<Located>;
  spots: number;
  weight: number;
  /** The truck it goes on, by its place in the trucks given. */
  truck: number;
}

const fitsTruck = (load: { spots: number; weight: number }, truck: PlanTruck) =>
  load.spots <= truck.floorSpots && load.weight <= truck.maxWeightLb;

/** The truck for a load: of those it fits, the one with the fewest `trips`, the first listed first. */
const truckFor = (
  load: { spots: number; weight: number },
  trucks: ReadonlyArray<PlanTruck>,
  trips: ReadonlyArray<{ truck: number }>,
) => {
  const tripsOf = trucks.map((_, t) => trips.filter((b) => b.truck === t).length);
  let best = -1;
  trucks.forEach((truck, t) => {
    if (fitsTruck(load, truck) && (best < 0 || tripsOf[t]! < tripsOf[best]!)) best = t;
  });
  return best;
};

/** First fit, or `sequential` (a new trip once one is full), each trip within its own truck. */
const pack = (
  order: ReadonlyArray<Located>,
  trucks: ReadonlyArray<PlanTruck>,
  sequential: boolean,
): Array<Bin> => {
  const fits = (b: Bin, s: Located) =>
    fitsTruck({ spots: b.spots + s.spots, weight: b.weight + s.weightLb }, trucks[b.truck]!);
  const bins: Array<Bin> = [];
  for (const s of order) {
    const k = sequential
      ? bins.length > 0 && fits(bins[bins.length - 1]!, s)
        ? bins.length - 1
        : -1
      : bins.findIndex((b) => fits(b, s));
    if (k >= 0) {
      bins[k]!.items.push(s);
      bins[k]!.spots += s.spots;
      bins[k]!.weight += s.weightLb;
    } else {
      const load = { spots: s.spots, weight: s.weightLb };
      bins.push({ ...load, items: [s], truck: truckFor(load, trucks, bins) });
    }
  }
  return bins;
};

const count = (b: Bin, cls: 0 | 2) => b.items.filter((s) => classOf(s) === cls).length;

/** Trips with the most morning stops first, those with afternoon stops last. */
const sortBins = (bins: ReadonlyArray<Bin>) =>
  bins.slice().sort((a, b) => count(b, 0) - count(a, 0) || count(a, 2) - count(b, 2));

/**
 * The trips in the order they run, shared out between the trucks again now their loads are known:
 * the loads fewest trucks can take choose first, so a small load never holds the only truck a big
 * one fits. With trucks of one size, trip k goes on truck k modulo the trucks.
 */
const shareOut = (bins: ReadonlyArray<Bin>, trucks: ReadonlyArray<PlanTruck>): Array<Bin> => {
  const sorted = sortBins(bins);
  const choices = (b: Bin) => trucks.filter((t) => fitsTruck(b, t)).length;
  const given = new Map<Bin, { truck: number }>();
  for (const b of sorted.slice().sort((x, y) => choices(x) - choices(y)))
    given.set(b, { truck: truckFor(b, trucks, [...given.values()]) });
  return sorted.map((b) => ({ ...b, ...given.get(b)! }));
};

/** Whether trip `k` is its truck's first. */
const isFirstTrip = (bins: ReadonlyArray<Bin>, k: number) =>
  bins.findIndex((b) => b.truck === bins[k]!.truck) === k;

/** Morning stops that miss their truck's first trip. */
const morningMisplaced = (bins: ReadonlyArray<Bin>) =>
  bins.reduce((n, b, k) => n + (isFirstTrip(bins, k) ? 0 : count(b, 0)), 0);

/** Drive time, lateness and distance for the whole day, trips run one after another. */
const simulate = (
  bins: ReadonlyArray<Bin>,
  trucks: ReadonlyArray<PlanTruck>,
  timing: PlanTiming,
  startMin: number,
  freeAt: Readonly<Record<string, number>>,
) => {
  const free: Record<string, number> = { ...freeAt };
  let total = 0;
  bins.forEach((b) => {
    const truck = trucks[b.truck]!;
    const start = free[truck.code] ?? startMin;
    const tl = tripTimeline(orderStops(b.items, start, timing), start, timing);
    free[truck.code] = tl.endMin + timing.reloadMinutes;
    total += tl.endMin - start + 40 * tl.lateMin + 0.3 * tl.totalKm;
  });
  return total;
};

/**
 * The fewest trips that fit by floor spots and weight; among those, morning stops on the
 * first trips and the least driving. Candidates are first fit by size and, for every
 * rotation of the stops by their bearing from the plant, sequential and first-fit packings.
 */
const bestBins = (
  stops: ReadonlyArray<Located>,
  trucks: ReadonlyArray<PlanTruck>,
  timing: PlanTiming,
  startMin: number,
  freeAt: Readonly<Record<string, number>>,
): Array<Bin> => {
  if (stops.length === 0) return [];
  const plant = timing.plant;
  const candidates = [
    pack(
      stops.slice().sort((a, b) => b.spots - a.spots || b.weightLb - a.weightLb),
      trucks,
      false,
    ),
  ];
  const bearing = (s: Located) =>
    Math.atan2(
      s.location.lat - plant.lat,
      (s.location.lng - plant.lng) * Math.cos((plant.lat * Math.PI) / 180),
    );
  const byBearing = stops.slice().sort((a, b) => bearing(a) - bearing(b));
  for (let i = 0; i < byBearing.length; i++) {
    const rotation = [...byBearing.slice(i), ...byBearing.slice(0, i)];
    candidates.push(pack(rotation, trucks, true));
    candidates.push(pack(rotation.slice().reverse(), trucks, true));
    candidates.push(pack(rotation, trucks, false));
  }
  const fewest = Math.min(...candidates.map((c) => c.length));
  const seen = new Set<string>();
  const pool = candidates.filter((c) => {
    if (c.length !== fewest) return false;
    const key = c
      .map((b) =>
        b.items
          .map((s) => s.id)
          .sort((x, y) => x - y)
          .join(","),
      )
      .sort()
      .join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // A small day is scored on the clock; a big one on distance alone, which is quicker.
  const byClock = stops.length <= 18 && pool.length <= 80;
  let best = shareOut(pool[0]!, trucks);
  let bestScore = Number.POSITIVE_INFINITY;
  for (const packed of pool) {
    const c = shareOut(packed, trucks);
    const score =
      morningMisplaced(c) * 1e5 +
      (byClock
        ? simulate(c, trucks, timing, startMin, freeAt)
        : c.reduce((n, b) => n + quickKm(b.items, plant), 0));
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  const bins = best.map((b) => ({ ...b, items: b.items.slice() }));
  // Pull morning stops left on later trips into the first ones, swapping out a stop that fits.
  const firsts = bins.filter((_, k) => isFirstTrip(bins, k));
  for (const later of bins.filter((b) => !firsts.includes(b))) {
    for (const a of later.items.filter((s) => classOf(s) === 0)) {
      for (const first of firsts) {
        const swap = first.items.find(
          (x) =>
            classOf(x) !== 0 &&
            fitsTruck(
              {
                spots: first.spots - x.spots + a.spots,
                weight: first.weight - x.weightLb + a.weightLb,
              },
              trucks[first.truck]!,
            ) &&
            fitsTruck(
              {
                spots: later.spots - a.spots + x.spots,
                weight: later.weight - a.weightLb + x.weightLb,
              },
              trucks[later.truck]!,
            ),
        );
        if (swap) {
          first.items.splice(first.items.indexOf(swap), 1, a);
          later.items.splice(later.items.indexOf(a), 1, swap);
          first.spots += a.spots - swap.spots;
          first.weight += a.weightLb - swap.weightLb;
          later.spots += swap.spots - a.spots;
          later.weight += swap.weightLb - a.weightLb;
          break;
        }
      }
    }
  }
  return bins;
};

export interface PlannedTrip {
  readonly truckCode: string;
  /** When it leaves the plant, minutes after midnight. */
  readonly startMin: number;
  /** The stops in driving order. */
  readonly stopIds: ReadonlyArray<number>;
  readonly timeline: Timeline;
}

/** Why a stop was left out of the plan. */
export type PlanSkipReason = "no_location" | "too_big";

export interface TripPlan {
  readonly trips: ReadonlyArray<PlannedTrip>;
  readonly notPlanned: ReadonlyArray<{ readonly id: number; readonly reason: PlanSkipReason }>;
}

/**
 * Pack the day's stops into the fewest trips, share them out between the trucks they fit, and
 * order each trip's stops. A truck's next trip leaves when its last one is back plus the reload
 * time; `freeAt` says when a truck already busy that day is back at the plant (minutes after
 * midnight). Stops with no location, and stops too big for every truck, are not planned.
 */
export const planTrips = (input: {
  readonly stops: ReadonlyArray<PlanStop>;
  readonly trucks: ReadonlyArray<PlanTruck>;
  readonly timing: PlanTiming;
  readonly startMin: number;
  readonly freeAt?: Readonly<Record<string, number>>;
}): TripPlan => {
  const { trucks, timing, startMin } = input;
  const freeAt = input.freeAt ?? {};
  const notPlanned: Array<{ id: number; reason: PlanSkipReason }> = [];
  const plannable: Array<Located> = [];
  for (const s of input.stops) {
    if (!isLocated(s)) notPlanned.push({ id: s.id, reason: "no_location" });
    else if (!trucks.some((t) => s.spots <= t.floorSpots && s.weightLb <= t.maxWeightLb))
      notPlanned.push({ id: s.id, reason: "too_big" });
    else plannable.push(s);
  }
  if (trucks.length === 0) {
    return {
      trips: [],
      notPlanned: [
        ...notPlanned,
        ...plannable.map((s) => ({ id: s.id, reason: "too_big" as const })),
      ],
    };
  }
  const free: Record<string, number> = { ...freeAt };
  const trips = bestBins(plannable, trucks, timing, startMin, freeAt).map((b) => {
    const truck = trucks[b.truck]!;
    const start = free[truck.code] ?? startMin;
    const order = orderStops(b.items, start, timing);
    const timeline = tripTimeline(order, start, timing);
    free[truck.code] = timeline.endMin + timing.reloadMinutes;
    return { truckCode: truck.code, startMin: start, stopIds: order.map((s) => s.id), timeline };
  });
  return { trips, notPlanned };
};
