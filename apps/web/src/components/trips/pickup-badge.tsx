import { TRIP_PICKUP_KIND_LABELS, type TripPickupKind } from "@rl-one/domain";
import { PackageOpenIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** "Collection stop" (or a quick stop's "Pick up" / "Drop off") as a badge, so it never reads as a delivery. */
export function PickupBadge({ kind = "collect" }: { readonly kind?: TripPickupKind }) {
  return (
    <Badge variant="outline" className="border-primary text-primary gap-1">
      <PackageOpenIcon className="size-3" />
      {kind === "collect" ? "Collection stop" : TRIP_PICKUP_KIND_LABELS[kind]}
    </Badge>
  );
}
