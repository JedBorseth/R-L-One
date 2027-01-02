import { type Trip, tripLabel, truckPallets } from "@rl-one/domain";
import { freeSpaces } from "@/components/trips/trip-rows";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** A trip to choose from a menu, with what its truck still has room for. */
export function TripItem({
  trip,
  onSelect,
}: {
  readonly trip: Trip;
  readonly onSelect: () => void;
}) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <span className="min-w-0 flex-1 truncate">
        {tripLabel(trip.tripNo)} · {trip.truckName}
      </span>
      <span
        className={cn(
          "tabular text-xs",
          trip.spotsUsed >= truckPallets(trip) ? "text-critical-ink" : "text-muted-foreground",
        )}
      >
        {freeSpaces(trip)}
      </span>
    </DropdownMenuItem>
  );
}
