import type { Trip, TripPickup } from "@rl-one/domain";
import { qty } from "@/lib/format";

/**
 * A trip's stops in driving order. React-free, so the trip PDFs (components/trips/pdf/) take
 * it without the dialogs and RPC calls of collection-stop.tsx, which re-exports it.
 */

/** A delivery stop or a collection stop, in the trip's order. */
export type TripRow =
  | { readonly kind: "stop"; readonly stop: Trip["stops"][number] }
  | { readonly kind: "pickup"; readonly pickup: TripPickup };

/** "1,840 lb", or "1,840 lb (estimated)" when no scale or shipper gave it. */
export const weightText = (weightLb: number, estimated: boolean) =>
  `${qty(weightLb)} lb${estimated ? " (estimated)" : ""}`;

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
