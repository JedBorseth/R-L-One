import { useAtomSet } from "@effect/atom-react";
import {
  deliveryTimeText,
  type GeoPoint,
  type MapStop,
  minutesText,
  routeLinks,
  type Trip,
  type TripLine,
  type TripStatus,
  type TripStop,
  tripLabel,
  tripRoute,
  tripWarnings,
  truckPallets,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ClipboardListIcon,
  ListOrderedIcon,
  MapIcon,
  PackagePlusIcon,
  PencilIcon,
  PhoneIcon,
  PrinterIcon,
  SmartphoneIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RecordSheetButton } from "@/components/app/record-sheet";
import { RowCommentsButton } from "@/components/comments/comments-button";
import { ConfirmButton } from "@/components/confirm";
import { restrictionLabels } from "@/components/customers/delivery-address-dialog";
import { NotDeliveredButton } from "@/components/delivery/delivery-record-dialogs";
import { instructionsOf, OrderInstructionsText } from "@/components/delivery/order-instructions";
import { ShipButton, ShippedMark } from "@/components/despatch/ship-line-dialog";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { StatusBadge } from "@/components/status-badge";
import {
  PickupDialog,
  PickupRow,
  type PickupTarget,
  pickupPlaces,
  type TripRow,
  tripRows,
} from "@/components/trips/collection-stop";
import { MoveRestButton } from "@/components/trips/move-rest-button";
import { MoveStopMenu } from "@/components/trips/move-stop-menu";
import { timeOnTrip } from "@/components/trips/recorded-time";
import { leaveProblems, TripLeaveCheck } from "@/components/trips/trip-leave-check";
import { stopBols, unweighedText, weightText } from "@/components/trips/trip-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatPlace, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  deleteTripMutation,
  planOrderLinesMutation,
  setStopCalledMutation,
  setTripStatusMutation,
  setTripStopsMutation,
  tripsKey,
} from "@/rpc/trips";

/** Where Google Maps should go for a stop: its pin, else its address. */
export const mapStop = (stop: TripStop): MapStop | null =>
  stop.location ??
  ([...stop.deliverTo.lines, ...formatPlace(stop.deliverTo)].join(", ").trim() || null);

/** The town a stop is in, for a one-line summary. */
export const stopPlace = (stop: TripStop) => formatPlace(stop.deliverTo)[0] ?? "";

/** When it is to arrive, and its tags, as the delivery board says ("From the board to the driver"). */
export function DeliveryTime({
  of,
}: {
  readonly of: Pick<TripStop, "deliveryWindow" | "appointment" | "tags">;
}) {
  const time = deliveryTimeText(of);
  return (
    <>
      {time !== null && <span className="text-foreground font-medium">{time}</span>}
      {of.tags?.map((tag) => (
        <span key={tag} className="bg-muted text-foreground rounded px-1.5 font-medium">
          {tag}
        </span>
      ))}
    </>
  );
}

/** "250 of 500" of a stop that came up short; null when the driver counted nothing. */
const deliveredCount = (stop: TripStop) => {
  const short = stop.delivery?.shortLines ?? [];
  const lines = stop.lines ?? [];
  if (short.length === 0 || lines.length === 0) return null;
  const left = new Map(short.map((s) => [s.despatchLineId, s.delivered]));
  const sent = lines.reduce((sum, l) => sum + l.quantity, 0);
  return `${qty(lines.reduce((sum, l) => sum + (left.get(l.despatchLineId) ?? l.quantity), 0))} of ${qty(sent)}`;
};

/** What became of a stop: "4:28 p.m. · ZZ Dock · 250 of 500", with the note where it says why. */
const deliveredText = (
  stop: TripStop,
  delivery: NonNullable<TripStop["delivery"]>,
  tripDate: string,
) =>
  [
    timeOnTrip(delivery.capturedAt, tripDate),
    ...(delivery.receiverName === "" ? [] : [delivery.receiverName]),
    ...[deliveredCount(stop) ?? []].flat(),
    ...(delivery.outcome === "delivered" || delivery.note === "" ? [] : [delivery.note]),
  ].join(" · ");

