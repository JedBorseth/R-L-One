import { type Trip, tripClashText, truckPallets } from "@rl-one/domain";
import { tripRows } from "@/components/trips/collection-stop";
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

/**
 * What stops a trip leaving cleanly: no stops at all, order lines planned on it that have not
 * shipped (Trello card uzbqB2qN), too much on the truck, or its driver or truck still out on
 * another trip. Null when the truck can just go.
 */
export const leaveProblems = (trip: Trip) => {
  const noStops = tripRows(trip).length === 0;
  const load = loadProblems(trip);
  return noStops || trip.lines.length > 0 || load.length > 0
    ? { noStops, lines: trip.lines, load }
    : null;
};
