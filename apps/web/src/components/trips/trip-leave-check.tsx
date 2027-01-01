import { type Trip, tripClashText, tripLabel, truckPallets } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { tripRows } from "@/components/trips/collection-stop";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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

/**
 * Asked before Truck has left when `leaveProblems` finds something: the unshipped lines, each
 * with its Ship button, then Go back or leave anyway. A trip with no stops can't leave (the
 * server refuses it), so then there is only Go back.
 */
export function TripLeaveCheck({
  trip,
  open,
  onOpenChange,
  onLeave,
}: {
  readonly trip: Trip;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onLeave: () => void;
}) {
  const label = tripLabel(trip.tripNo);
  const problems = leaveProblems(trip);
  const noStops = problems?.noStops ?? false;
  const lines = problems?.lines ?? [];
  const load = problems?.load ?? [];
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <TriangleAlertIcon className="text-warning-foreground size-5 shrink-0" />
            {noStops
              ? `${label} has no stops`
              : lines.length > 0
                ? `${label} has lines not shipped`
                : `Check ${label} before it leaves`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {noStops
              ? "The truck can't leave without a stop: ship its planned lines so their BOLs go on the trip, or add a collection stop."
              : lines.length === 0
                ? "Change the load, the truck or the driver first, or let the truck leave as it is."
                : lines.length === 1
                  ? "This order line is planned on the trip but hasn't shipped, so it has no BOL and won't go on the truck. Ship it first, or let the truck leave without it."
                  : `These ${lines.length} order lines are planned on the trip but haven't shipped, so they have no BOL and won't go on the truck. Ship them first, or let the truck leave without them.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {load.length > 0 && (
          <ul
            className="bg-warning-soft text-warning-ink space-y-1 rounded-lg px-3.5 py-3 text-sm"
            aria-label={`Wrong with ${label}`}
          >
            {load.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        {lines.length > 0 && (
          <div className="max-h-[50vh] overflow-y-auto">
            <Table aria-label={`Lines not shipped on ${label}`}>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead className="hidden sm:table-cell">Item</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>
                    <span className="sr-only">Ship</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <TableRow key={line.salesOrderLineId}>
                    <TableCell className="whitespace-nowrap">
                      <OrderLink orderNo={line.orderNo}>
                        {line.orderNo}/{line.lineNo}
                      </OrderLink>
                    </TableCell>
                    <TableCell className="font-mono">{line.customerCode}</TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <OneLine className="max-w-40">{line.partNo}</OneLine>
                    </TableCell>
                    <TableCell className="tabular text-right">{qty(line.quantity)}</TableCell>
                    {/*
                     * Ship opens its dialog over the day, so this one closes first; press Truck
                     * has left again once it has shipped.
                     */}
                    <TableCell
                      className="text-right"
                      onClickCapture={(e) => {
                        if ((e.target as HTMLElement).closest("button")) onOpenChange(false);
                      }}
                    >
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
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Go back</AlertDialogCancel>
          {!noStops && (
            <AlertDialogAction variant="destructive" onClick={onLeave}>
              Truck has left anyway
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