/** What a stop is: who, where, when, how big. */
export function StopSummary({
  stop,
  tripDate = stop.despatchDate,
  extra,
}: {
  readonly stop: TripStop;
  /** The day of the trip it is on: a time on another day says its date. */
  readonly tripDate?: string;
  readonly extra?: ReactNode;
}) {
  const { can } = useAccess();
  const shipTo = stop.deliverTo.name !== stop.customerName ? stop.deliverTo.name : "";
  return (
    // Room for a name to read: what is beside it goes to the next line on a phone.
    <div className="min-w-0 flex-[1_1_12rem]">
      <p className="truncate font-medium">
        <CustomerLink code={stop.customerCode}>
          <span className="font-sans">{stop.customerName}</span>
        </CustomerLink>
        {shipTo && <span className="text-muted-foreground font-normal"> · {shipTo}</span>}
      </p>
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        {stop.customerPos.length > 0 && <span>PO {stop.customerPos.join(", ")}</span>}
        <DespatchLink despatchNo={stop.despatchNo}>BOL {stop.despatchNo}</DespatchLink>
        {stopPlace(stop) && <span>{stopPlace(stop)}</span>}
        {stop.blind && <Badge variant="outline">Blind</Badge>}
        <DeliveryTime of={stop} />
        <span className="tabular">
          {stop.spots} spot{stop.spots === 1 ? "" : "s"}
        </span>
        <span className="tabular">
          {stop.weightLb === null
            ? "weight unknown"
            : weightText(stop.weightLb, stop.weightEstimated)}
        </span>
        {!stop.location && can("contacts.view") && (
          <span className="text-warning-foreground inline-flex items-center gap-1">
            <TriangleAlertIcon className="size-3" />
            Not on the map
          </span>
        )}
        {stop.restrictions.map((r) => (
          <span key={r}>{restrictionLabels[r]}</span>
        ))}
        {extra}
        {stop.supplierDelivers && stop.delivery === null && (
          <span className="text-warning-ink font-medium">
            The supplier delivers this one: take it off the trip
          </span>
        )}
        {stop.offTripNo != null && (
          <span className="text-warning-ink font-medium">
            Shipped, not on a trip: taken off {tripLabel(stop.offTripNo)}
          </span>
        )}
        {stop.cameBack && (
          <span className="text-warning-ink">
            Came back
            {stop.cameBack.tripNo !== null && ` from ${tripLabel(stop.cameBack.tripNo)}`}:{" "}
            {stop.cameBack.note}
          </span>
        )}
        {stop.delivery && <span>{deliveredText(stop, stop.delivery, tripDate)}</span>}
      </p>
      <OrderInstructionsText
        instructions={stop.orderInstructions}
        className="text-info-ink text-xs"
      />
      {stop.driverNote && (
        <p className="text-info-ink text-xs whitespace-pre-line">Driver only: {stop.driverNote}</p>
      )}
    </div>
  );
}

