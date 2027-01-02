import { useAtomSet } from "@effect/atom-react";
import { TRIP_PICKUP_KIND_LABELS, type Trip, type TripPickup, tripLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PackageOpenIcon,
  PencilIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { PurchaseOrderLink } from "@/components/links";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatPlace, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { collectionKeys } from "@/rpc/collection-trips";
import { removeTripPickupMutation, tripsKey } from "@/rpc/trips";
import { PickupBadge } from "./pickup-badge";
import { pickupItemText, pickupQtyText, type TripRow, weightText } from "./trip-rows";

export { type TripRow, tripRows } from "./trip-rows";

/**
 * Collection stops on a delivery trip (docs/transport.md, "Collection stops"): a call at a
 * supplier among the drops to pick up purchase order lines on the way.
 */

/** What the stop is called: its supplier, or a quick stop's description. */
export const pickupName = (pickup: TripPickup) =>
  pickup.kind === "collect" ? (pickup.supplierName ?? "") : pickup.description;

/** What a collection stop is: the supplier, where, what to pick up, when. */
export function PickupSummary({
  pickup,
  extra,
}: {
  readonly pickup: TripPickup;
  readonly extra?: ReactNode;
}) {
  const { can } = useAccess();
  const quick = pickup.kind !== "collect";
  const place = quick
    ? pickup.collectFrom.lines.join(", ")
    : (formatPlace(pickup.collectFrom)[0] ?? "");
  const at =
    !quick && pickup.collectFrom.name !== pickup.supplierName ? pickup.collectFrom.name : "";
  return (
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <PickupBadge kind={pickup.kind} />
        <span className={cn("truncate", pickup.doneAt !== null && "line-through")}>
          {pickupName(pickup)}
          {at && <span className="text-muted-foreground font-normal"> · {at}</span>}
        </span>
        {pickup.doneAt !== null && <Badge variant="secondary">Done</Badge>}
      </p>
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        {place && <span>{place}</span>}
        {quick && pickup.collectFrom.contactName && (
          <span>Ask for {pickup.collectFrom.contactName}</span>
        )}
        {quick && pickup.collectFrom.phone && <span>{pickup.collectFrom.phone}</span>}
        {(!quick || pickup.pallets > 0) && (
          <span className="tabular">
            {pickup.kind === "dropoff" ? "Drops off" : "Picks up"} {pickup.pallets} pallet
            {pickup.pallets === 1 ? "" : "s"}
            {!quick &&
              `, ${pickup.weightLb === null ? "weight unknown" : weightText(pickup.weightLb, true)}`}
          </span>
        )}
        {pickup.arriveAt && <span className="tabular">ETA {pickup.arriveAt}</span>}
        {!pickup.location && can("contacts.view") && (
          <span className="text-warning-foreground inline-flex items-center gap-1">
            <TriangleAlertIcon className="size-3" />
            Not on the map: time not estimated
          </span>
        )}
        {extra}
      </p>
      <ul className="text-muted-foreground mt-0.5 text-xs">
        {pickup.collections.map((c) => (
          <li key={c.poLineId}>
            <PurchaseOrderLink poNo={c.poNo}>
              PO {c.poNo}/{c.lineNo}
            </PurchaseOrderLink>{" "}
            · {c.partNo ? `${pickupItemText(c)} ` : ""}
            {c.description} · {pickupQtyText(c.tripQty, c)} · {c.pallets} pallet
            {c.pallets === 1 ? "" : "s"}
            {c.collectedQty !== null && ` · collected ${qty(c.collectedQty)}`}
          </li>
        ))}
      </ul>
      {pickup.notes && <p className="text-muted-foreground text-xs">{pickup.notes}</p>}
    </div>
  );
}

/** A new collection stop on `trip`, or one of its stops to change. */
export type PickupTarget = { readonly trip: Trip; readonly pickup: TripPickup | null };

/** Where `rows` put each collection stop, for `setTripStops`. */
export const pickupPlaces = (rows: ReadonlyArray<TripRow>) => {
  let after = 0;
  const places: Array<{ pickupId: number; afterStops: number }> = [];
  for (const row of rows) {
    if (row.kind === "stop") after++;
    else places.push({ pickupId: row.pickup.pickupId, afterStops: after });
  }
  return places;
};

/** A collection stop on the trip card, with its own move, edit and remove buttons. */
export function PickupRow({
  trip,
  pickup,
  editable,
  first,
  last,
  onMove,
  onEdit,
}: {
  readonly trip: Trip;
  readonly pickup: TripPickup;
  readonly editable: boolean;
  readonly first: boolean;
  readonly last: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onEdit: () => void;
}) {
  const remove = useAtomSet(removeTripPickupMutation, { mode: "promiseExit" });
  const quick = pickup.kind !== "collect";
  const name = quick
    ? `the stop ${pickup.description}`
    : `the collection stop at ${pickup.supplierName}`;
  return (
    <li
      className="flex flex-wrap items-start gap-3 py-2"
      aria-label={
        quick
          ? `${TRIP_PICKUP_KIND_LABELS[pickup.kind]}: ${pickup.description}`
          : `Collection stop: ${pickup.supplierName}`
      }
    >
      <span className="border-primary text-primary flex size-6 shrink-0 items-center justify-center rounded-full border">
        <PackageOpenIcon className="size-3.5" />
      </span>
      <PickupSummary pickup={pickup} />
      {editable && (
        <div className="flex flex-wrap items-center gap-1">
          {/* A quick stop is changed on the delivery board. */}
          {!quick && (
            <Button variant="ghost" size="sm" className="h-8" onClick={onEdit}>
              <PencilIcon />
              Edit
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Move ${name} up`}
            disabled={first}
            onClick={() => onMove(-1)}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Move ${name} down`}
            disabled={last}
            onClick={() => onMove(1)}
          >
            <ArrowDownIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Take ${name} off ${tripLabel(trip.tripNo)}`}
            onClick={async () => {
              const exit = await remove({
                payload: { tripNo: trip.tripNo, pickupId: pickup.pickupId },
                reactivityKeys: [tripsKey, ...collectionKeys],
              });
              if (Exit.isFailure(exit))
                toast.error(describeExit(exit) ?? "Could not take the stop off");
            }}
          >
            <XIcon />
          </Button>
        </div>
      )}
    </li>
  );
}
