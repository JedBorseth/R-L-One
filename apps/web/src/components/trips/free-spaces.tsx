import { type Trip, truckPallets } from "@rl-one/domain";
import { freeSpaces } from "@/components/trips/trip-rows";
import { cn } from "@/lib/utils";

/** What a trip's truck still has room for, beside it in a menu. */
export function FreeSpaces({
  trip,
}: {
  readonly trip: Pick<Trip, "spotsUsed" | "floorSpots" | "stackHigh">;
}) {
  return (
    <span
      className={cn(
        "tabular text-xs",
        trip.spotsUsed >= truckPallets(trip) ? "text-critical-ink" : "text-muted-foreground",
      )}
    >
      {freeSpaces(trip)}
    </span>
  );
}
