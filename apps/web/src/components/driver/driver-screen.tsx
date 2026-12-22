import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CollectionTrip,
  DELIVERY_OUTCOME_LABELS,
  type DeliveryOutcome,
  type DriverDay,
  deliveryWindowLabel,
  type GeoPoint,
  type IsoDate,
  type MapStop,
  mapsRouteUrls,
  mapsStopUrl,
  TRIP_PICKUP_KIND_LABELS,
  type Trip,
  type TripCollection,
  type TripPickup,
  type TripStopOnTrip,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  CameraIcon,
  CheckCircle2Icon,
  CloudOffIcon,
  MapPinIcon,
  NavigationIcon,
  PackageOpenIcon,
  PhoneIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { mapPickup, PickupBadge, tripRows } from "@/components/trips/collection-stop";
import { mapStop } from "@/components/trips/trip-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { dateTime, formatNumber, formatPlace, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { collectionKeys } from "@/rpc/collection-trips";
import { driversAtom, transportSettingsAtom } from "@/rpc/transport";
import { tripsKey } from "@/rpc/trips";
import { RlOneClient } from "@/rpc-client";
import {
  cacheDay,
  cachedDay,
  fromBase64,
  type QueuedDelivery,
  readQueue,
  toBase64,
  writeQueue,
} from "./device";
import { drawReceipt, loadPhoto } from "./receipt";
import { SignaturePad, type SignaturePadHandle } from "./signature-pad";

export const driverKey = "driver";

const recordDeliveryMutation = RlOneClient.mutation("recordDelivery");
const markStopCalledMutation = RlOneClient.mutation("markStopCalled");
const confirmCollectionMutation = RlOneClient.mutation("confirmCollection");
const markQuickStopDoneMutation = RlOneClient.mutation("markQuickStopDone");

/** A stop that is not a drop is done: a quick stop ticked, a collection stop collected. */
const pickupDone = (p: TripPickup) =>
  p.kind === "collect" ? p.collections.every((c) => c.collectedQty !== null) : p.doneAt !== null;

/** Errors the server gives for a delivery it will never take: don't send it again. */
const REFUSALS = new Set(["NotFound", "InvalidState", "ValidationFailed", "Forbidden"]);

const OUTCOMES: ReadonlyArray<DeliveryOutcome> = ["delivered", "short", "damaged", "refused"];

const time = (d: Date) => d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

type Screen =
  | { readonly kind: "list" }
  | { readonly kind: "deliver"; readonly trip: Trip; readonly stop: TripStopOnTrip }
  | {
      readonly kind: "done";
      readonly trip: Trip;
      readonly stop: TripStopOnTrip;
      readonly sent: boolean;
    };

/**
 * The driver's phone (docs/transport.md, "Driver mode"): today's stops in order, with
 * navigate, call and the call-ahead tick, and the delivery screen: who received it, how it
 * went, a signature, a photo and where the phone was. Signed deliveries wait on the phone
 * until they are sent, so a dead spot never loses one.
 */
