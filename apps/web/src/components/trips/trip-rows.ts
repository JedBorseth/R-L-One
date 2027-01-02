import {
  type GeoPoint,
  type MapStop,
  type PrintedAddress,
  type Trip,
  type TripPickup,
  type TripStop,
  truckPallets,
} from "@rl-one/domain";
import { formatPlace, qty } from "@/lib/format";
import { boardSizeOf, countWord } from "@/lib/units";

/**
 * A trip's stops in driving order. React-free, so the trip PDFs (components/trips/pdf/) take
 * it without the dialogs and RPC calls of collection-stop.tsx, which re-exports it.
 */

/** A delivery stop or a collection stop, in the trip's order. */
export type TripRow =
  | { readonly kind: "stop"; readonly stop: Trip["stops"][number] }
  | { readonly kind: "pickup"; readonly pickup: TripPickup };

/**
 * The BOLs of a trip's stops in driving order, to print together. A cancelled one, which came back
 * from this trip, never prints (`printableBols`), so it is not counted either.
 */
export const stopBols = (stops: Trip["stops"]): ReadonlyArray<number> =>
  stops
    .filter((s) => s.cancelled !== true)
    .sort((a, b) => a.seq - b.seq)
    .map((s) => s.despatchNo);

/** "1,840 lb", or "1,840 lb (estimated)" when no scale or shipper gave it. */
export const weightText = (weightLb: number, estimated: boolean) =>
  `${qty(weightLb)} lb${estimated ? " (estimated)" : ""}`;

type Weighed = Pick<
  Trip,
  "weightLb" | "weightEstimated" | "stopsWithoutWeight" | "linesWithoutWeight"
>;

/**
 * "2 stops and 1 line" of a trip whose weight nobody knows, or null when it is all known. The
 * trip's weight leaves them out, so it is only the least the load can weigh.
 */
export const unweighedText = (
  trip: Pick<Weighed, "stopsWithoutWeight" | "linesWithoutWeight">,
): string | null => {
  const count = (n: number, noun: string) => (n === 0 ? [] : [`${n} ${noun}${n === 1 ? "" : "s"}`]);
  const parts = [
    ...count(trip.stopsWithoutWeight, "stop"),
    ...count(trip.linesWithoutWeight, "line"),
  ];
  return parts.length === 0 ? null : parts.join(" and ");
};

/** `weightText` of a whole trip: "at least 1,840 lb, weight unknown for 2 stops". */
export const tripWeightText = (trip: Weighed) => {
  const unknown = unweighedText(trip);
  return unknown === null
    ? weightText(trip.weightLb, trip.weightEstimated)
    : `at least ${weightText(trip.weightLb, trip.weightEstimated)}, weight unknown for ${unknown}`;
};

/**
 * What a collection line picks up, as the driver and the supplier's dock say it: board by its
 * sheet size in inches, not the sixteenths in its part number; anything else by its part number.
 */
export const pickupItemText = (line: { readonly partNo: string | null | undefined }): string =>
  boardSizeOf(line.partNo) ?? line.partNo ?? "";

/** "1,000 sheets" for board counted each, else the quantity in the line's unit: "10 pcs". */
export const pickupQtyText = (
  quantity: number,
  line: { readonly partNo: string | null | undefined; readonly unitCode: string },
): string =>
  boardSizeOf(line.partNo) !== null && line.unitCode === "EAC"
    ? `${qty(quantity)} ${quantity === 1 ? "sheet" : "sheets"}`
    : `${qty(quantity)} ${countWord(line.unitCode, quantity)}`;

/** "3 of 8 spaces free", "full", or "2 over" of a trip's truck. */
export const freeSpaces = (trip: Pick<Trip, "spotsUsed" | "floorSpots" | "stackHigh">): string => {
  const spaces = truckPallets(trip);
  const free = spaces - trip.spotsUsed;
  if (free < 0) return `${-free} over`;
  return free === 0 ? "full" : `${free} of ${spaces} spaces free`;
};

/** The trip's delivery and collection stops in driving order. */
export const tripRows = (trip: Trip): ReadonlyArray<TripRow> => {
  const rows: Array<TripRow> = [];
  const placed = (n: number) =>
    trip.pickups.filter((p) => Math.min(p.afterStops, trip.stops.length) === n);
  for (const pickup of placed(0)) rows.push({ kind: "pickup", pickup });
  trip.stops.forEach((stop, i) => {
    rows.push({ kind: "stop", stop });
    for (const pickup of placed(i + 1)) rows.push({ kind: "pickup", pickup });
  });
  return rows;
};

/** Where Google Maps should go: the stop's pin, else its address. */
const mapPlace = (pin: GeoPoint | null, address: PrintedAddress): MapStop | null =>
  pin ?? ([...address.lines, ...formatPlace(address)].join(", ").trim() || null);

export const mapStop = (stop: TripStop) => mapPlace(stop.location, stop.deliverTo);
export const mapPickup = (pickup: TripPickup) => mapPlace(pickup.location, pickup.collectFrom);
