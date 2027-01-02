import { type GeoPoint, type Trip, type TripLine, tripLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { ArrowDownIcon, ArrowUpIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

/** A square button at the end of a stop's row. */
export function RowButton(props: ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="icon" className="size-8" {...props} />;
}

/** Beside a stop RL One has no location for, for those who may see where it is. */
export function NotOnMap({
  location,
  children,
}: {
  readonly location: GeoPoint | null;
  /** What follows from it. */
  readonly children?: ReactNode;
}) {
  const { can } = useAccess();
  if (location || !can("contacts.view")) return null;
  return (
    <span className="text-warning-foreground inline-flex items-center gap-1">
      <TriangleAlertIcon className="size-3" />
      Not on the map{children}
    </span>
  );
}

/** The buttons that move a stop earlier or later on its trip. */
export function MoveButtons({
  name,
  first,
  last,
  onMove,
}: {
  readonly name: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly onMove: (by: -1 | 1) => void;
}) {
  return (
    <>
      <RowButton aria-label={`Move ${name} up`} disabled={first} onClick={() => onMove(-1)}>
        <ArrowUpIcon />
      </RowButton>
      <RowButton aria-label={`Move ${name} down`} disabled={last} onClick={() => onMove(1)}>
        <ArrowDownIcon />
      </RowButton>
    </>
  );
}

/** `rows` with the one at `from` put at `to`. */
export const moved = <T,>(rows: ReadonlyArray<T>, from: number, to: number): ReadonlyArray<T> => {
  const next = rows.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Ships an order line planned on the trip; the customer's others on it start ticked. */
export function ShipLineButton({ trip, line }: { readonly trip: Trip; readonly line: TripLine }) {
  return (
    <ShipButton
      target={{
        customerCode: line.customerCode,
        orderNo: line.orderNo,
        lineNo: line.lineNo,
        salesOrderLineId: line.salesOrderLineId,
        callOffSeq: null,
        tripNo: trip.tripNo,
        onTrip: trip.status === "planned" ? trip.tripNo : null,
      }}
    />
  );
}

/** Deletes a trip, once it is asked; `remove` is its mutation. */
export function DeleteTripButton<E>({
  tripNo,
  description,
  remove,
  onDeleted,
}: {
  readonly tripNo: number;
  readonly description: string;
  readonly remove: () => Promise<Exit.Exit<unknown, E>>;
  readonly onDeleted?: () => void;
}) {
  const label = tripLabel(tripNo);
  return (
    <ConfirmButton
      size="sm"
      variant="ghost"
      aria-label={`Delete ${label}`}
      title={`Delete ${label}?`}
      description={description}
      confirmLabel="Delete trip"
      onConfirm={async () => {
        const exit = await remove();
        if (Exit.isSuccess(exit)) {
          toast.success(`${label} deleted`);
          onDeleted?.();
        }
        return exit;
      }}
    >
      <Trash2Icon />
      Delete
    </ConfirmButton>
  );
}
