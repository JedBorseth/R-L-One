import { type Trip, tripClashText, truckPallets } from "@rl-one/domain";
import { tripRows } from "@/components/trips/trip-rows";
import { qty } from "@/lib/format";

/** More on the truck than it takes, or its driver or itself still out on another trip. */
const loadProblems = (trip: Trip): ReadonlyArray<string> => [
  ...(trip.spotsUsed > truckPallets(trip)
    ? [`${trip.spotsUsed} pallet spaces of goods on a truck with ${truckPallets(trip)}.`]
    : []),
  ...(trip.weightLb > trip.maxWeightLb
    ? [`${qty(trip.weightLb)} lb on a truck that takes ${qty(trip.maxWeightLb)} lb.`]
    : []),
  ...(trip.clashes ?? []).filter((c) => c.out).map((c) => tripClashText(trip, c)),
];

/** What stops a trip leaving cleanly, lines planned on it but not shipped included; null when it can just go. */
export const leaveProblems = (trip: Trip) => {
  const noStops = tripRows(trip).length === 0;
  const load = loadProblems(trip);
  return noStops || trip.lines.length > 0 || load.length > 0
    ? { noStops, lines: trip.lines, load }
    : null;
};
