import type { Trip, TripLine } from "@rl-one/domain";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { Button } from "@/components/ui/button";

/** A square button at the end of a stop's row. */
export function RowButton(props: ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="icon" className="size-8" {...props} />;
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
