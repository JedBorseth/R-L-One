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
  /** What its site asks of the truck. */
  readonly needsTailLift?: boolean;
  readonly needsShortVehicle?: boolean;
}

export interface PlanTruck {
  readonly code: string;
  readonly floorSpots: number;
  readonly maxWeightLb: number;
  readonly tailLift?: boolean;
  readonly shortVehicle?: boolean;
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

const DAY = 24 * 60;

/**
 * When trucks leaving from `departAt` should be back by `dayEndsAt`, in minutes after midnight on
 * the day they leave: a time no later than the leaving time is the next morning's.
 */
export const dayEndMinute = (times: {
  readonly departAt: string;
  readonly dayEndsAt: string;
}): number => {
  const end = minutesOfDay(times.dayEndsAt);
  return end > minutesOfDay(times.departAt) ? end : end + DAY;
};

/** Whether a time in minutes after midnight is on a later day than the trip's. */
export const isNextDay = (minutes: number): boolean => Math.round(minutes) >= DAY;

/** 450 → "07:30". The clock alone: past midnight it starts again (`isNextDay` says so). */
export const timeOfDay = (minutes: number): string => {
  const m = Math.round(minutes);
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
};

const roadKm = (a: GeoPoint, b: GeoPoint, timing: PlanTiming) =>
  straightKm(a, b) * timing.roadFactor;

/**
 * The clock for stops driven in this order, leaving the plant at `startMin`. `recorded` says when
 * the truck was done at a stop already made: the clock goes on from there.
 */
export const tripTimeline = (
  stops: ReadonlyArray<PlanStop>,
  startMin: number,
  timing: PlanTiming,
  recorded?: ReadonlyMap<number, number>,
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
    const made = recorded?.get(stop.id);
    if (!stop.location) {
      missing.push(stop.id);
      out.push({ id: stop.id, legKm: null, arriveMin: made ?? null, waitMin: 0, lateMin: 0 });
      if (made !== undefined) t = Math.max(t, made);
      continue;
    }
    any = true;
    const leg = roadKm(prev, stop.location, timing);
    if (made !== undefined) {
      out.push({ id: stop.id, legKm: round1(leg), arriveMin: made, waitMin: 0, lateMin: 0 });
      t = made;
      km += leg;
      prev = stop.location;
      continue;
    }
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

interface Load {
  readonly items: ReadonlyArray<Located>;
  readonly spots: number;
  readonly weight: number;
}

/** A load and the truck it goes on, by its place in the trucks given. */
interface Bin extends Load {
  readonly truck: number;
}

/** Which trucks each stop may ride on, by their place in the trucks given. */
type Allowed = ReadonlyMap<Located, ReadonlySet<number>>;

const loadOf = (items: ReadonlyArray<Located>): Load => ({
  items,
  spots: items.reduce((n, s) => n + s.spots, 0),
  weight: items.reduce((n, s) => n + s.weightLb, 0),
});

const fitsTruck = (load: { spots: number; weight: number }, truck: PlanTruck) =>
  load.spots <= truck.floorSpots && load.weight <= truck.maxWeightLb;

const meetsNeeds = (stop: PlanStop, truck: PlanTruck) =>
  (!stop.needsTailLift || truck.tailLift === true) &&
  (!stop.needsShortVehicle || truck.shortVehicle === true);

/**
 * A stop rides on a truck that has what its site needs (a tail lift, a short vehicle) whenever one
 * of those running can take it. With none that can, any truck that fits it does, and the plan says
 * what the site won't get.
 */
const allowedTrucks = (stop: Located, trucks: ReadonlyArray<PlanTruck>): ReadonlySet<number> => {
  const fits = trucks.flatMap((t, i) =>
    fitsTruck({ spots: stop.spots, weight: stop.weightLb }, t) ? [i] : [],
  );
  const right = fits.filter((i) => meetsNeeds(stop, trucks[i]!));
  return new Set(right.length > 0 ? right : fits);
};

/** The trucks a load can go on. */
const trucksFor = (load: Load, trucks: ReadonlyArray<PlanTruck>, allowed: Allowed) =>
  trucks.flatMap((truck, t) =>
    fitsTruck(load, truck) && load.items.every((s) => allowed.get(s)!.has(t)) ? [t] : [],
  );

/** Of these trucks, the one with the fewest `trips`, the first listed first. */
const leastUsed = (choices: ReadonlyArray<number>, trips: ReadonlyArray<{ truck: number }>) => {
  const tripsOf = (t: number) => trips.filter((b) => b.truck === t).length;
  return choices.reduce((best, t) => (tripsOf(t) < tripsOf(best) ? t : best), choices[0]!);
};

/**
 * First fit, or `sequential` (a new trip once one is full). `spread` opens each trip on the truck
 * with the fewest and keeps it within that one; without it a trip may grow to whatever the biggest
 * truck its stops can ride on takes, which never makes more trips than the loads need.
 */
const pack = (
  order: ReadonlyArray<Located>,
  trucks: ReadonlyArray<PlanTruck>,
  allowed: Allowed,
  { sequential, spread }: { readonly sequential: boolean; readonly spread: boolean },
): Array<Load> => {
  const loads: Array<Load & { truck: number }> = [];
  const add = (b: Load & { truck: number }, s: Located) => {
    const load = loadOf([...b.items, s]);
    const choices = trucksFor(load, trucks, allowed);
    return (spread ? choices.includes(b.truck) : choices.length > 0) ? load : null;
  };
  for (const s of order) {
    let placed = false;
    for (let k = sequential ? Math.max(loads.length - 1, 0) : 0; k < loads.length; k++) {
      const load = add(loads[k]!, s);
      if (!load) continue;
      loads[k] = { ...load, truck: loads[k]!.truck };
      placed = true;
      break;
    }
    if (placed) continue;
    const load = loadOf([s]);
    loads.push({ ...load, truck: leastUsed(trucksFor(load, trucks, allowed), loads) });
  }
  return loads;
};

/** How many ways of packing `packInto` looks at before it gives up. */
const PACK_TRIES = 20_000;

/** The stops in at most `most` trips, or null when it finds no way: the biggest loads first. */
const packInto = (
  stops: ReadonlyArray<Located>,
  trucks: ReadonlyArray<PlanTruck>,
  allowed: Allowed,
  most: number,
): Array<Load> | null => {
  const order = stops.slice().sort((a, b) => b.spots - a.spots || b.weightLb - a.weightLb);
  const loads: Array<Load> = [];
  let tries = 0;
  const place = (i: number): boolean => {
    if (i === order.length) return true;
    if (++tries > PACK_TRIES) return false;
    const s = order[i]!;
    for (let k = 0; k < loads.length; k++) {
      const before = loads[k]!;
      const load = loadOf([...before.items, s]);
      if (trucksFor(load, trucks, allowed).length === 0) continue;
      loads[k] = load;
      if (place(i + 1)) return true;
      loads[k] = before;
    }
    if (loads.length >= most) return false;
    loads.push(loadOf([s]));
    if (place(i + 1)) return true;
    loads.pop();
    return false;
  };
  return place(0) ? loads : null;
};

/** Swap stops between trips, and move them, while that shortens the driving. */
const tidy = (
  loads: ReadonlyArray<Load>,
  trucks: ReadonlyArray<PlanTruck>,
  allowed: Allowed,
  plant: GeoPoint,
): Array<Load> => {
  const best = loads.slice();
  const fits = (load: Load) => trucksFor(load, trucks, allowed).length > 0;
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (let i = 0; i < best.length; i++) {
      for (let j = i + 1; j < best.length; j++) {
        for (const a of best[i]!.items) {
          for (const b of [...best[j]!.items, null]) {
            if (!best[i]!.items.includes(a) || (b && !best[j]!.items.includes(b))) continue;
            const mine = loadOf([...best[i]!.items.filter((s) => s !== a), ...(b ? [b] : [])]);
            const theirs = loadOf([...best[j]!.items.filter((s) => s !== b), a]);
            if (mine.items.length === 0 || !fits(mine) || !fits(theirs)) continue;
            const km = (x: Load, y: Load) => quickKm(x.items, plant) + quickKm(y.items, plant);
            if (km(mine, theirs) >= km(best[i]!, best[j]!) - 1e-6) continue;
            best[i] = mine;
            best[j] = theirs;
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }
  return best;
};

const count = (b: Load, cls: 0 | 2) => b.items.filter((s) => classOf(s) === cls).length;

/** Trips with the most morning stops first, those with afternoon stops last. */
const sortBins = <L extends Load>(bins: ReadonlyArray<L>) =>
  bins.slice().sort((a, b) => count(b, 0) - count(a, 0) || count(a, 2) - count(b, 2));

/**
 * The trips in the order they run, shared out between the trucks: the loads fewest trucks can take
 * choose first, so a small load never holds the only truck a big one fits, nor the only one with a
 * tail lift. With trucks alike, trip k goes on truck k modulo the trucks.
 */
const shareOut = (
  loads: ReadonlyArray<Load>,
  trucks: ReadonlyArray<PlanTruck>,
  allowed: Allowed,
): Array<Bin> => {
  const sorted = sortBins(loads).map((load) => ({
    load,
    choices: trucksFor(load, trucks, allowed),
  }));
  const given = new Map<Load, { truck: number }>();
  for (const { load, choices } of sorted
    .slice()
    .sort((x, y) => x.choices.length - y.choices.length))
    given.set(load, { truck: leastUsed(choices, [...given.values()]) });
  return sorted.map(({ load }) => ({ ...load, ...given.get(load)! }));
};

/** As `shareOut`, each trip in turn to the truck that can leave with it soonest. */
const shareSoonest = (
  loads: ReadonlyArray<Load>,
  trucks: ReadonlyArray<PlanTruck>,
  allowed: Allowed,
  day: PlanDay,
): Array<Bin> => {
  const free = trucks.map((t) => day.freeAt[t.code] ?? day.startMin);
  return sortBins(loads).map((load) => {
    const choices = trucksFor(load, trucks, allowed);
    const truck = choices.reduce((best, t) => (free[t]! < free[best]! ? t : best), choices[0]!);
    const tl = tripTimeline(
      orderStops(load.items, free[truck]!, day.timing),
      free[truck]!,
      day.timing,
    );
    free[truck] = tl.endMin + day.timing.reloadMinutes;
    return { ...load, truck };
  });
};

/** Whether trip `k` is its truck's first. */
const isFirstTrip = (bins: ReadonlyArray<Bin>, k: number) =>
  bins.findIndex((b) => b.truck === bins[k]!.truck) === k;

/** Morning stops that miss their truck's first trip. */
const morningMisplaced = (bins: ReadonlyArray<Bin>) =>
  bins.reduce((n, b, k) => n + (isFirstTrip(bins, k) ? 0 : count(b, 0)), 0);

interface PlanDay {
  readonly timing: PlanTiming;
  readonly startMin: number;
  /** When trucks should be back by; null for no limit. */
  readonly endMin: number | null;
  readonly freeAt: Readonly<Record<string, number>>;
}

/**
 * What a day costs, trips run one after another: minutes past the end of the day first, then
 * lateness, then time on the road and distance.
 */
const simulate = (
  bins: ReadonlyArray<Bin>,
  trucks: ReadonlyArray<PlanTruck>,
  { timing, startMin, endMin, freeAt }: PlanDay,
) => {
  const free: Record<string, number> = { ...freeAt };
  let total = 0;
  for (const b of bins) {
    const truck = trucks[b.truck]!;
    const start = free[truck.code] ?? startMin;
    const tl = tripTimeline(orderStops(b.items, start, timing), start, timing);
    free[truck.code] = tl.endMin + timing.reloadMinutes;
    const over = endMin === null ? 0 : Math.max(tl.endMin - Math.max(endMin, start), 0);
    total += tl.endMin - start + 40 * tl.lateMin + 0.3 * tl.totalKm + 200 * over;
  }
  return total;
};

/** Of the ways to pack a day, how many of the shortest are put on the clock. */
const ON_THE_CLOCK = 40;

/**
 * The fewest trips that fit by floor spots, weight and what each site needs of the truck; among
 * those, morning stops on the first trips, trucks back by the end of the day, windows met, and the
 * least driving. Candidates are first fit by size and, for every rotation of the stops by their
 * bearing from the plant, sequential and first-fit packings.
 */
const bestBins = (
  stops: ReadonlyArray<Located>,
  trucks: ReadonlyArray<PlanTruck>,
  day: PlanDay,
): Array<Bin> => {
  if (stops.length === 0) return [];
  const { plant } = day.timing;
  const allowed: Allowed = new Map(stops.map((s) => [s, allowedTrucks(s, trucks)]));
  const candidates: Array<Array<Load>> = [];
  const bearing = (s: Located) =>
    Math.atan2(
      s.location.lat - plant.lat,
      (s.location.lng - plant.lng) * Math.cos((plant.lat * Math.PI) / 180),
    );
  const bySize = stops.slice().sort((a, b) => b.spots - a.spots || b.weightLb - a.weightLb);
  const byBearing = stops.slice().sort((a, b) => bearing(a) - bearing(b));
  for (const spread of [true, false]) {
    candidates.push(pack(bySize, trucks, allowed, { sequential: false, spread }));
    for (let i = 0; i < byBearing.length; i++) {
      const rotation = [...byBearing.slice(i), ...byBearing.slice(0, i)];
      for (const [order, sequential] of [
        [rotation, true],
        [rotation.slice().reverse(), true],
        [rotation, false],
      ] as const)
        candidates.push(pack(order, trucks, allowed, { sequential, spread }));
    }
  }
  let fewest = Math.min(...candidates.map((c) => c.length));
  // No packing found so far is short of trips by luck: look for one trip less until there is none.
  const all = loadOf(stops);
  const least = Math.max(
    1,
    Math.ceil(all.spots / Math.max(...trucks.map((t) => t.floorSpots))),
    Math.ceil(all.weight / Math.max(...trucks.map((t) => t.maxWeightLb))),
  );
  while (fewest > least) {
    const fewer = packInto(stops, trucks, allowed, fewest - 1);
    if (!fewer) break;
    candidates.push(tidy(fewer, trucks, allowed, plant));
    fewest = fewer.length;
  }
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
  // Distance alone is quicker to work out, so it chooses which are worth putting on the clock.
  const shortest = pool
    .map((loads) => ({ loads, km: loads.reduce((n, b) => n + quickKm(b.items, plant), 0) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, ON_THE_CLOCK);
  let best: Array<Bin> = [];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const { loads } of shortest) {
    for (const bins of [
      shareOut(loads, trucks, allowed),
      shareSoonest(loads, trucks, allowed, day),
    ]) {
      const score = morningMisplaced(bins) * 1e5 + simulate(bins, trucks, day);
      if (score < bestScore) {
        bestScore = score;
        best = bins;
      }
    }
  }
  return pullMorningsForward(best, trucks, allowed);
};

/** Morning stops left on later trips go on the first ones, swapped with a stop that fits. */
const pullMorningsForward = (
  planned: ReadonlyArray<Bin>,
  trucks: ReadonlyArray<PlanTruck>,
  allowed: Allowed,
): Array<Bin> => {
  const bins = planned.slice();
  const swap = (b: Bin, out: Located, into: Located): Bin => ({
    ...loadOf(b.items.map((s) => (s === out ? into : s))),
    truck: b.truck,
  });
  const fits = (b: Bin) => trucksFor(b, trucks, allowed).includes(b.truck);
  const firsts = bins.flatMap((_, k) => (isFirstTrip(bins, k) ? [k] : []));
  for (const later of bins.keys()) {
    if (firsts.includes(later)) continue;
    for (const morning of bins[later]!.items.filter((s) => classOf(s) === 0)) {
      for (const first of firsts) {
        const other = bins[first]!.items.find(
          (x) =>
            classOf(x) !== 0 &&
            fits(swap(bins[first]!, x, morning)) &&
            fits(swap(bins[later]!, morning, x)),
        );
        if (!other) continue;
        bins[first] = swap(bins[first]!, other, morning);
        bins[later] = swap(bins[later]!, morning, other);
        break;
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
 * order each trip's stops. A stop goes on a truck that has what its site needs when one does.
 * Trucks are back by `endMin` where that takes no more trips; the caller says which are not. A truck's next trip leaves when its last one is back plus the reload
 * time; `freeAt` says when a truck already busy that day is back at the plant (minutes after
 * midnight). Stops with no location, and stops too big for every truck, are not planned.
 */
export const planTrips = (input: {
  readonly stops: ReadonlyArray<PlanStop>;
  readonly trucks: ReadonlyArray<PlanTruck>;
  readonly timing: PlanTiming;
  readonly startMin: number;
  readonly endMin?: number;
  readonly freeAt?: Readonly<Record<string, number>>;
}): TripPlan => {
  const { trucks, timing, startMin } = input;
  const freeAt = input.freeAt ?? {};
  const notPlanned: Array<{ id: number; reason: PlanSkipReason }> = [];
  const plannable: Array<Located> = [];
  for (const s of input.stops) {
    if (!isLocated(s)) notPlanned.push({ id: s.id, reason: "no_location" });
    else if (!trucks.some((t) => fitsTruck({ spots: s.spots, weight: s.weightLb }, t)))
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
  const trips = bestBins(plannable, trucks, {
    timing,
    startMin,
    endMin: input.endMin ?? null,
    freeAt,
  }).map((b) => {
    const truck = trucks[b.truck]!;
    const start = free[truck.code] ?? startMin;
    const order = orderStops(b.items, start, timing);
    const timeline = tripTimeline(order, start, timing);
    free[truck.code] = timeline.endMin + timing.reloadMinutes;
    return { truckCode: truck.code, startMin: start, stopIds: order.map((s) => s.id), timeline };
  });
  return { trips, notPlanned };
};
