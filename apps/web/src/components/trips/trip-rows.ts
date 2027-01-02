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

// React-free: the trip PDFs (components/trips/pdf/) take it too.

/** A delivery stop or a collection stop, in the trip's order. */
export type TripRow =
  | { readonly kind: "stop"; readonly stop: Trip["stops"][number] }
  | { readonly kind: "pickup"; readonly pickup: TripPickup };

/** A trip's BOLs in driving order, to print together. A cancelled one never prints (`printableBols`). */
export const stopBols = (stops: Trip["stops"]): ReadonlyArray<number> =>
  stops
    .filter((s) => s.cancelled !== true)
    .sort((a, b) => a.seq - b.seq)
    .map((s) => s.despatchNo);

/** "3 pallets", "1 pallet". */
export const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** "1,840 lb", or "1,840 lb (estimated)" when no scale or shipper gave it. */
export const weightText = (weightLb: number | null, estimated: boolean) =>
  weightLb === null ? "weight unknown" : `${qty(weightLb)} lb${estimated ? " (estimated)" : ""}`;

/** No stop, planned line or pick-up on it: nothing to print. */
export const isBare = (trip: Trip) =>
  trip.stops.length === 0 && trip.lines.length === 0 && trip.pickups.length === 0;

type Weighed = Pick<
  Trip,
  "weightLb" | "weightEstimated" | "stopsWithoutWeight" | "linesWithoutWeight"
>;

/** "2 stops and 1 line" that nobody knows the weight of: the trip's weight leaves them out. */
export const unweighedText = (
  trip: Pick<Weighed, "stopsWithoutWeight" | "linesWithoutWeight">,
): string | null => {
  const parts = [
    trip.stopsWithoutWeight > 0 && counted(trip.stopsWithoutWeight, "stop"),
    trip.linesWithoutWeight > 0 && counted(trip.linesWithoutWeight, "line"),
  ].filter(Boolean);
  return parts.length === 0 ? null : parts.join(" and ");
};

/** `weightText` of a whole trip: "at least 1,840 lb, weight unknown for 2 stops". */
export const tripWeightText = (trip: Weighed) => {
  const unknown = unweighedText(trip);
  const known = weightText(trip.weightLb, trip.weightEstimated);
  return unknown === null ? known : `at least ${known}, weight unknown for ${unknown}`;
};

/** What is picked up, as the dock says it: board by its sheet size in inches, else its part number. */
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
  const placed = (n: number) =>
    trip.pickups
      .filter((p) => Math.min(p.afterStops, trip.stops.length) === n)
      .map((pickup) => ({ kind: "pickup" as const, pickup }));
  return [
    ...placed(0),
    ...trip.stops.flatMap((stop, i) => [{ kind: "stop" as const, stop }, ...placed(i + 1)]),
  ];
};

/** Where Google Maps should go: the stop's pin, else its address. */
const mapPlace = (pin: GeoPoint | null, address: PrintedAddress): MapStop | null =>
  pin ?? ([...address.lines, ...formatPlace(address)].join(", ").trim() || null);

export const mapStop = (stop: TripStop) => mapPlace(stop.location, stop.deliverTo);
export const mapPickup = (pickup: TripPickup) => mapPlace(pickup.location, pickup.collectFrom);
