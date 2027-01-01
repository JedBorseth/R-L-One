import { type Trip, tripWarnings } from "@rl-one/domain";
import { toast } from "sonner";

/** Says what is wrong with when a trip runs, once it is saved. The save stands. */
export const warnOfTrip = (trip: Trip) => {
  const warnings = tripWarnings(trip);
  if (warnings.length > 0) toast.warning(warnings.join(" "), { duration: 12_000 });
};