export function DriverScreen({
  account,
  canCover,
  driverParam,
  dateParam,
  onDriverChange,
  onSignOut,
}: {
  readonly account: string;
  readonly canCover: boolean;
  readonly driverParam: string | undefined;
  readonly dateParam: string | undefined;
  readonly onDriverChange: (code: string | undefined) => void;
  readonly onSignOut: () => void;
}) {
  const date = dateParam ?? todayIso();
  const payload = {
    date: date as IsoDate,
    ...(driverParam ? { driverCode: driverParam } : {}),
  };
  const atom = RlOneClient.query("getDriverDay", payload, {
    reactivityKeys: [driverKey, tripsKey],
  });
  const result = useAtomValue(atom);
  const cacheKey = `${date}:${driverParam ?? ""}`;
  const live = AsyncResult.isSuccess(result) ? result.value : null;
  useEffect(() => {
    if (live) cacheDay(account, cacheKey, live);
  }, [live, account, cacheKey]);
  const offline = AsyncResult.isFailure(result);
  const day: DriverDay | null = live ?? (offline ? cachedDay(account, cacheKey) : null);
  const settings = AsyncResult.getOrElse(useAtomValue(transportSettingsAtom), () => null);

  const [screen, setScreen] = useState<Screen>({ kind: "list" });
  const queue = useDeliveryQueue(account);

  const stops = useMemo(
    () => (day?.trips ?? []).flatMap((t) => t.stops.map((s) => ({ trip: t, stop: s }))),
    [day],
  );
  const isDone = (s: TripStopOnTrip) =>
    s.delivery !== null || queue.items.some((q) => q.despatchNo === s.despatchNo);
  // After a delivery, the next stop is the next one on the same trip, then any other.
  const doneTrip = screen.kind === "done" ? screen.trip.tripNo : null;
  const next =
    stops.find((x) => x.trip.tripNo === doneTrip && !isDone(x.stop)) ??
    stops.find((x) => !isDone(x.stop));
  // A collection stop that comes before that next drop on the trip just delivered.
  const nextPickup = (() => {
    if (screen.kind !== "done") return undefined;
    const rows = tripRows(screen.trip);
    const from = rows.findIndex(
      (r) => r.kind === "stop" && r.stop.despatchNo === screen.stop.despatchNo,
    );
    for (const r of rows.slice(from + 1)) {
      if (r.kind === "stop" && !isDone(r.stop)) return undefined;
      if (r.kind === "pickup" && !pickupDone(r.pickup)) return r.pickup;
    }
    return undefined;
  })();

  return (
    <div className="bg-muted/40 min-h-dvh">
      <div className="mx-auto grid max-w-2xl gap-4 p-3 pb-16 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">Driver mode</h1>
            <p className="text-muted-foreground text-sm">
              {day?.driver ? day.driver.name : "No driver"} ·{" "}
              {new Date(`${date}T12:00:00`).toLocaleDateString("en-CA", {
                weekday: "long",
                month: "short",
                day: "numeric",
              })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canCover && <DriverPicker value={driverParam} onChange={onDriverChange} />}
            {canCover && (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/trips">Trips</Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onSignOut}>
              Sign out
            </Button>
          </div>
        </header>

        {offline && (
          <div
            role="status"
            className="bg-warning/15 text-warning-foreground flex items-center gap-2 rounded-lg p-3 text-sm"
          >
            <CloudOffIcon className="size-4 shrink-0" />
            No connection. {day ? "These are the stops this phone last loaded." : ""}
          </div>
        )}
        <QueueBanner queue={queue} />

        {screen.kind === "deliver" && (
          <DeliveryForm
            trip={screen.trip}
            stop={screen.stop}
            driverName={day?.driver?.name ?? ""}
            onCancel={() => setScreen({ kind: "list" })}
            onSigned={async (item) => {
              const sent = await queue.add(item);
              setScreen({ kind: "done", trip: screen.trip, stop: screen.stop, sent });
              window.scrollTo(0, 0);
            }}
          />
        )}

        {screen.kind === "done" && (
          <section
            role="status"
            className="bg-card shadow-card grid justify-items-center gap-3 rounded-xl p-6 text-center"
          >
            <CheckCircle2Icon className="text-success size-12" />
            <h2 className="text-xl font-semibold">Delivered</h2>
            <p>{screen.stop.customerName}</p>
            <p className="text-muted-foreground text-sm">
              {screen.sent
                ? "Signed and sent to the office."
                : "Saved on this phone. It goes to the office by itself when there is signal."}
            </p>
            <div className="grid w-full gap-2">
              {nextPickup ? (
                <Button size="lg" className="h-12" onClick={() => setScreen({ kind: "list" })}>
                  {nextPickup.kind === "collect"
                    ? `Next: collect from ${nextPickup.supplierName}`
                    : `Next: ${TRIP_PICKUP_KIND_LABELS[nextPickup.kind].toLowerCase()} ${nextPickup.description}`}
                </Button>
              ) : next ? (
                <Button
                  size="lg"
                  className="h-12"
                  onClick={() => setScreen({ kind: "deliver", trip: next.trip, stop: next.stop })}
                >
                  Next stop: {next.stop.customerName}
                </Button>
              ) : (
                <p className="font-medium">All of today's stops are done.</p>
              )}
              <Button
                variant="outline"
                size="lg"
                className="h-12"
                onClick={() => setScreen({ kind: "list" })}
              >
                All stops
              </Button>
            </div>
          </section>
        )}

        {screen.kind === "list" &&
          (day === null ? (
            <p className="text-muted-foreground p-6 text-center text-sm">
              {AsyncResult.isInitial(result) ? "Loading today's stops…" : "Nothing loaded yet."}
            </p>
          ) : day.driver === null ? (
            <p className="bg-card rounded-xl p-6 text-sm">
              This account is not set up as a driver. The office adds your work email to your driver
              in Setup &gt; Transport.
            </p>
          ) : day.trips.length === 0 && day.collectionTrips.length === 0 ? (
            <p className="bg-card rounded-xl p-6 text-center text-sm">No trips for you today.</p>
          ) : (
            [
              ...day.trips.map((trip) => (
                <TripStops
                  key={trip.tripNo}
                  trip={trip}
                  offline={offline}
                  plant={settings?.plantLocation ?? null}
                  isDone={isDone}
                  queued={(no) => queue.items.find((q) => q.despatchNo === no)}
                  onDeliver={(stop) => {
                    setScreen({ kind: "deliver", trip, stop });
                    window.scrollTo(0, 0);
                  }}
                />
              )),
              ...day.collectionTrips.map((trip) => (
                <CollectionStops key={trip.tripNo} trip={trip} offline={offline} />
              )),
            ]
          ))}
      </div>
    </div>
  );
}

function DriverPicker({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (code: string | undefined) => void;
}) {
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const MINE = "__mine";
  return (
    <Select value={value ?? MINE} onValueChange={(v) => onChange(v === MINE ? undefined : v)}>
      <SelectTrigger className="h-9 w-48" aria-label="Driver">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MINE}>My own trips</SelectItem>
        {drivers.map((d) => (
          <SelectItem key={d.code} value={d.code}>
            {d.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TripStops({
  trip,
  offline,
  plant,
  isDone,
  queued,
  onDeliver,
}: {
  readonly trip: Trip;
  readonly offline: boolean;
  readonly plant: GeoPoint | null;
  readonly isDone: (stop: TripStopOnTrip) => boolean;
  readonly queued: (despatchNo: number) => QueuedDelivery | undefined;
  readonly onDeliver: (stop: TripStopOnTrip) => void;
}) {
  const markCalled = useAtomSet(markStopCalledMutation, { mode: "promiseExit" });
  // The tick shows at once; the server catches up.
  const [ticked, setTicked] = useState<Readonly<Record<number, boolean>>>({});
  // Collection stops come in their place among the drops (docs/transport.md, "Collection stops").
  const rows = tripRows(trip);
  const collected = pickupDone;
  const route = plant
    ? mapsRouteUrls([
        plant,
        ...rows
          .map((r) =>
            r.kind === "stop"
              ? isDone(r.stop)
                ? null
                : mapStop(r.stop)
              : collected(r.pickup)
                ? null
                : mapPickup(r.pickup),
          )
          .filter((s): s is MapStop => s !== null),
        plant,
      ])
    : [];
  const left =
    trip.stops.filter((s) => !isDone(s)).length + trip.pickups.filter((p) => !collected(p)).length;
  const total = trip.stops.length + trip.pickups.length;
  return (
    <section aria-label={tripLabel(trip.tripNo)} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          <span className="font-mono">{tripLabel(trip.tripNo)}</span> · {trip.truckName}
        </h2>
        <span className="text-muted-foreground text-sm">
          {left === 0
            ? trip.pickups.length > 0
              ? "All done"
              : "All delivered"
            : `${left} of ${total} to go`}
          {trip.estimate && ` · leaves ${trip.estimate.leavesAt}`}
        </span>
      </div>
      {left > 0 &&
        route.map((url, i) => (
          <Button key={url} variant="outline" size="lg" className="h-12" asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <NavigationIcon />
              {route.length === 1 ? "Navigate the trip" : `Navigate the trip, leg ${i + 1}`}
            </a>
          </Button>
        ))}
      <ol className="grid gap-3">
        {rows.map((row) => {
          if (row.kind === "pickup" && row.pickup.kind !== "collect")
            return (
              <QuickStop
                key={`pickup-${row.pickup.pickupId}`}
                tripNo={trip.tripNo}
                stop={row.pickup}
                offline={offline}
              />
            );
          if (row.kind === "pickup")
            return (
              <PickupStop
                key={`pickup-${row.pickup.pickupId}`}
                tripNo={trip.tripNo}
                pickup={row.pickup}
                offline={offline}
              />
            );
          const stop = row.stop;
          const done = isDone(stop);
          const waiting = queued(stop.despatchNo);
          const place = mapStop(stop);
          const address = [...stop.deliverTo.lines, ...formatPlace(stop.deliverTo)];
          return (
            <li
              key={stop.despatchNo}
              aria-label={`Stop ${stop.seq}: ${stop.customerName}`}
              className={cn("bg-card shadow-card grid gap-3 rounded-xl p-4", done && "opacity-70")}
            >
              <div className="flex items-start gap-3">
                <span className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-full font-semibold">
                  {stop.seq}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{stop.customerName}</p>
                  {stop.deliverTo.name !== stop.customerName && (
                    <p className="text-sm">{stop.deliverTo.name}</p>
                  )}
                  {address.length > 0 && (
                    <p className="text-muted-foreground text-sm">{address.join(", ")}</p>
                  )}
                  {stop.deliverTo.contactName && (
                    <p className="text-sm">Ask for {stop.deliverTo.contactName}</p>
                  )}
                  <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-sm">
                    {stop.customerPos.length > 0 && <span>PO {stop.customerPos.join(", ")}</span>}
                    <span>BOL {stop.despatchNo}</span>
                    <span>
                      {stop.pallets} pallet{stop.pallets === 1 ? "" : "s"}
                    </span>
                    {stop.deliveryWindow !== "any" && (
                      <span>{deliveryWindowLabel(stop.deliveryWindow)}</span>
                    )}
                    {stop.arriveAt && <span>ETA {stop.arriveAt}</span>}
                  </p>
                </div>
              </div>
              {stop.deliveryInstructions && (
                <p className="bg-muted rounded-md p-2 text-sm">{stop.deliveryInstructions}</p>
              )}
              {stop.callAhead && !done && (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                <label className="bg-warning/15 flex items-start gap-3 rounded-md p-3 text-sm">
                  <Checkbox
                    className="mt-0.5 size-5"
                    checked={ticked[stop.despatchNo] ?? stop.calledAt !== null}
                    aria-label={`Called ${stop.customerName}`}
                    onCheckedChange={(checked) => {
                      setTicked((prev) => ({ ...prev, [stop.despatchNo]: checked === true }));
                      void markCalled({
                        payload: {
                          tripNo: trip.tripNo,
                          despatchNo: stop.despatchNo,
                          called: checked === true,
                        },
                        reactivityKeys: [driverKey, tripsKey],
                      });
                    }}
                  />
                  <span>
                    <span className="font-medium">Call ahead</span>
                    {stop.callAheadNote && <span className="block">{stop.callAheadNote}</span>}
                  </span>
                </label>
              )}
              {done ? (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <CheckCircle2Icon className="text-success size-4" />
                  {stop.delivery ? (
                    <>
                      Delivered · signed by {stop.delivery.receiverName} at{" "}
                      {time(stop.delivery.capturedAt)}
                      {stop.delivery.outcome !== "delivered" && (
                        <Badge variant="destructive">
                          {DELIVERY_OUTCOME_LABELS[stop.delivery.outcome]}
                        </Badge>
                      )}
                    </>
                  ) : (
                    <>Signed by {waiting?.receiverName} · waiting to send</>
                  )}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {place && (
                    <Button variant="outline" size="lg" className="h-12" asChild>
                      <a href={mapsStopUrl(place)} target="_blank" rel="noreferrer">
                        <MapPinIcon />
                        Navigate
                      </a>
                    </Button>
                  )}
                  {stop.deliverTo.phone && (
                    <Button variant="outline" size="lg" className="h-12" asChild>
                      <a href={telHref(stop.deliverTo.phone)}>
                        <PhoneIcon />
                        Call
                      </a>
                    </Button>
                  )}
                  <Button
                    size="lg"
                    className="col-span-2 h-12"
                    aria-label={`Deliver to ${stop.customerName}`}
                    onClick={() => onDeliver(stop)}
                  >
                    Deliver
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * A collection trip on the driver's phone (PCKm031): each supplier's pick-ups in order, with
 * navigate and call, and a Collected button the driver presses once the goods are on the
 * truck. Pressing it needs signal: the office sees it at once.
 */
function CollectionStops({
  trip,
  offline,
}: {
  readonly trip: CollectionTrip;
  readonly offline: boolean;
}) {
  const left = trip.collections.filter((c) => c.collectedQty === null).length;
  return (
    <section aria-label={`Collections ${tripLabel(trip.tripNo)}`} className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          <span className="font-mono">{tripLabel(trip.tripNo)}</span> · Collections ·{" "}
          {trip.truckName}
        </h2>
        <span className="text-muted-foreground text-sm">
          {left === 0 ? "All collected" : `${left} of ${trip.collections.length} to collect`}
          {trip.departAt && ` · leaves ${trip.departAt}`}
        </span>
      </div>
      {trip.notes && <p className="bg-muted rounded-md p-2 text-sm">{trip.notes}</p>}
      <CollectionLines tripNo={trip.tripNo} collections={trip.collections} offline={offline} />
    </section>
  );
}

/**
 * A collection stop among a delivery trip's drops (docs/transport.md, "Collection stops"): the
 * supplier once, with navigate and call, then each line with the same Collected button as a
 * collection trip's.
 */
function PickupStop({
  tripNo,
  pickup,
  offline,
}: {
  readonly tripNo: number;
  readonly pickup: TripPickup;
  readonly offline: boolean;
}) {
  const done = pickup.collections.every((c) => c.collectedQty !== null);
  const address = [...pickup.collectFrom.lines, ...formatPlace(pickup.collectFrom)];
  const place = mapPickup(pickup);
  return (
    <li
      aria-label={`Collection stop: ${pickup.supplierName}`}
      className={cn(
        "bg-card shadow-card border-primary grid gap-3 rounded-xl border-l-4 p-4",
        done && "opacity-70",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="border-primary text-primary flex size-8 shrink-0 items-center justify-center rounded-full border-2">
          <PackageOpenIcon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <PickupBadge />
          <p className="mt-1 font-semibold">{pickup.supplierName}</p>
          {pickup.collectFrom.name !== pickup.supplierName && (
            <p className="text-sm">{pickup.collectFrom.name}</p>
          )}
          {address.length > 0 && (
            <p className="text-muted-foreground text-sm">{address.join(", ")}</p>
          )}
          <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-sm">
            <span>
              Pick up {pickup.pallets} pallet{pickup.pallets === 1 ? "" : "s"}
            </span>
            {pickup.arriveAt ? <span>ETA {pickup.arriveAt}</span> : <span>Time not estimated</span>}
          </p>
        </div>
      </div>
      {pickup.notes && <p className="bg-muted rounded-md p-2 text-sm">{pickup.notes}</p>}
      {!done && (
        <div className="grid grid-cols-2 gap-2">
          {place && (
            <Button variant="outline" size="lg" className="h-12" asChild>
              <a href={mapsStopUrl(place)} target="_blank" rel="noreferrer">
                <MapPinIcon />
                Navigate
              </a>
            </Button>
          )}
          {pickup.collectFrom.phone && (
            <Button variant="outline" size="lg" className="h-12" asChild>
              <a href={telHref(pickup.collectFrom.phone)}>
                <PhoneIcon />
                Call
              </a>
            </Button>
          )}
        </div>
      )}
      <CollectionLines tripNo={tripNo} collections={pickup.collections} offline={offline} atStop />
    </li>
  );
}

/**
 * A quick stop among the drops (docs/transport.md, "Board stops"): something to pick up or drop
 * off that is not an order, with navigate, call and Done. Like a collection, Done needs signal.
 */
function QuickStop({
  tripNo,
  stop,
  offline,
}: {
  readonly tripNo: number;
  readonly stop: TripPickup;
  readonly offline: boolean;
}) {
  const mark = useAtomSet(markQuickStopDoneMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const done = stop.doneAt !== null;
  const place = mapPickup(stop);
  const label = TRIP_PICKUP_KIND_LABELS[stop.kind];
  const toggle = async (value: boolean) => {
    setBusy(true);
    const exit = await mark({
      payload: { tripNo, pickupId: stop.pickupId, done: value },
      reactivityKeys: [driverKey, tripsKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit))
      toast.error(describeExit(exit) ?? "Couldn't record it: try again when there is signal");
  };
  return (
    <li
      aria-label={`${label}: ${stop.description}`}
      className={cn(
        "bg-card shadow-card border-info grid gap-3 rounded-xl border-l-4 p-4",
        done && "opacity-70",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="border-info text-info-ink flex size-8 shrink-0 items-center justify-center rounded-full border-2">
          <PackageOpenIcon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <PickupBadge kind={stop.kind} />
          <p className="mt-1 font-semibold">{stop.description}</p>
          {stop.collectFrom.lines.length > 0 && (
            <p className="text-muted-foreground text-sm">{stop.collectFrom.lines.join(", ")}</p>
          )}
          {stop.collectFrom.contactName && (
            <p className="text-sm">Ask for {stop.collectFrom.contactName}</p>
          )}
          <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-sm">
            {stop.pallets > 0 && (
              <span>
                {label} {stop.pallets} pallet{stop.pallets === 1 ? "" : "s"}
              </span>
            )}
            {stop.arriveAt ? <span>ETA {stop.arriveAt}</span> : <span>Time not estimated</span>}
          </p>
        </div>
      </div>
      {stop.notes && <p className="bg-muted rounded-md p-2 text-sm">{stop.notes}</p>}
      {done ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2">
            <CheckCircle2Icon className="text-success size-4" />
            Done
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || offline}
            onClick={() => void toggle(false)}
          >
            Not done after all
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {place && (
            <Button variant="outline" size="lg" className="h-12" asChild>
              <a href={mapsStopUrl(place)} target="_blank" rel="noreferrer">
                <MapPinIcon />
                Navigate
              </a>
            </Button>
          )}
          {stop.collectFrom.phone && (
            <Button variant="outline" size="lg" className="h-12" asChild>
              <a href={telHref(stop.collectFrom.phone)}>
                <PhoneIcon />
                Call
              </a>
            </Button>
          )}
          <Button
            size="lg"
            className="col-span-2 h-12"
            aria-label={`Done: ${stop.description}`}
            disabled={busy || offline}
            onClick={() => void toggle(true)}
          >
            {busy ? "Saving…" : "Done"}
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * The lines to pick up, each with Collected (all the trip was to collect), Collected only
 * part, and Not collected after all: `confirmCollection`, on a collection trip or at a
 * delivery trip's collection stop alike. `atStop` leaves out the supplier, shown once above.
 */
function CollectionLines({
  tripNo,
  collections,
  offline,
  atStop = false,
}: {
  readonly tripNo: number;
  readonly collections: ReadonlyArray<TripCollection>;
  readonly offline: boolean;
  readonly atStop?: boolean;
}) {
  const confirm = useAtomSet(confirmCollectionMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState<number | null>(null);
  // The line whose "only part" quantity is being typed, and what has been typed.
  const [part, setPart] = useState<{ poLineId: number; value: string } | null>(null);
  const toggle = async (c: TripCollection, collected: boolean, quantity?: number) => {
    setBusy(c.poLineId);
    const exit = await confirm({
      payload: {
        tripNo,
        poLineId: c.poLineId,
        collected,
        ...(quantity === undefined ? {} : { quantity }),
      },
      reactivityKeys: [driverKey, tripsKey, ...collectionKeys],
    });
    setBusy(null);
    if (Exit.isFailure(exit))
      toast.error(describeExit(exit) ?? "Couldn't record it: try again when there is signal");
    else setPart(null);
  };
  return (
    <ol className="grid gap-3">
      {collections.map((c) => {
        const done = c.collectedQty !== null;
        const partQty = part?.poLineId === c.poLineId ? Number(part.value) : Number.NaN;
        const address = [...c.collectFrom.lines, ...formatPlace(c.collectFrom)];
        const place = address.join(", ").trim();
        return (
          <li
            key={c.poLineId}
            aria-label={
              atStop ? `Collect PO ${c.poNo}/${c.lineNo}` : `Collection ${c.seq}: ${c.supplierName}`
            }
            className={cn(
              "grid gap-3",
              atStop ? "border-t pt-3" : "bg-card shadow-card rounded-xl p-4",
              done && "opacity-70",
            )}
          >
            <div className="flex items-start gap-3">
              {!atStop && (
                <span className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-full font-semibold">
                  {c.seq}
                </span>
              )}
              <div className="min-w-0 flex-1">
                {!atStop && <p className="font-semibold">{c.supplierName}</p>}
                {!atStop && c.collectFrom.name !== c.supplierName && (
                  <p className="text-sm">{c.collectFrom.name}</p>
                )}
                {!atStop && address.length > 0 && (
                  <p className="text-muted-foreground text-sm">{address.join(", ")}</p>
                )}
                <p className="mt-1 text-sm">
                  {c.partNo && <span className="font-mono">{c.partNo} </span>}
                  {c.description}
                </p>
                <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-sm">
                  <span>
                    PO {c.poNo}/{c.lineNo}
                  </span>
                  <span>
                    {formatNumber(c.tripQty)} {c.unitCode}
                  </span>
                  <span>
                    {c.pallets} pallet{c.pallets === 1 ? "" : "s"}
                    {c.palletTypes.length > 0 &&
                      ` (${c.palletTypes.map((t) => `${t.pallets} ${t.palletTypeCode}`).join(", ")})`}
                  </span>
                </p>
              </div>
            </div>
            {done ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2">
                  <CheckCircle2Icon className="text-success size-4" />
                  Collected {formatNumber(c.collectedQty ?? 0)} {c.unitCode}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null || offline}
                  onClick={() => void toggle(c, false)}
                >
                  Not collected after all
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {!atStop && place && (
                  <Button variant="outline" size="lg" className="h-12" asChild>
                    <a href={mapsStopUrl(place)} target="_blank" rel="noreferrer">
                      <MapPinIcon />
                      Navigate
                    </a>
                  </Button>
                )}
                {!atStop && c.collectFrom.phone && (
                  <Button variant="outline" size="lg" className="h-12" asChild>
                    <a href={telHref(c.collectFrom.phone)}>
                      <PhoneIcon />
                      Call
                    </a>
                  </Button>
                )}
                <Button
                  size="lg"
                  className="col-span-2 h-12"
                  aria-label={`Collected from ${c.supplierName}, PO ${c.poNo}/${c.lineNo}`}
                  disabled={busy !== null || offline}
                  onClick={() => void toggle(c, true)}
                >
                  {busy === c.poLineId ? "Saving…" : "Collected"}
                </Button>
                {part?.poLineId === c.poLineId ? (
                  <form
                    className="col-span-2 flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (partQty > 0) void toggle(c, true, partQty);
                    }}
                  >
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      autoFocus
                      className="h-12"
                      aria-label={`Quantity collected, PO ${c.poNo}/${c.lineNo}`}
                      value={part.value}
                      onChange={(e) => setPart({ poLineId: c.poLineId, value: e.target.value })}
                    />
                    <Button
                      type="submit"
                      size="lg"
                      className="h-12"
                      disabled={!(partQty > 0) || busy !== null || offline}
                    >
                      Save
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="lg"
                      className="h-12"
                      onClick={() => setPart(null)}
                    >
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="col-span-2"
                    disabled={busy !== null || offline}
                    onClick={() => setPart({ poLineId: c.poLineId, value: "" })}
                  >
                    Collected only part
                  </Button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Where the phone is, if it will say within ten seconds. */
function useLocation(): GeoPoint | null {
  const [where, setWhere] = useState<GeoPoint | null>(null);
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    let live = true;
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (live)
          setWhere({
            lat: Math.round(p.coords.latitude * 1e5) / 1e5,
            lng: Math.round(p.coords.longitude * 1e5) / 1e5,
          });
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
    return () => {
      live = false;
    };
  }, []);
  return where;
}

function DeliveryForm({
  trip,
  stop,
  driverName,
  onCancel,
  onSigned,
}: {
  readonly trip: Trip;
  readonly stop: TripStopOnTrip;
  readonly driverName: string;
  readonly onCancel: () => void;
  readonly onSigned: (item: Omit<QueuedDelivery, "account">) => Promise<void>;
}) {
  const [receiver, setReceiver] = useState("");
  const [outcome, setOutcome] = useState<DeliveryOutcome>("delivered");
  const [note, setNote] = useState("");
  const [inked, setInked] = useState(false);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pad = useRef<SignaturePadHandle>(null);
  const location = useLocation();
  const exception = outcome !== "delivered";

  const confirm = async () => {
    setError(null);
    const name = receiver.trim();
    if (name === "") return setError("Enter the name of the person receiving the load.");
    if (exception && note.trim() === "")
      return setError(
        `Add a short note about what was ${DELIVERY_OUTCOME_LABELS[outcome].toLowerCase()}.`,
      );
    const signature = pad.current?.canvas() ?? null;
    if (!signature) return setError("Get a signature first: the pad is empty.");
    setSaving(true);
    try {
      const capturedAt = new Date();
      const receipt = await drawReceipt({
        title: `Proof of delivery · BOL ${stop.despatchNo}`,
        lines: [
          `${stop.customerName}${stop.deliverTo.name !== stop.customerName ? ` · ${stop.deliverTo.name}` : ""}`,
          [...stop.deliverTo.lines, ...formatPlace(stop.deliverTo)].join(", "),
          stop.customerPos.length > 0 ? `PO ${stop.customerPos.join(", ")}` : "",
          `Received by: ${name}`,
          `Outcome: ${DELIVERY_OUTCOME_LABELS[outcome]}${note.trim() ? ` · ${note.trim()}` : ""}`,
          `Signed: ${dateTime(capturedAt)}`,
          `Location: ${location ? `${location.lat}, ${location.lng}` : "not available"}`,
          `${tripLabel(trip.tripNo)} · ${trip.truckName}${driverName ? ` · ${driverName}` : ""}`,
        ].filter((line) => line.trim() !== ""),
        signature,
        photo,
      });
      await onSigned({
        key: newKey(),
        tripNo: trip.tripNo,
        despatchNo: stop.despatchNo,
        customerName: stop.customerName,
        outcome,
        receiverName: name,
        note: note.trim(),
        location,
        capturedAt: capturedAt.toISOString(),
        receipt: toBase64(receipt),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the delivery");
      setSaving(false);
    }
  };

  return (
    <section aria-label={`Deliver to ${stop.customerName}`} className="grid gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <ArrowLeftIcon />
          All stops
        </Button>
      </div>
      <div className="bg-card shadow-card grid gap-1 rounded-xl p-4">
        <h2 className="text-lg font-semibold">{stop.customerName}</h2>
        <p className="text-muted-foreground text-sm">
          {stop.customerPos.length > 0 && `PO ${stop.customerPos.join(", ")} · `}
          BOL {stop.despatchNo} · {stop.pallets} pallet{stop.pallets === 1 ? "" : "s"}
          {stop.weightLb !== null && ` · ${Math.round(stop.weightLb)} lb`}
        </p>
      </div>
      <div className="bg-card shadow-card grid gap-4 rounded-xl p-4">
        <div className="grid gap-2">
          <Label htmlFor="receiver">Received by</Label>
          <Input
            id="receiver"
            className="h-12 text-base"
            autoComplete="off"
            autoCapitalize="words"
            placeholder="Receiver's name"
            value={receiver}
            onChange={(e) => setReceiver(e.currentTarget.value)}
          />
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Anything wrong with the load?</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {OUTCOMES.map((o) => (
              <Button
                key={o}
                type="button"
                role="radio"
                aria-checked={outcome === o}
                variant={
                  outcome === o ? (o === "delivered" ? "default" : "destructive") : "outline"
                }
                className="h-12"
                onClick={() => setOutcome(o)}
              >
                {DELIVERY_OUTCOME_LABELS[o]}
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-2">
          <Label htmlFor="note">
            {exception ? "What happened? (required)" : "Note (optional)"}
          </Label>
          <Textarea
            id="note"
            rows={2}
            className="text-base"
            placeholder={exception ? "e.g. 1 pallet short" : "e.g. left at dock door 3"}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium">Signature</span>
          <SignaturePad ref={pad} onInk={setInked} />
          {outcome === "refused" && (
            <p className="text-muted-foreground text-xs">
              If they won't sign, sign yourself and say so in the note.
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium">Photo (optional)</span>
          {photo ? (
            <div className="grid gap-2">
              <img src={photo.src} alt="Delivery" className="max-h-60 rounded-md object-contain" />
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => setPhoto(null)}>
                  Remove photo
                </Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="outline" size="lg" className="h-12" asChild>
              <label>
                <CameraIcon />
                Take photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  aria-label="Photo of the delivery"
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    if (!file) return;
                    try {
                      setPhoto(await loadPhoto(file));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "That photo could not be read");
                    }
                  }}
                />
              </label>
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          {location ? `Location: ${location.lat}, ${location.lng}` : "Location: not available"}
        </p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button
          size="lg"
          className="h-14 text-base"
          disabled={saving}
          data-inked={inked}
          onClick={() => void confirm()}
        >
          {saving ? "Saving…" : "Confirm delivery"}
        </Button>
      </div>
    </section>
  );
}

interface DeliveryQueue {
  readonly items: ReadonlyArray<QueuedDelivery>;
  readonly sending: boolean;
  /** Keeps the delivery on the phone, then tries to send it; true when it went. */
  readonly add: (item: Omit<QueuedDelivery, "account">) => Promise<boolean>;
  readonly flush: () => Promise<void>;
  readonly discard: (key: string) => void;
}

/**
 * Deliveries signed on this phone and not yet sent. Each is saved first, then sent; it is
 * sent again when the phone comes back online and every 30 seconds, until the server has it.
 * The server records a key once, so a delivery sent twice counts once.
 */
const SEND_TIMEOUT_MS = 20_000;

function useDeliveryQueue(account: string): DeliveryQueue {
  const record = useAtomSet(recordDeliveryMutation, { mode: "promiseExit" });
  const [items, setItems] = useState<ReadonlyArray<QueuedDelivery>>(() =>
    readQueue().filter((q) => q.account === account),
  );
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const update = useCallback(
    (f: (all: ReadonlyArray<QueuedDelivery>) => ReadonlyArray<QueuedDelivery>) => {
      const all = f(readQueue());
      writeQueue(all);
      setItems(all.filter((q) => q.account === account));
    },
    [account],
  );

  const send = useCallback(
    async (item: QueuedDelivery): Promise<boolean> => {
      const sending = record({
        payload: {
          tripNo: item.tripNo,
          despatchNo: item.despatchNo,
          outcome: item.outcome,
          receiverName: item.receiverName,
          note: item.note,
          location: item.location,
          capturedAt: new Date(item.capturedAt),
          receipt: fromBase64(item.receipt),
          idempotencyKey: item.key,
        },
        reactivityKeys: [driverKey, tripsKey],
      });
      // Weak signal can leave a request hanging: give up after a while and keep it queued.
      // The idempotency key makes a late arrival and the retry the same delivery.
      const exit = await Promise.race([
        sending,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), SEND_TIMEOUT_MS)),
      ]);
      if (exit === null) return false;
      if (Exit.isSuccess(exit)) {
        update((all) => all.filter((q) => q.key !== item.key));
        return true;
      }
      const error = Cause.findErrorOption(exit.cause);
      const tag =
        Option.isSome(error) && typeof error.value === "object" && error.value !== null
          ? (error.value as { _tag?: string })._tag
          : undefined;
      if (tag && REFUSALS.has(tag)) {
        const reason = describeExit(exit) ?? "The office's system refused it";
        update((all) => all.map((q) => (q.key === item.key ? { ...q, refused: reason } : q)));
      }
      return false;
    },
    [record, update],
  );

  const flush = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      for (const item of readQueue().filter((q) => q.account === account && !q.refused)) {
        await send(item);
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [account, send]);

  useEffect(() => {
    void flush();
    const online = () => void flush();
    window.addEventListener("online", online);
    const timer = window.setInterval(() => {
      if (navigator.onLine !== false) void flush();
    }, 30_000);
    return () => {
      window.removeEventListener("online", online);
      window.clearInterval(timer);
    };
  }, [flush]);

  const add = async (item: Omit<QueuedDelivery, "account">) => {
    const queued = { ...item, account };
    update((all) => [...all.filter((q) => q.despatchNo !== item.despatchNo), queued]);
    if (navigator.onLine === false) return false;
    return send(queued);
  };

  const discard = (key: string) => update((all) => all.filter((q) => q.key !== key));

  return { items, sending, add, flush, discard };
}

function QueueBanner({ queue }: { readonly queue: DeliveryQueue }) {
  if (queue.items.length === 0) return null;
  const waiting = queue.items.filter((q) => !q.refused);
  const refused = queue.items.filter((q) => q.refused);
  return (
    <div className="grid gap-2">
      {waiting.length > 0 && (
        <div
          role="status"
          className="bg-card shadow-card flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm"
        >
          <span>
            {waiting.length} signed deliver{waiting.length === 1 ? "y" : "ies"} waiting to send.{" "}
            They go by themselves when there is signal.
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={queue.sending}
            onClick={() => void queue.flush()}
          >
            <RefreshCwIcon className={cn(queue.sending && "animate-spin")} />
            Send now
          </Button>
        </div>
      )}
      {refused.map((q) => (
        <div
          key={q.key}
          role="alert"
          className="bg-destructive/10 grid gap-2 rounded-lg p-3 text-sm"
        >
          <p>
            The delivery to {q.customerName} (BOL {q.despatchNo}) was not taken: {q.refused} Tell
            the office.
          </p>
          <div>
            <Button variant="outline" size="sm" onClick={() => queue.discard(q.key)}>
              Remove it from this phone
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