/** Used against what the truck takes; red when over. `atLeast`: some of the load isn't counted. */
function LoadMeter({
  label,
  used,
  of,
  unit,
  atLeast = false,
}: {
  readonly label: string;
  readonly used: number;
  readonly of: number;
  readonly unit: string;
  readonly atLeast?: boolean;
}) {
  const over = used > of;
  const pct = Math.min(100, of > 0 ? (used / of) * 100 : 0);
  return (
    <div className="min-w-0 flex-1">
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className={cn("tabular", over && "text-destructive font-medium")}>
          {atLeast && "at least "}
          {qty(used)} / {qty(of)} {unit}
          {over && " · over"}
        </span>
      </div>
      <div className="bg-muted mt-1 h-1.5 overflow-hidden rounded-full" aria-hidden>
        <div
          className={cn("h-full rounded-full", over ? "bg-destructive" : "bg-primary")}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/**
 * The trip's status moves, named for what happened (Trello card 83), as collection trips are.
 * They only say where the truck is: shipping a line is its own Ship button.
 */
const NEXT: Record<
  TripStatus,
  ReadonlyArray<{ status: TripStatus; label: string; hint: string }>
> = {
  planned: [
    {
      status: "dispatched",
      label: "Truck has left",
      hint: "The truck is on its way: the trip goes Out and its stops are locked",
    },
  ],
  dispatched: [
    { status: "done", label: "Truck is back", hint: "The trip is Done" },
    {
      status: "planned",
      label: "Back to planned",
      hint: "Unlock the trip to change its stops",
    },
  ],
  done: [{ status: "dispatched", label: "Not back yet", hint: "The trip goes back to Out" }],
};

/** The trip's rows and hand-set spots as changed on screen, until the saved trip loads. */
interface StopChanges {
  readonly rows: ReadonlyArray<TripRow>;
  readonly spots: ReadonlyMap<number, number | null>;
}

export function TripCard({
  trip,
  picked = false,
  plant,
  canEdit,
  onEdit,
  comments,
}: {
  readonly trip: Trip;
  /** A link opened the day for this trip: it is picked out and scrolled to. */
  readonly picked?: boolean;
  readonly plant: GeoPoint | null;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
  /** How many comments the trip has, for its comment button. */
  readonly comments: number;
}) {
  const setStops = useAtomSet(setTripStopsMutation, { mode: "promiseExit" });
  const setStatus = useAtomSet(setTripStatusMutation, { mode: "promiseExit" });
  const setCalled = useAtomSet(setStopCalledMutation, { mode: "promiseExit" });
  const remove = useAtomSet(deleteTripMutation, { mode: "promiseExit" });
  const planLines = useAtomSet(planOrderLinesMutation, { mode: "promiseExit" });
  const label = tripLabel(trip.tripNo);
  const unweighed = unweighedText(trip);
  const warnings = tripWarnings(trip);
  const left = trip.stops.filter((s) => s.delivery === null && s.cancelled !== true).length;
  const editable = canEdit && trip.status === "planned";
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (picked) cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  const report = (exit: Exit.Exit<unknown, unknown>, done?: string) => {
    if (Exit.isSuccess(exit)) {
      if (done) toast.success(done);
    } else toast.error(describeExit(exit) ?? "Could not change the trip");
  };

  const { can, canCall } = useAccess();
  const [leaveCheck, setLeaveCheck] = useState(false);
  const changeStatus = async (n: { readonly status: TripStatus; readonly label: string }) =>
    report(
      await setStatus({
        payload: { tripNo: trip.tripNo, status: n.status },
        reactivityKeys: [tripsKey],
      }),
      `${label}: ${n.label.toLowerCase()}`,
    );

  // Delivery and collection stops move among each other (docs/transport.md, "Collection stops").
  // A change shows at once and is saved after those before it, so the next press starts from it.
  const [changed, setChanged] = useState<StopChanges | null>(null);
  const latest = useRef<StopChanges | null>(null);
  const saving = useRef(false);
  // The stops as last saved here, until the saved trip has loaded.
  const known = useRef<ReadonlyArray<number> | null>(null);
  const rows = changed?.rows ?? tripRows(trip);
  const saveRows = async (
    next: ReadonlyArray<TripRow>,
    spots?: readonly [number, number | null],
  ) => {
    const all = new Map(latest.current?.spots);
    if (spots) all.set(...spots);
    latest.current = { rows: next, spots: all };
    setChanged(latest.current);
    if (saving.current) return;
    saving.current = true;
    let seen = known.current ?? trip.stops.map((s) => s.despatchNo);
    let sent: StopChanges | null = null;
    while (latest.current !== null && latest.current !== sent) {
      sent = latest.current;
      const stops = sent.rows.flatMap((r) => (r.kind === "stop" ? [r.stop.despatchNo] : []));
      const picked = sent.spots;
      const exit = await setStops({
        payload: {
          tripNo: trip.tripNo,
          stops: stops.map((despatchNo) => ({
            despatchNo,
            ...(picked.has(despatchNo) ? { spots: picked.get(despatchNo) ?? null } : {}),
          })),
          pickups: pickupPlaces(sent.rows),
          seen,
        },
        reactivityKeys: [tripsKey],
      });
      if (Exit.isFailure(exit)) {
        latest.current = null;
        setChanged(null);
        known.current = null;
        report(exit);
        break;
      }
      seen = stops;
      known.current = stops;
    }
    saving.current = false;
  };
  // The saved trip has loaded: show it.
  useEffect(() => {
    if (saving.current) return;
    latest.current = null;
    known.current = null;
    setChanged(null);
  }, [trip]);
  const [pickupTarget, setPickupTarget] = useState<PickupTarget | null>(null);
  const bolNos = stopBols(trip.stops);
  const canPrintBols = canCall("getDespatch");
  const canMoveRest = canCall("moveRestOfTrip");
  const move = (from: number, to: number) => {
    const next = rows.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    void saveRows(next);
  };

  // Its BOLs, stops and the order lines planned on it, from the plant and back (Trello card
  // 82: a trip planned on the delivery board has no BOLs yet, and the link showed the plant only).
  const route = routeLinks(plant, tripRoute(trip));
  /** Stops RL One has no location for: they are in no time or distance (Plan the day asks). */
  const unmapped = tripRoute(trip).filter((s) => s.location === null).length;

  return (
    <article
      aria-label={label}
      aria-current={picked ? "true" : undefined}
      ref={cardRef}
      className={cn(
        "bg-card text-card-foreground shadow-card flex min-w-0 flex-col gap-3 rounded-xl p-4",
        picked && "ring-primary ring-2",
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold">
            <span className="font-mono">{label}</span>
            <span className="truncate">{trip.truckName}</span>
            <StatusBadge status={trip.status} kind="trip" />
          </h2>
          <p className="text-muted-foreground text-sm">
            {trip.driverName ?? "No driver yet"}
            {trip.estimate && (
              <span className="tabular">
                {" "}
                · {trip.estimate.leavesAt}–{trip.estimate.backAt}
                {trip.estimate.backNextDay && " the next day"} · about {qty(trip.estimate.totalKm)}{" "}
                km
              </span>
            )}
            {plant && unmapped > 0 && (
              <span className="text-warning-ink">
                {" "}
                ·{" "}
                {trip.estimate
                  ? `not counting ${unmapped} ${unmapped === 1 ? "stop" : "stops"} not on the map`
                  : "no times or distance: its addresses aren't on the map"}
              </span>
            )}
          </p>
          {trip.notes && <p className="text-muted-foreground text-xs">{trip.notes}</p>}
        </div>
        <div className="flex items-center gap-1">
          <RowCommentsButton
            kind="trip"
            recordKey={trip.tripNo}
            title={`Trip ${label} · ${trip.truckName}`}
            count={comments}
            anchor={`trip-${trip.tripNo}-`}
          />
          <RecordSheetButton kind="trip" recordKey={trip.tripNo} title={`Trip ${label}`} />
          {editable && (
            <Button variant="ghost" size="sm" aria-label={`Edit ${label}`} onClick={onEdit}>
              <PencilIcon />
              Edit
            </Button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap gap-4">
        <LoadMeter
          label={
            trip.stackHigh > 1
              ? `Pallet spaces (${trip.floorSpots} on the floor, ${trip.stackHigh} high)`
              : "Pallet spaces"
          }
          used={trip.spotsUsed}
          of={truckPallets(trip)}
          unit=""
        />
        <LoadMeter
          label={trip.weightEstimated ? "Weight (estimated)" : "Weight"}
          used={trip.weightLb}
          of={trip.maxWeightLb}
          unit="lb"
          atLeast={unweighed !== null}
        />
      </div>
      {unweighed !== null && (
        <p className="bg-warning-soft text-warning-ink flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
          <span>
            <span className="font-medium">Weight unknown for {unweighed}.</span> The load weighs
            more than this shows. Put the gross weight on the BOL, or the board grade's weight in
            Setup &gt; Board grades.
          </span>
        </p>
      )}
      {trip.restrictionProblems.length > 0 && (
        <ul className="text-destructive space-y-0.5 text-xs" aria-label="Delivery restrictions">
          {trip.restrictionProblems.map((p) => (
            <li
              key={`${p.despatchNo ?? ""}-${p.salesOrderLineId ?? ""}-${p.restriction}`}
              className="flex items-center gap-1"
            >
              <TriangleAlertIcon className="size-3 shrink-0" />
              {p.despatchNo !== null ? `BOL ${p.despatchNo}` : "A planned line"} for{" "}
              {p.customerName} needs {restrictionLabels[p.restriction].toLowerCase()}:{" "}
              {trip.truckName} doesn't have one.
            </li>
          ))}
        </ul>
      )}
      {warnings.map((warning) => (
        <p
          key={warning}
          className="bg-warning-soft text-warning-ink flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs"
        >
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
          {warning}
        </p>
      ))}
      {trip.estimate && trip.estimate.lateStops > 0 && (
        <p className="text-destructive text-xs">
          {trip.estimate.lateStops} stop{trip.estimate.lateStops === 1 ? "" : "s"} may miss
          {trip.estimate.lateStops === 1 ? " its" : " their"} delivery window.
        </p>
      )}

      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No stops yet.</p>
      ) : (
        <ol className="divide-y">
          {rows.map((row, i) => {
            if (row.kind === "pickup")
              return (
                <PickupRow
                  key={`pickup-${row.pickup.pickupId}`}
                  trip={trip}
                  pickup={row.pickup}
                  editable={editable}
                  first={i === 0}
                  last={i === rows.length - 1}
                  onMove={(by) => move(i, i + by)}
                  onEdit={() => setPickupTarget({ trip, pickup: row.pickup })}
                />
              );
            const stop = row.stop;
            return (
              <li key={stop.despatchNo} className="flex flex-wrap items-start gap-3 py-2">
                <span className="bg-muted flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium">
                  {stop.seq}
                </span>
                <StopSummary
                  stop={stop}
                  tripDate={trip.tripDate}
                  extra={
                    <>
                      {stop.arriveAt && stop.delivery === null && (
                        <span className="tabular">ETA {stop.arriveAt}</span>
                      )}
                      {stop.lateMinutes > 0 && (
                        <Badge variant="destructive">{minutesText(stop.lateMinutes)} late</Badge>
                      )}
                    </>
                  }
                />
                <div className="flex flex-wrap items-center gap-1">
                  {/* Where a planned line has its Ship button: this one has shipped. */}
                  {stop.delivery === null ? (
                    <ShippedMark despatchNo={stop.despatchNo} />
                  ) : (
                    <StatusBadge status={stop.delivery.outcome} kind="delivery" />
                  )}
                  {canEdit && trip.status !== "planned" && stop.delivery === null && (
                    <NotDeliveredButton
                      tripNo={trip.tripNo}
                      despatchNo={stop.despatchNo}
                      customerName={stop.customerName}
                    />
                  )}
                  {stop.callAhead && (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                    <label
                      className="flex items-center gap-1.5 text-xs"
                      title={stop.callAheadNote || "Phone before arriving"}
                    >
                      <Checkbox
                        checked={stop.calledAt !== null}
                        disabled={!canEdit}
                        aria-label={`Called ahead for BOL ${stop.despatchNo}`}
                        onCheckedChange={async (checked) =>
                          report(
                            await setCalled({
                              payload: {
                                tripNo: trip.tripNo,
                                despatchNo: stop.despatchNo,
                                called: checked === true,
                              },
                              reactivityKeys: [tripsKey],
                            }),
                          )
                        }
                      />
                      <PhoneIcon className="size-3" />
                      Call ahead
                    </label>
                  )}
                  {editable && (
                    <>
                      <Input
                        type="number"
                        min={1}
                        max={60}
                        className="h-8 w-16"
                        aria-label={`Spots for BOL ${stop.despatchNo}`}
                        defaultValue={stop.spots}
                        key={`${stop.despatchNo}-${stop.spots}`}
                        onBlur={(e) => {
                          const spots = Number(e.currentTarget.value);
                          if (!Number.isInteger(spots) || spots < 1 || spots > 60) {
                            e.currentTarget.value = String(stop.spots);
                            toast.error("Floor spots: a whole number from 1 to 60");
                            return;
                          }
                          if (spots === stop.spots) return;
                          void saveRows(rows, [
                            stop.despatchNo,
                            spots === stop.pallets ? null : spots,
                          ]);
                        }}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={`Move BOL ${stop.despatchNo} up`}
                        disabled={i === 0}
                        onClick={() => move(i, i - 1)}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={`Move BOL ${stop.despatchNo} down`}
                        disabled={i === rows.length - 1}
                        onClick={() => move(i, i + 1)}
                      >
                        <ArrowDownIcon />
                      </Button>
                      {stop.delivery === null && (
                        <MoveStopMenu
                          despatchNo={stop.despatchNo}
                          tripNo={trip.tripNo}
                          from={trip.tripDate}
                        />
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        aria-label={`Take BOL ${stop.despatchNo} off ${label}`}
                        onClick={() => void saveRows(rows.filter((r) => r !== row))}
                      >
                        <XIcon />
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {editable && (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => setPickupTarget({ trip, pickup: null })}
        >
          <PackagePlusIcon />
          Add collection stop
        </Button>
      )}
      <PickupDialog target={pickupTarget} onOpenChange={(open) => !open && setPickupTarget(null)} />

      {trip.lines.length > 0 && (
        <section aria-label={`Order lines planned on ${label}`} className="grid gap-1">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-[0.06em] uppercase">
            Planned, not shipped yet ({trip.lines.length})
          </h3>
          <ul className="divide-y">
            {trip.lines.map((line) => (
              <li key={line.salesOrderLineId} className="flex flex-wrap items-center gap-3 py-2">
                <PlannedLineSummary line={line} />
                {/*
                 * Ship it from here (Trello card 83): the customer's other lines on the trip
                 * going to the same address start ticked, as OrderlineBOX's trip "Desp" did.
                 */}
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
                {editable && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Take order ${line.orderNo}/${line.lineNo} off ${label}`}
                    onClick={async () =>
                      report(
                        await planLines({
                          payload: { tripNo: null, salesOrderLineIds: [line.salesOrderLineId] },
                          reactivityKeys: [tripsKey],
                        }),
                      )
                    }
                  >
                    <XIcon />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link
            to="/trips/$tripNo/print"
            params={{ tripNo: String(trip.tripNo) }}
            search={{ doc: "pick" }}
          >
            <ClipboardListIcon />
            Pick list
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link
            to="/trips/$tripNo/print"
            params={{ tripNo: String(trip.tripNo) }}
            search={{ doc: "drop" }}
          >
            <ListOrderedIcon />
            Drop list
          </Link>
        </Button>
        {canPrintBols && bolNos.length > 0 && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/despatches/print" search={{ nos: bolNos.join(",") }}>
              <PrinterIcon />
              Print {bolNos.length === 1 ? "BOL" : `${bolNos.length} BOLs`}
            </Link>
          </Button>
        )}
        {canEdit && trip.driverCode && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/driver" search={{ driver: trip.driverCode, date: trip.tripDate }}>
              <SmartphoneIcon />
              Driver view
            </Link>
          </Button>
        )}
        {route.urls.map((url, i) => (
          <Button key={url} variant="outline" size="sm" asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <MapIcon />
              {route.urls.length === 1 ? "Open in Google Maps" : `Google Maps, leg ${i + 1}`}
            </a>
          </Button>
        ))}
        {canMoveRest && trip.status === "dispatched" && left > 0 && (
          <MoveRestButton trip={trip} left={left} />
        )}
        {canEdit &&
          NEXT[trip.status].map((n) => (
            <Button
              key={n.status}
              size="sm"
              variant={n.status === "planned" ? "ghost" : "default"}
              title={n.hint}
              onClick={() => {
                // Truck has left asks first when something about the load is wrong.
                if (n.status === "dispatched" && trip.status === "planned" && leaveProblems(trip))
                  setLeaveCheck(true);
                else void changeStatus(n);
              }}
            >
              {n.label}
            </Button>
          ))}
        {editable && (
          <ConfirmButton
            size="sm"
            variant="ghost"
            aria-label={`Delete ${label}`}
            title={`Delete ${label}?`}
            description={
              trip.stops.length > 0
                ? `Its ${trip.stops.length} ${trip.stops.length === 1 ? "BOL goes" : "BOLs go"} back to Waiting for a trip.`
                : "It has no BOLs on it."
            }
            confirmLabel="Delete trip"
            onConfirm={async () => {
              const exit = await remove({
                payload: { tripNo: trip.tripNo },
                reactivityKeys: [tripsKey],
              });
              if (Exit.isSuccess(exit)) toast.success(`${label} deleted`);
              return exit;
            }}
          >
            <Trash2Icon />
            Delete
          </ConfirmButton>
        )}
      </footer>
      <TripLeaveCheck
        trip={trip}
        open={leaveCheck}
        onOpenChange={setLeaveCheck}
        onLeave={() => void changeStatus(NEXT.planned[0]!)}
      />
      {route.skipped.length > 0 && can("contacts.view") && (
        <p className="text-muted-foreground text-xs" data-maps-skipped>
          Not in Google Maps (no address): {route.skipped.join(", ")}
        </p>
      )}
    </article>
  );
}

/** An order line planned onto a trip: who, what, how much, due when. */
export function PlannedLineSummary({ line }: { readonly line: TripLine }) {
  const shipTo = line.deliverTo.name !== line.customerName ? line.deliverTo.name : "";
  const place = formatPlace(line.deliverTo)[0] ?? "";
  return (
    <div className="min-w-0 flex-1">
      <p className="truncate font-medium">
        {line.customerName}
        {shipTo && <span className="text-muted-foreground font-normal"> · {shipTo}</span>}
      </p>
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        {line.customerPo && <span>PO {line.customerPo}</span>}
        <OrderLink orderNo={line.orderNo}>
          Order {line.orderNo}/{line.lineNo}
        </OrderLink>
        <span>{line.partNo}</span>
        {place && <span>{place}</span>}
        <span>Due {formatDate(line.dueOn)}</span>
        <DeliveryTime of={line} />
        <span className="tabular">{qty(line.quantity)}</span>
        <span className="tabular">
          {line.pallets} pallet{line.pallets === 1 ? "" : "s"}
        </span>
        <span className="tabular">
          {line.weightLb === null ? "weight unknown" : weightText(line.weightLb, true)}
        </span>
        {line.restrictions.map((r) => (
          <span key={r}>{restrictionLabels[r]}</span>
        ))}
      </p>
      <OrderInstructionsText
        instructions={instructionsOf([line])}
        className="text-info-ink text-xs"
      />
    </div>
  );
}
