import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CollectionTrip,
  DELIVERY_OUTCOME_LABELS,
  type DeliveryOutcome,
  DRIVER_CHANGE_MINUTES,
  type DriverDay,
  deliveryTimeText,
  dialled,
  type GeoPoint,
  type IsoDate,
  type MapStop,
  mapsRouteUrls,
  mapsStopUrl,
  minutesText,
  type PrintedAddress,
  RECEIPT_NOTE_MAX,
  RECEIVER_NAME_MAX,
  receiverNeeded,
  SignedOutcome,
  type StopDelivery,
  TRIP_PICKUP_KIND_LABELS,
  type Trip,
  type TripCollection,
  type TripPickup,
  type TripStopOnTrip,
  telHref,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  CameraIcon,
  CheckCircle2Icon,
  CloudOffIcon,
  EyeOffIcon,
  MapPinIcon,
  NavigationIcon,
  PackageOpenIcon,
  PhoneIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Choice } from "@/components/choice";
import { restrictionLabels } from "@/components/customers/delivery-restrictions";
import {
  countLines,
  EmptyPalletFields,
  type PalletSizeChoice,
  readCounts,
  ShortLineFields,
  useDeliveryCounts,
} from "@/components/delivery/delivery-counts";
import {
  ChangeDeliveryDialog,
  NotDeliveredDialog,
  NoteField,
  OutcomeButtons,
  ReceiverField,
  receiverLabel,
} from "@/components/delivery/delivery-record-dialogs";
import { OrderInstructionsText } from "@/components/delivery/order-instructions";
import { submits } from "@/components/dialog-parts";
import { lastKnown, useCatchUp } from "@/components/floor/live";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { Refusal } from "@/components/refusal";
import { PickupBadge } from "@/components/trips/pickup-badge";
import { timeOnTrip } from "@/components/trips/recorded-time";
import { counted, mapPickup, mapStop, tripRows, weightText } from "@/components/trips/trip-rows";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { keepDriverPage } from "@/lib/driver-page";
import { describeCause, wasAnswered } from "@/lib/errors";
import { dateTime, formatDate, formatNumber, formatPlace } from "@/lib/format";
import { given } from "@/lib/given";
import { useLongForm } from "@/lib/long-form";
import { sendsAgain } from "@/lib/sends-again";
import { toastRefusal } from "@/lib/toast-refusal";
import { useToday } from "@/lib/today";
import { useTouchScreen } from "@/lib/touch-screen";
import { countWord } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { collectionKeys } from "@/rpc/collection-trips";
import { driversAtom, transportSettingsAtom } from "@/rpc/transport";
import { driverKey, recordNotDeliveredMutation, tripsKey } from "@/rpc/trips";
import { RlOneClient } from "@/rpc-client";
import { measureClock, officeNow } from "./clock";
import {
  cacheDay,
  cachedDay,
  fromBase64,
  type QueuedDelivery,
  readQueue,
  toBase64,
  writeQueue,
} from "./device";
import { saysOffTrip } from "./off-trip";
import { drawReceipt, loadPhoto } from "./receipt";
import { customerCopyLines, goodsLines, paperName, shownLines, stopName } from "./receipt-lines";
import { SignaturePad, type SignaturePadHandle } from "./signature-pad";

const recordDeliveryMutation = RlOneClient.mutation("recordDelivery");
const markStopCalledMutation = RlOneClient.mutation("markStopCalled");
const confirmCollectionMutation = RlOneClient.mutation("confirmCollection");
const markQuickStopDoneMutation = RlOneClient.mutation("markQuickStopDone");

/** A stop that is not a drop is done: a quick stop ticked, a collection stop collected. */
const pickupDone = (p: TripPickup) =>
  p.kind === "collect" ? p.collections.every((c) => c.collectedQty !== null) : p.doneAt !== null;

/** How many of a trip's stops are still to do. */
const stopsLeft = (trip: Trip, isDone: (trip: Trip, stop: TripStopOnTrip) => boolean) =>
  trip.stops.filter((s) => !isDone(trip, s)).length +
  trip.pickups.filter((p) => !pickupDone(p)).length;

/** Where a load that came back is now, for the trip it came back from. */
const wentAgainText = ({ tripNo, delivered, outcome }: NonNullable<TripStopOnTrip["wentAgain"]>) =>
  delivered
    ? `${outcome === "refused" ? "It was refused" : "It has been delivered"} since${tripNo === null ? "" : `, on ${tripLabel(tripNo)}`}.`
    : `It is on ${tripLabel(tripNo ?? 0)} now: deliver it there.`;

/** Weak signal can leave the stops loading: after this long, the phone shows what it kept. */
const SHOW_KEPT_MS = 5_000;

function useSlow(loading: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return setSlow(false);
    const id = setTimeout(() => setSlow(true), SHOW_KEPT_MS);
    return () => clearTimeout(id);
  }, [loading]);
  return slow;
}

/** Errors the server gives for a delivery it will never take: don't send it again. */
const REFUSALS = new Set(["NotFound", "InvalidState", "ValidationFailed", "Forbidden"]);

/** The size of what a driver presses. */
const big = { size: "lg", className: "h-12" } as const;

/** Maps to `place` and a call to `phone`, each when there is one. */
function FindAndCall({ place, phone }: { readonly place: MapStop | null; readonly phone: string }) {
  // The extension is dialled after a pause, and said, in case nobody hears it.
  const { ext } = dialled(phone);
  return (
    <>
      {place && (
        <Button variant="outline" {...big} asChild>
          <a href={mapsStopUrl(place)} target="_blank" rel="noreferrer">
            <MapPinIcon />
            Navigate
          </a>
        </Button>
      )}
      {phone && (
        <Button variant="outline" {...big} asChild>
          <a href={telHref(phone)}>
            <PhoneIcon />
            Call{ext !== "" && ` ext. ${ext}`}
          </a>
        </Button>
      )}
    </>
  );
}

/** A number, or a picture, in a circle. */
const Mark = ({ className, ...mark }: ComponentProps<"span">) => (
  <span
    className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", className)}
    {...mark}
  />
);
const SeqMark = (seq: { readonly children: number }) => (
  <Mark className="bg-primary text-primary-foreground font-semibold" {...seq} />
);

/** The top of a stop's card: who or what it is, where, who to ask for, then `children`. */
function StopHead({
  mark,
  badge,
  title,
  where,
  children,
}: {
  readonly mark?: ReactNode;
  readonly badge?: ReactNode;
  readonly title?: string | null;
  readonly where?: PrintedAddress;
  readonly children: ReactNode;
}) {
  const address = where ? [...where.lines, ...formatPlace(where)] : [];
  return (
    <div className="flex items-start gap-3">
      {mark}
      <div className="min-w-0 flex-1">
        {badge}
        {title && <p className={cn("font-semibold", badge && "mt-1")}>{title}</p>}
        {where?.name && where.name !== title && <p className="text-sm">{where.name}</p>}
        {address.length > 0 && (
          <p className="text-muted-foreground text-sm">{address.join(", ")}</p>
        )}
        {children}
      </div>
    </div>
  );
}

const AskFor = ({ name }: { readonly name: string | undefined }) =>
  name && <p className="text-sm">Ask for {name}</p>;

/** A line of short facts: "PO 88  BOL 300012  2 pallets". */
const Facts = ({ children }: { readonly children: ReactNode }) => (
  <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-sm">{children}</p>
);

/** What was done at a stop, and the button that takes it back. */
function DoneRow({
  undo,
  children,
  ...button
}: { readonly undo: string } & Pick<
  ComponentProps<"button">,
  "disabled" | "onClick" | "children"
>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="flex items-center gap-2">
        <CheckCircle2Icon className="text-success size-4" />
        {children}
      </span>
      <Button variant="ghost" size="sm" {...button}>
        {undo}
      </Button>
    </div>
  );
}

/** Older browsers have no `randomUUID`, nor does a page that isn't https. */
const newKey = () =>
  "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

type Screen =
  | { readonly kind: "list" }
  | { readonly kind: "deliver"; readonly trip: Trip; readonly stop: TripStopOnTrip }
  | {
      readonly kind: "done";
      readonly trip: Trip;
      readonly stop: TripStopOnTrip;
      readonly outcome: DeliveryOutcome;
      readonly sent: SendResult;
    };

/** What became of a recorded delivery: at the office, still on the phone, or not taken. */
type SendResult =
  | { readonly kind: "sent" }
  | { readonly kind: "waiting" }
  | { readonly kind: "refused"; readonly reason: string };

/** A refused load did not get delivered; one short or damaged did, with something to say. */
const outcomeHeading = (outcome: DeliveryOutcome) =>
  outcome === "refused" || outcome === "not_delivered"
    ? DELIVERY_OUTCOME_LABELS[outcome]
    : "Delivered";

/** What a delivery still on the phone says: nobody has to be named for a load they refused. */
const waitingText = (d: Pick<QueuedDelivery, "outcome" | "receiverName" | "note">) =>
  d.outcome === "not_delivered"
    ? `Not delivered: ${d.note}`
    : d.outcome === "refused"
      ? ["Refused", d.receiverName && `by ${d.receiverName}`].filter(Boolean).join(" ")
      : `Signed by ${d.receiverName}`;

/**
 * The driver's phone (docs/transport.md, "Driver mode"): today's stops in order, after those of
 * a trip still out from an earlier day, with
 * navigate, call and the call-ahead tick, and the delivery screen: who received it, how it
 * went, a signature, a photo and where the phone was. Signed deliveries wait on the phone
 * until they are sent, so a dead spot never loses one.
 */
export function DriverScreen({
  account,
  userId,
  canCover,
  isHome,
  driverParam,
  dateParam,
  stopParam,
  onStopChange,
  onDriverChange,
  onSignOut,
}: {
  readonly account: string;
  readonly userId: string;
  readonly canCover: boolean;
  /** Driver mode is where RL One opens for them, so it must also open there without signal. */
  readonly isHome: boolean;
  readonly driverParam: string | undefined;
  readonly dateParam: string | undefined;
  /** The BOL whose delivery form is open, in the address so the phone's Back closes the form. */
  readonly stopParam: number | undefined;
  readonly onStopChange: (despatchNo: number | undefined) => void;
  readonly onDriverChange: (code: string | undefined) => void;
  readonly onSignOut: () => void;
}) {
  useTouchScreen();
  // With no day asked for, RL One says which it is: the phone's clock may be wrong, and the
  // screen stays the same one over midnight (docs/transport.md, "Over midnight").
  const payload = {
    ...(dateParam ? { date: dateParam as IsoDate } : {}),
    ...(driverParam ? { driverCode: driverParam } : {}),
  };
  const atom = RlOneClient.query("getDriverDay", payload, {
    reactivityKeys: [driverKey, tripsKey],
  });
  const result = useAtomValue(atom);
  const cacheKey = `${dateParam ?? "today"}:${driverParam ?? ""}`;
  const live = AsyncResult.isSuccess(result) ? result.value : null;
  useEffect(() => {
    if (!live) return;
    measureClock(live);
    cacheDay(account, cacheKey, live);
  }, [live, account, cacheKey]);
  // A new day by the phone's clock fetches the stops again; the day shown is still RL One's.
  const today = useToday();
  const date = dateParam ?? live?.date ?? today;
  useCatchUp(atom, { tellOffline: true });
  const slow = useSlow(AsyncResult.isInitial(result));
  // The server said no: another driver's day, or no such driver. The connection is fine.
  const refused =
    AsyncResult.isFailure(result) && wasAnswered(result.cause) ? describeCause(result.cause) : null;
  const offline = (AsyncResult.isFailure(result) && refused === null) || slow;
  const kept = useMemo(
    () => (offline ? cachedDay(account, cacheKey) : null),
    [offline, account, cacheKey],
  );
  const day: DriverDay | null = live ?? lastKnown(result)?.value ?? kept?.day ?? null;
  // Once there is a signal to do it with, keep the page itself for when there is none.
  const loaded = live !== null;
  useEffect(() => {
    if (!loaded) return;
    const id = setTimeout(() => void keepDriverPage(isHome).catch(() => {}), 2_000);
    return () => clearTimeout(id);
  }, [loaded, isHome]);
  const settings = AsyncResult.getOrElse(useAtomValue(transportSettingsAtom), () => null);

  const [screen, setScreen] = useState<Screen>({ kind: "list" });
  const queue = useDeliveryQueue(account);

  const stops = (day?.trips ?? []).flatMap((trip) => trip.stops.map((stop) => ({ trip, stop })));
  // A load that went out twice is a stop of both trips: each has its own record. One the office
  // did not take is still to do.
  const queuedFor = (trip: Trip, s: TripStopOnTrip) =>
    queue.items.find((q) => q.tripNo === trip.tripNo && q.despatchNo === s.despatchNo);
  const isDone = (trip: Trip, s: TripStopOnTrip) => {
    if (s.delivery !== null) return true;
    const waiting = queuedFor(trip, s);
    return waiting !== undefined && !waiting.refused;
  };
  const openStop = (trip: Trip, stop: TripStopOnTrip) => {
    setScreen({ kind: "deliver", trip, stop });
    onStopChange(stop.despatchNo);
    window.scrollTo(0, 0);
  };
  /** The load comes back. Kept on the phone until sent, like a signed delivery. */
  const notDelivered = async (trip: Trip, stop: TripStopOnTrip, reason: string) => {
    const sent = await queue.add({
      key: newKey(),
      tripNo: trip.tripNo,
      despatchNo: stop.despatchNo,
      customerName: stop.customerName,
      outcome: "not_delivered",
      receiverName: "",
      note: reason,
      location: null,
      capturedAt: new Date().toISOString(),
      receipt: "",
    });
    setScreen({ kind: "done", trip, stop, outcome: "not_delivered", sent });
    window.scrollTo(0, 0);
  };
  /** Despatch staff may change any delivery; a driver their own, for a while after it arrived. */
  const mayChange = (s: TripStopOnTrip) =>
    s.delivery !== null &&
    (canCover ||
      (s.delivery.recordedById === userId &&
        officeNow().getTime() - s.delivery.recordedAt.getTime() < DRIVER_CHANGE_MINUTES * 60_000));
  const hasInk = useRef(false);
  // Back takes the stop out of the address: close its form.
  const shownStop = useRef(stopParam);
  useEffect(() => {
    const before = shownStop.current;
    shownStop.current = stopParam;
    if (before !== undefined && stopParam === undefined) {
      hasInk.current = false;
      setScreen((s) => (s.kind === "deliver" ? { kind: "list" } : s));
    }
  }, [stopParam]);
  // Loaded again with a form open: what was in it is gone, so start from the stops.
  useEffect(() => {
    if (stopParam !== undefined) onStopChange(undefined);
  }, []);
  // After a delivery, the next stop is the next one on the same trip, then any other.
  const doneTrip = screen.kind === "done" ? screen.trip.tripNo : null;
  const toDo = stops.filter(
    (x) =>
      !isDone(x.trip, x.stop) &&
      // The one the office just refused is not the next.
      !(
        screen.kind === "done" &&
        x.trip.tripNo === doneTrip &&
        x.stop.despatchNo === screen.stop.despatchNo
      ),
  );
  const next = toDo.find((x) => x.trip.tripNo === doneTrip) ?? toDo[0];
  // A collection stop that comes before that next drop on the trip just delivered.
  const doneRows = screen.kind === "done" ? tripRows(screen.trip) : [];
  const doneAt = doneRows.findIndex(
    (r) =>
      r.kind === "stop" && screen.kind === "done" && r.stop.despatchNo === screen.stop.despatchNo,
  );
  const upcoming = doneRows
    .slice(doneAt + 1)
    .find((r) =>
      r.kind === "stop"
        ? screen.kind === "done" && !isDone(screen.trip, r.stop)
        : !pickupDone(r.pickup),
    );
  const nextPickup = upcoming?.kind === "pickup" ? upcoming.pickup : undefined;

  // The stop whose form is open, as the office has it now: it may have moved since.
  const open =
    screen.kind === "deliver"
      ? stops.find(
          (x) =>
            x.trip.tripNo === screen.trip.tripNo && x.stop.despatchNo === screen.stop.despatchNo,
        )
      : undefined;

  return (
    <div className="bg-muted/40 min-h-dvh">
      <div className="mx-auto grid max-w-2xl gap-4 p-3 pb-16 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">Driver mode</h1>
            <p className="text-muted-foreground text-sm">
              {day?.driver ? day.driver.name : "No driver"} ·{" "}
              {new Date(`${date}T12:00:00Z`).toLocaleDateString("en-CA", {
                timeZone: "UTC",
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
            <span>
              No connection.{" "}
              {day &&
                `These are the stops this phone last loaded${kept?.loadedAt ? ` (${dateTime(kept.loadedAt)})` : ""}. `}
              Deliveries you record are kept on this phone and sent when there is signal.
            </span>
          </div>
        )}
        <QueueBanner queue={queue} />
        <LeaveGuard
          shouldBlock={() => hasInk.current}
          title="Leave this delivery?"
          description="It has been signed but not confirmed. Leaving now throws the signature away."
          leaveLabel="Leave it"
        />

        {screen.kind === "deliver" && (
          <DeliveryForm
            trip={screen.trip}
            stop={screen.stop}
            wentAgain={open?.stop.wentAgain ?? null}
            offTrip={live !== null && open === undefined && saysOffTrip(live, screen.trip)}
            driverName={day?.driver?.name ?? ""}
            palletSizes={day?.palletSizes ?? []}
            onInk={(inked) => {
              hasInk.current = inked;
            }}
            onCancel={() => onStopChange(undefined)}
            onSigned={async (item) => {
              // Confirmed: it is kept on the phone while it is sent, so leaving loses nothing.
              hasInk.current = false;
              const sent = await queue.add(item).catch((error: unknown) => {
                hasInk.current = true;
                throw error;
              });
              // They went back to the stops, or to another one, while it was sending.
              if (shownStop.current !== item.despatchNo) return;
              setScreen({
                kind: "done",
                trip: screen.trip,
                stop: screen.stop,
                outcome: item.outcome,
                sent,
              });
              onStopChange(undefined);
              window.scrollTo(0, 0);
            }}
          />
        )}

        {screen.kind === "done" && (
          <section
            role="status"
            className="bg-card shadow-card grid justify-items-center gap-3 rounded-xl p-6 text-center"
          >
            {screen.sent.kind === "refused" ||
            screen.outcome === "refused" ||
            screen.outcome === "not_delivered" ? (
              <TriangleAlertIcon className="text-destructive size-12" />
            ) : (
              <CheckCircle2Icon className="text-success size-12" />
            )}
            <h2 className="text-xl font-semibold">
              {screen.sent.kind === "refused" ? "Not taken" : outcomeHeading(screen.outcome)}
            </h2>
            <p>{stopName(screen.stop)}</p>
            {(screen.outcome === "short" || screen.outcome === "damaged") && (
              <Badge variant="destructive">{DELIVERY_OUTCOME_LABELS[screen.outcome]}</Badge>
            )}
            <p className="text-muted-foreground text-sm">
              {screen.sent.kind === "sent"
                ? screen.outcome === "not_delivered"
                  ? "Sent to the office. Bring the load back with you."
                  : "Signed and sent to the office."
                : screen.sent.kind === "waiting"
                  ? "Saved on this phone. It goes to the office by itself when there is signal."
                  : screen.outcome === "not_delivered"
                    ? `${screen.sent.reason} Call the office.`
                    : `${screen.sent.reason} Call the office before you leave the goods.`}
            </p>
            <div className="grid w-full gap-2">
              {nextPickup ? (
                <Button {...big} onClick={() => setScreen({ kind: "list" })}>
                  {nextPickup.kind === "collect"
                    ? `Next: collect from ${nextPickup.supplierName}`
                    : `Next: ${TRIP_PICKUP_KIND_LABELS[nextPickup.kind].toLowerCase()} ${nextPickup.description}`}
                </Button>
              ) : next ? (
                <Button {...big} onClick={() => openStop(next.trip, next.stop)}>
                  Next stop: {stopName(next.stop)}
                </Button>
              ) : (
                screen.sent.kind !== "refused" && (
                  <p className="font-medium">All of today's stops are done.</p>
                )
              )}
              <Button variant="outline" {...big} onClick={() => setScreen({ kind: "list" })}>
                All stops
              </Button>
            </div>
          </section>
        )}

        {screen.kind === "list" &&
          (refused !== null ? (
            <div className="bg-card space-y-3 rounded-xl p-6 text-sm">
              <p role="alert">{refused}</p>
              {driverParam !== undefined && (
                <Button variant="outline" onClick={() => onDriverChange(undefined)}>
                  Show my own stops
                </Button>
              )}
            </div>
          ) : day === null ? (
            <p className="text-muted-foreground p-6 text-center text-sm">
              {offline
                ? "This phone has no stops kept for this day. They load once there is signal."
                : "Loading today's stops…"}
            </p>
          ) : day.driver === null ? (
            <p className="bg-card rounded-xl p-6 text-sm">
              This account is not set up as a driver. The office adds your work email to your driver
              in Setup &gt; Transport.
            </p>
          ) : day.trips.length === 0 && day.collectionTrips.length === 0 ? (
            <p className="bg-card rounded-xl p-6 text-center text-sm">No trips for you today.</p>
          ) : (
            // What is still to do comes first; trips that are done go below it.
            [
              ...day.trips.map((trip) => ({
                done: stopsLeft(trip, isDone) === 0,
                section: (
                  <TripStops
                    key={trip.tripNo}
                    trip={trip}
                    day={date}
                    offline={offline}
                    plant={settings?.plantLocation ?? null}
                    isDone={isDone}
                    queuedFor={queuedFor}
                    onDeliver={openStop}
                    onNotDelivered={notDelivered}
                    mayChange={mayChange}
                    palletSizes={day.palletSizes ?? []}
                  />
                ),
              })),
              ...day.collectionTrips.map((trip) => ({
                done: trip.collections.every((c) => c.collectedQty !== null),
                section: (
                  <CollectionStops key={trip.tripNo} trip={trip} day={date} offline={offline} />
                ),
              })),
            ]
              .sort((x, y) => Number(x.done) - Number(y.done))
              .map((x) => x.section)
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
    <Choice
      value={value ?? MINE}
      onChange={(v) => onChange(v === MINE ? undefined : v)}
      options={[[MINE, "My own trips"], ...drivers.map((d) => [d.code, d.name] as const)]}
      className="h-9 w-48"
      aria-label="Driver"
    />
  );
}

/** A trip's name, with the day it is from when that is not the one on screen, and where it stands. */
function TripHead({
  trip: { tripNo, tripDate, truckName },
  day,
  started,
  kind = "",
  children,
}: {
  readonly trip: Pick<Trip, "tripNo" | "tripDate" | "truckName">;
  readonly day: string;
  readonly started: boolean;
  readonly kind?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">
        <span className="font-mono">{tripLabel(tripNo)}</span>
        {kind} · {truckName}
        {tripDate !== day && (
          <span className="text-muted-foreground font-normal">
            {" "}
            · from {formatDate(tripDate)}
            {!started && ": not started"}
          </span>
        )}
      </h2>
      <span className="text-muted-foreground text-sm">{children}</span>
    </div>
  );
}

function TripStops({
  trip,
  day,
  offline,
  plant,
  isDone,
  queuedFor,
  onDeliver,
  onNotDelivered,
  mayChange,
  palletSizes,
}: {
  readonly trip: Trip;
  /** The day on screen. */
  readonly day: string;
  readonly offline: boolean;
  readonly plant: GeoPoint | null;
  readonly isDone: (trip: Trip, stop: TripStopOnTrip) => boolean;
  readonly queuedFor: (trip: Trip, stop: TripStopOnTrip) => QueuedDelivery | undefined;
  readonly onDeliver: (trip: Trip, stop: TripStopOnTrip) => void;
  readonly onNotDelivered: (trip: Trip, stop: TripStopOnTrip, reason: string) => Promise<void>;
  /** Whether this user may still change what was recorded for the stop. */
  readonly mayChange: (stop: TripStopOnTrip) => boolean;
  readonly palletSizes: ReadonlyArray<PalletSizeChoice>;
}) {
  const markCalled = useAtomSet(markStopCalledMutation, { mode: "promiseExit" });
  // The tick shows at once; the server catches up.
  const [ticked, setTicked] = useState<Readonly<Record<number, boolean>>>({});
  // A call the office didn't get: said under its tick, as a toast covers the delivery form.
  const [uncalled, setUncalled] = useState<{
    readonly despatchNo: number;
    readonly reason: string;
  } | null>(null);
  const [failing, setFailing] = useState<TripStopOnTrip | null>(null);
  const [changing, setChanging] = useState<TripStopOnTrip | null>(null);
  // Collection stops come in their place among the drops (docs/transport.md, "Collection stops").
  const rows = tripRows(trip);
  const route = plant
    ? mapsRouteUrls([
        plant,
        ...rows
          .filter((r) => !(r.kind === "stop" ? isDone(trip, r.stop) : pickupDone(r.pickup)))
          .map((r) => (r.kind === "stop" ? mapStop(r.stop) : mapPickup(r.pickup)))
          .filter((place) => place !== null),
        plant,
      ])
    : [];
  // Every load on the trip was left with its customer.
  const delivered =
    trip.pickups.length === 0 &&
    trip.stops.every((s) => {
      const outcome = queuedFor(trip, s)?.outcome ?? s.delivery?.outcome;
      return outcome !== "not_delivered" && outcome !== "refused";
    });
  const left = stopsLeft(trip, isDone);
  const total = trip.stops.length + trip.pickups.length;
  return (
    <section aria-label={tripLabel(trip.tripNo)} className="grid gap-3">
      <TripHead trip={trip} day={day} started={trip.status !== "planned" || left < total}>
        {total === 0
          ? "No stops yet"
          : left > 0
            ? `${left} of ${total} to go`
            : delivered
              ? "All delivered"
              : "All done"}
        {trip.estimate && ` · leaves ${trip.estimate.leavesAt}`}
      </TripHead>
      {left > 0 &&
        route.map((url, i) => (
          <Button key={url} variant="outline" {...big} asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <NavigationIcon />
              {route.length === 1 ? "Navigate the trip" : `Navigate the trip, leg ${i + 1}`}
            </a>
          </Button>
        ))}
      <ol className="grid gap-3">
        {rows.map((row) => {
          if (row.kind === "pickup")
            return (
              <PickupStop
                key={`pickup-${row.pickup.pickupId}`}
                tripNo={trip.tripNo}
                stop={row.pickup}
                offline={offline}
              />
            );
          const stop = row.stop;
          const done = isDone(trip, stop);
          const waiting = queuedFor(trip, stop);
          const time = deliveryTimeText(stop);
          const name = stopName(stop);
          return (
            <li
              key={stop.despatchNo}
              aria-label={`Stop ${stop.seq}: ${name}`}
              className={cn("bg-card shadow-card grid gap-3 rounded-xl p-4", done && "opacity-70")}
            >
              <StopHead mark={<SeqMark>{stop.seq}</SeqMark>} title={name} where={stop.deliverTo}>
                <AskFor name={stop.deliverTo.contactName} />
                <Facts>
                  {stop.customerPos.length > 0 && <span>PO {stop.customerPos.join(", ")}</span>}
                  <span>BOL {stop.despatchNo}</span>
                  <span>{counted(stop.pallets, "pallet")}</span>
                  {stop.delivery ? (
                    <span>{timeOnTrip(stop.delivery.capturedAt, trip.tripDate)}</span>
                  ) : (
                    stop.arriveAt && <span>ETA {stop.arriveAt}</span>
                  )}
                  {!done && stop.lateMinutes > 0 && (
                    <span className="text-destructive font-semibold">
                      {minutesText(stop.lateMinutes)} late
                    </span>
                  )}
                </Facts>
                {stop.restrictions.length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-1.5 text-sm font-semibold">
                    {stop.restrictions.map((r) => (
                      <span key={r} className="bg-warning/15 rounded px-2 py-0.5 text-xs">
                        {restrictionLabels[r]}
                        {trip.restrictionProblems.some(
                          (p) => p.despatchNo === stop.despatchNo && p.restriction === r,
                        ) && ": this truck doesn't have one"}
                      </span>
                    ))}
                  </p>
                )}
                {(time !== null || (stop.tags?.length ?? 0) > 0) && (
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                    {time}
                    {stop.tags?.map((tag) => (
                      <span key={tag} className="bg-muted rounded px-2 py-0.5 text-xs">
                        {tag}
                      </span>
                    ))}
                  </p>
                )}
              </StopHead>
              {stop.blind && (
                <p className="bg-warning/15 flex items-start gap-2 rounded-md p-2 text-sm">
                  <EyeOffIcon className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <span className="font-semibold">Blind load.</span> Don't say it is from RL
                    Packaging{stop.customerName !== name && ` or ${stop.customerName}`}.
                  </span>
                </p>
              )}
              <StopLines lines={stop.lines} />
              {waiting?.refused && !done && (
                <p className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-md p-2 text-sm">
                  <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
                  Not taken by the office: {waiting.refused}
                </p>
              )}
              {stop.cameBack && !done && (
                <p className="bg-warning-soft text-warning-ink rounded-md p-2 text-sm">
                  Came back
                  {stop.cameBack.tripNo !== null && ` from ${tripLabel(stop.cameBack.tripNo)}`}:{" "}
                  {stop.cameBack.note}
                </p>
              )}
              {stop.orderInstructions.length > 0 && (
                <div className="bg-info-soft text-info-ink rounded-md p-2 text-sm">
                  <OrderInstructionsText instructions={stop.orderInstructions} />
                </div>
              )}
              {stop.deliveryInstructions && (
                <p className="bg-muted rounded-md p-2 text-sm">{stop.deliveryInstructions}</p>
              )}
              {stop.driverNote && (
                <p className="bg-info-soft text-info-ink rounded-md p-2 text-sm whitespace-pre-line">
                  <span className="font-medium">For you only:</span> {stop.driverNote}
                </p>
              )}
              {stop.callAhead && !done && (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                <label className="bg-warning/15 flex items-start gap-3 rounded-md p-3 text-sm">
                  <Checkbox
                    className="mt-0.5 size-5"
                    checked={ticked[stop.despatchNo] ?? stop.calledAt !== null}
                    aria-label={`Called ${name}`}
                    onCheckedChange={async (checked) => {
                      setTicked((prev) => ({ ...prev, [stop.despatchNo]: checked === true }));
                      setUncalled(null);
                      const exit = await markCalled({
                        payload: {
                          tripNo: trip.tripNo,
                          despatchNo: stop.despatchNo,
                          called: checked === true,
                        },
                        reactivityKeys: [driverKey, tripsKey],
                      });
                      if (Exit.isSuccess(exit)) return;
                      setTicked(({ [stop.despatchNo]: _, ...prev }) => prev);
                      setUncalled({
                        despatchNo: stop.despatchNo,
                        reason: describeCause(exit.cause),
                      });
                    }}
                  />
                  <span>
                    <span className="font-medium">Call ahead</span>
                    {stop.callAheadNote && <span className="block">{stop.callAheadNote}</span>}
                    {uncalled?.despatchNo === stop.despatchNo && (
                      <span role="alert" className="text-destructive block">
                        The call was not recorded. {uncalled.reason}
                      </span>
                    )}
                  </span>
                </label>
              )}
              {done ? (
                <div className="grid gap-2">
                  <StopOutcome
                    tripDate={trip.tripDate}
                    delivery={stop.delivery}
                    waiting={waiting}
                  />
                  {stop.wentAgain ? (
                    <p className="text-sm font-medium">{wentAgainText(stop.wentAgain)}</p>
                  ) : waiting && !waiting.refused ? null : (
                    <div className="flex flex-wrap gap-2">
                      {stop.delivery?.outcome === "not_delivered" && (
                        <Button
                          variant="outline"
                          {...big}
                          aria-label={`Deliver to ${name} after all`}
                          onClick={() => onDeliver(trip, stop)}
                        >
                          Deliver after all
                        </Button>
                      )}
                      {mayChange(stop) && (
                        <Button
                          variant="ghost"
                          {...big}
                          aria-label={`Change delivery to ${name}`}
                          disabled={offline}
                          onClick={() => setChanging(stop)}
                        >
                          Change delivery
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <FindAndCall place={mapStop(stop)} phone={stop.deliverTo.phone} />
                  <Button
                    size="lg"
                    className="col-span-2 h-12"
                    aria-label={`Deliver to ${name}`}
                    onClick={() => onDeliver(trip, stop)}
                  >
                    Deliver
                  </Button>
                  <Button
                    variant="ghost"
                    size="lg"
                    className="col-span-2 h-12"
                    aria-label={`Not delivered to ${name}`}
                    onClick={() => setFailing(stop)}
                  >
                    Not delivered
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {failing && (
        <NotDeliveredDialog
          despatchNo={failing.despatchNo}
          customerName={failing.customerName}
          open
          onOpenChange={(open) => !open && setFailing(null)}
          onSave={async (reason) => {
            await onNotDelivered(trip, failing, reason);
            return null;
          }}
        />
      )}
      {changing?.delivery && (
        <ChangeDeliveryDialog
          despatchNo={changing.despatchNo}
          delivery={changing.delivery}
          lines={changing.lines}
          sizes={palletSizes}
          open
          onOpenChange={(open) => !open && setChanging(null)}
        />
      )}
    </section>
  );
}

/** What is on the load, so the driver takes the right pallets off. */
function StopLines({ lines = [] }: { readonly lines?: TripStopOnTrip["lines"] }) {
  if (lines.length === 0) return null;
  return (
    <ul aria-label="On this load" className="grid gap-0.5 text-sm">
      {lines.map((line) => (
        <li key={line.despatchLineId}>
          <span className="tabular font-semibold">{formatNumber(line.quantity)}</span> ×{" "}
          {/* A blind load's lines have only their description. */}
          <span className={cn(line.description !== "" && "font-mono")}>{line.partNo}</span>{" "}
          {line.description}
        </li>
      ))}
    </ul>
  );
}

/** What became of a stop: as the office has it, or as this phone will send it. */
function StopOutcome({
  tripDate,
  delivery,
  waiting,
}: {
  readonly tripDate: string;
  readonly delivery: StopDelivery | null;
  readonly waiting: QueuedDelivery | undefined;
}) {
  const outcome = waiting?.outcome ?? delivery?.outcome;
  const failed = outcome === "not_delivered";
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      {failed || outcome === "refused" || waiting?.refused ? (
        <TriangleAlertIcon className="text-destructive size-4" />
      ) : (
        <CheckCircle2Icon className="text-success size-4" />
      )}
      {waiting || !delivery ? (
        <>
          {waiting && waitingText(waiting)} ·{" "}
          {waiting?.refused ? "not taken by the office" : "waiting to send"}
        </>
      ) : failed ? (
        <>
          Not delivered at {timeOnTrip(delivery.capturedAt, tripDate)}: {delivery.note}
        </>
      ) : (
        <>
          {outcomeHeading(delivery.outcome)}
          {delivery.receiverName &&
            ` · ${delivery.outcome === "refused" ? "by" : "signed by"} ${delivery.receiverName}`}{" "}
          at {timeOnTrip(delivery.capturedAt, tripDate)}
          {(delivery.outcome === "short" || delivery.outcome === "damaged") && (
            <Badge variant="destructive">{DELIVERY_OUTCOME_LABELS[delivery.outcome]}</Badge>
          )}
        </>
      )}
    </p>
  );
}

/**
 * A collection trip on the driver's phone (PCKm031): each supplier's pick-ups in order, with
 * navigate and call, and a Collected button the driver presses once the goods are on the
 * truck. Pressing it needs signal: the office sees it at once.
 */
function CollectionStops({
  trip,
  day,
  offline,
}: {
  readonly trip: CollectionTrip;
  readonly day: string;
  readonly offline: boolean;
}) {
  const left = trip.collections.filter((c) => c.collectedQty === null).length;
  return (
    <section aria-label={`Collections ${tripLabel(trip.tripNo)}`} className="grid gap-3">
      <TripHead kind=" · Collections" trip={trip} day={day} started={trip.status !== "planned"}>
        {left === 0 ? "All collected" : `${left} of ${trip.collections.length} to collect`}
        {trip.departAt && ` · leaves ${trip.departAt}`}
      </TripHead>
      {trip.notes && <p className="bg-muted rounded-md p-2 text-sm">{trip.notes}</p>}
      <CollectionLines tripNo={trip.tripNo} collections={trip.collections} offline={offline} />
    </section>
  );
}

/**
 * A stop among a trip's drops that is not one: a supplier to collect from, line by line as on a
 * collection trip (docs/transport.md, "Collection stops"), or a quick stop, something to pick up
 * or drop off that is not an order ("Board stops"). Like a collection, Done needs signal.
 */
function PickupStop({
  tripNo,
  stop,
  offline,
}: {
  readonly tripNo: number;
  readonly stop: TripPickup;
  readonly offline: boolean;
}) {
  const mark = useSave(markQuickStopDoneMutation, [driverKey, tripsKey], toastRefusal);
  const collect = stop.kind === "collect";
  const done = pickupDone(stop);
  const title = collect ? stop.supplierName : stop.description;
  const label = TRIP_PICKUP_KIND_LABELS[stop.kind];
  const markDone = (value: boolean) =>
    void mark.run({ tripNo, pickupId: stop.pickupId, done: value });
  const findAndCall = <FindAndCall place={mapPickup(stop)} phone={stop.collectFrom.phone} />;
  return (
    <li
      aria-label={`${collect ? "Collection stop" : label}: ${title}`}
      className={cn(
        "bg-card shadow-card grid gap-3 rounded-xl border-l-4 p-4",
        collect ? "border-primary" : "border-info",
        done && "opacity-70",
      )}
    >
      <StopHead
        mark={
          <Mark
            className={cn(
              "border-2",
              collect ? "border-primary text-primary" : "border-info text-info-ink",
            )}
          >
            <PackageOpenIcon className="size-4" />
          </Mark>
        }
        badge={<PickupBadge kind={stop.kind} />}
        title={title}
        where={stop.collectFrom}
      >
        {!collect && <AskFor name={stop.collectFrom.contactName} />}
        <Facts>
          {(collect || stop.pallets > 0) && (
            <span>
              {collect ? "Pick up" : label} {counted(stop.pallets, "pallet")}
            </span>
          )}
          <span>{stop.arriveAt ? `ETA ${stop.arriveAt}` : "Time not estimated"}</span>
        </Facts>
      </StopHead>
      {stop.notes && <p className="bg-muted rounded-md p-2 text-sm">{stop.notes}</p>}
      {collect ? (
        <>
          {!done && <div className="grid grid-cols-2 gap-2">{findAndCall}</div>}
          <CollectionLines
            tripNo={tripNo}
            collections={stop.collections}
            offline={offline}
            atStop
          />
        </>
      ) : done ? (
        <DoneRow
          undo="Not done after all"
          disabled={mark.busy || offline}
          onClick={() => markDone(false)}
        >
          Done
        </DoneRow>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {findAndCall}
          <Button
            size="lg"
            className="col-span-2 h-12"
            aria-label={`Done: ${stop.description}`}
            disabled={mark.busy || offline}
            onClick={() => markDone(true)}
          >
            {mark.busy ? "Saving…" : "Done"}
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
      payload: { tripNo, poLineId: c.poLineId, collected, ...given({ quantity }) },
      reactivityKeys: [driverKey, tripsKey, ...collectionKeys],
    });
    setBusy(null);
    if (Exit.isFailure(exit)) toastRefusal(exit);
    else setPart(null);
  };
  const locked = busy !== null || offline;
  return (
    <ol className="grid gap-3">
      {collections.map((c) => {
        const done = c.collectedQty !== null;
        const po = `PO ${c.poNo}/${c.lineNo}`;
        const typing = part?.poLineId === c.poLineId ? part.value : null;
        const partQty = typing === null ? Number.NaN : Number(typing);
        const isPart = partQty > 0 && partQty < c.tripQty;
        const address = [...c.collectFrom.lines, ...formatPlace(c.collectFrom)];
        return (
          <li
            key={c.poLineId}
            aria-label={atStop ? `Collect ${po}` : `Collection ${c.seq}: ${c.supplierName}`}
            className={cn(
              "grid gap-3",
              atStop ? "border-t pt-3" : "bg-card shadow-card rounded-xl p-4",
              done && "opacity-70",
            )}
          >
            <StopHead
              {...(!atStop && {
                mark: <SeqMark>{c.seq}</SeqMark>,
                title: c.supplierName,
                where: c.collectFrom,
              })}
            >
              <p className="mt-1 text-sm">
                {c.partNo && <span className="font-mono">{c.partNo} </span>}
                {c.description}
              </p>
              <Facts>
                <span>{po}</span>
                <span>
                  {formatNumber(c.tripQty)} {countWord(c.unitCode, c.tripQty)}
                </span>
                <span>
                  {counted(c.pallets, "pallet")}
                  {c.palletTypes.length > 0 &&
                    ` (${c.palletTypes.map((t) => `${t.pallets} ${t.palletTypeCode}`).join(", ")})`}
                </span>
              </Facts>
            </StopHead>
            {c.collectedQty !== null ? (
              <DoneRow
                undo="Not collected after all"
                disabled={locked}
                onClick={() => void toggle(c, false)}
              >
                Collected {formatNumber(c.collectedQty)} {countWord(c.unitCode, c.collectedQty)}
              </DoneRow>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {!atStop && (
                  <FindAndCall
                    place={address.join(", ").trim() || null}
                    phone={c.collectFrom.phone}
                  />
                )}
                <Button
                  size="lg"
                  className="col-span-2 h-12"
                  aria-label={`Collected from ${c.supplierName}, ${po}`}
                  disabled={locked}
                  onClick={() => void toggle(c, true)}
                >
                  {busy === c.poLineId ? "Saving…" : "Collected"}
                </Button>
                {typing !== null ? (
                  <form
                    className="col-span-2 flex flex-wrap gap-2"
                    onSubmit={submits(() => isPart && toggle(c, true, partQty))}
                  >
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      autoFocus
                      className="h-12 min-w-24 flex-1"
                      aria-label={`Quantity collected, ${po}`}
                      value={typing}
                      onChange={(e) => setPart({ poLineId: c.poLineId, value: e.target.value })}
                    />
                    <Button type="submit" {...big} disabled={!isPart || locked}>
                      Save
                    </Button>
                    <Button variant="ghost" {...big} onClick={() => setPart(null)}>
                      Cancel
                    </Button>
                    {partQty >= c.tripQty && (
                      <p role="alert" className="text-destructive w-full text-sm">
                        Part is less than the {formatNumber(c.tripQty)} to collect. Tap Collected
                        for all of it.
                      </p>
                    )}
                  </form>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="col-span-2"
                    disabled={locked}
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
    const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5;
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => setWhere({ lat: round(coords.latitude), lng: round(coords.longitude) }),
      () => undefined,
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, []);
  return where;
}

function DeliveryForm({
  trip,
  stop,
  wentAgain,
  offTrip,
  driverName,
  palletSizes,
  onInk,
  onCancel,
  onSigned,
}: {
  readonly trip: Trip;
  readonly stop: TripStopOnTrip;
  /** The load has gone on another trip since: it can't be signed for on this one. */
  readonly wentAgain: TripStopOnTrip["wentAgain"];
  /** The office has taken the stop off the trip since the form opened. */
  readonly offTrip: boolean;
  readonly driverName: string;
  readonly palletSizes: ReadonlyArray<PalletSizeChoice>;
  /** Whether it holds a signature, which leaving would lose. */
  readonly onInk: (inked: boolean) => void;
  readonly onCancel: () => void;
  readonly onSigned: (item: Omit<QueuedDelivery, "account">) => Promise<void>;
}) {
  const [receiver, setReceiver] = useState("");
  const [outcome, setOutcome] = useState<SignedOutcome>("delivered");
  const [note, setNote] = useState("");
  const [inked, setInked] = useState(false);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const longForm = useLongForm(saving);
  const pad = useRef<SignaturePadHandle>(null);
  const location = useLocation();
  const exception = outcome !== "delivered";
  const counting = useDeliveryCounts();
  // As the paper with the load names them: the receiver reads this screen.
  const lines = shownLines(stop);

  const confirm = async () => {
    setError(null);
    const name = receiver.trim();
    if (receiverNeeded(outcome) && name === "")
      return setError("Enter the name of the person receiving the load.");
    if (exception && note.trim() === "")
      return setError(
        `Add a short note about what was ${DELIVERY_OUTCOME_LABELS[outcome].toLowerCase()}.`,
      );
    const counts = readCounts(counting, lines, outcome === "short");
    if (typeof counts === "string") return setError(counts);
    const signature = pad.current?.canvas() ?? null;
    if (!signature) return setError("Get a signature first: the pad is empty.");
    setSaving(true);
    try {
      const capturedAt = new Date();
      // The receipt is read by people: it says the right time though the phone's clock is wrong.
      const signedAt = officeNow();
      const receipt = await drawReceipt({
        title: `Proof of delivery · BOL ${stop.despatchNo}`,
        lines: [
          `${stop.customerName}${stop.deliverTo.name !== stop.customerName ? ` · ${stop.deliverTo.name}` : ""}`,
          [...stop.deliverTo.lines, ...formatPlace(stop.deliverTo)].join(", "),
          stop.customerPos.length > 0 ? `PO ${stop.customerPos.join(", ")}` : "",
          name ? `${receiverLabel(outcome)}: ${name}` : "",
          `Outcome: ${DELIVERY_OUTCOME_LABELS[outcome]}${note.trim() ? ` · ${note.trim()}` : ""}`,
          ...goodsLines(stop.lines ?? [], counts.shortLines),
          ...countLines({ emptyPallets: counts.emptyPallets }, [], palletSizes),
          `Signed: ${dateTime(signedAt)}`,
          `Location: ${location ? `${location.lat}, ${location.lng}` : "not available"}`,
          `${tripLabel(trip.tripNo)} · ${trip.truckName}${driverName ? ` · ${driverName}` : ""}`,
        ].filter((line) => line.trim() !== ""),
        signature,
        photo,
      });
      // What the customer may be emailed: the signature, never the photo, the location, the
      // note or who drove (docs/transport.md, "Emailing the proof of delivery").
      const customerCopy = await drawReceipt({
        title: `Proof of delivery · ${paperName(stop)}`,
        lines: customerCopyLines(stop, {
          outcome,
          receiverName: name,
          capturedAt: signedAt,
          shortLines: counts.shortLines,
        }),
        signature,
        photo: null,
      });
      await onSigned({
        key: newKey(),
        tripNo: trip.tripNo,
        despatchNo: stop.despatchNo,
        customerName: stop.customerName,
        outcome,
        receiverName: name,
        note: note.trim(),
        ...counts,
        location,
        capturedAt: capturedAt.toISOString(),
        receipt: toBase64(receipt),
        customerCopy: toBase64(customerCopy),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the delivery");
      setSaving(false);
    }
  };

  return (
    <section {...longForm} aria-label={`Deliver to ${stopName(stop)}`} className="grid gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <ArrowLeftIcon />
          All stops
        </Button>
      </div>
      {(wentAgain || offTrip) && (
        <p
          role="alert"
          className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg p-3 text-sm"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          {wentAgain
            ? wentAgainText(wentAgain)
            : `BOL ${stop.despatchNo} is no longer on ${tripLabel(trip.tripNo)}. Call the office before you leave the goods.`}
        </p>
      )}
      <div className="bg-card shadow-card grid gap-1 rounded-xl p-4">
        <h2 className="text-lg font-semibold">{stopName(stop)}</h2>
        <p className="text-muted-foreground text-sm">
          {stop.customerPos.length > 0 && `PO ${stop.customerPos.join(", ")} · `}
          {paperName(stop)} · {counted(stop.pallets, "pallet")}
          {stop.weightLb !== null &&
            ` · ${weightText(Math.round(stop.weightLb), stop.weightEstimated)}`}
        </p>
        <StopLines lines={lines} />
      </div>
      <div className="bg-card shadow-card grid gap-4 rounded-xl p-4">
        <ReceiverField
          id="receiver"
          className="h-12 text-base"
          outcome={outcome}
          autoCapitalize="words"
          enterKeyHint="next"
          placeholder={outcome === "refused" ? "Name, if they gave one" : "Receiver's name"}
          value={receiver}
          onType={setReceiver}
        />
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Anything wrong with the load?</legend>
          <OutcomeButtons
            outcomes={SignedOutcome.literals}
            outcome={outcome}
            onPick={setOutcome}
            className="h-12"
          />
        </fieldset>
        <NoteField
          id="note"
          label={exception ? "What happened? (required)" : "Note (optional)"}
          className="text-base"
          placeholder={exception ? "e.g. 1 pallet short" : "e.g. left at dock door 3"}
          value={note}
          onType={setNote}
        />
        {outcome === "short" && <ShortLineFields lines={lines} state={counting} />}
        <EmptyPalletFields sizes={palletSizes} state={counting} />
        <div className="grid gap-2">
          <span className="text-sm font-medium">Signature</span>
          <SignaturePad
            ref={pad}
            onInk={(next) => {
              setInked(next);
              onInk(next);
            }}
          />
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
                <Button variant="outline" size="sm" onClick={() => setPhoto(null)}>
                  Remove photo
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" {...big} asChild>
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
        <Refusal message={error} plain />
        <Button
          size="lg"
          className="h-14 text-base"
          disabled={saving || Boolean(wentAgain)}
          data-save=""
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
  /** Keeps the delivery on the phone, then tries to send it. */
  readonly add: (item: Omit<QueuedDelivery, "account">) => Promise<SendResult>;
  readonly flush: () => Promise<void>;
  readonly discard: (key: string) => void;
}

const SEND_TIMEOUT_MS = 20_000;

/**
 * Deliveries signed on this phone and not yet sent. Each is saved first, then sent; it is
 * sent again when the phone comes back online and every 30 seconds, until the server has it.
 * The server records a key once, so a delivery sent twice counts once.
 */
function useDeliveryQueue(account: string): DeliveryQueue {
  const record = useAtomSet(recordDeliveryMutation, { mode: "promiseExit" });
  const recordFailed = useAtomSet(recordNotDeliveredMutation, { mode: "promiseExit" });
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
    async (item: QueuedDelivery): Promise<SendResult> => {
      const what = {
        tripNo: item.tripNo,
        despatchNo: item.despatchNo,
        location: item.location,
        capturedAt: new Date(item.capturedAt),
        // By the same clock: how long it waited is right though the phone's time may not be.
        sentAt: new Date(),
        idempotencyKey: item.key,
      };
      // One kept by an older version may be too long to send; the receipt has it in full.
      const note = item.note.slice(0, RECEIPT_NOTE_MAX);
      const reactivityKeys = [driverKey, tripsKey];
      const sending =
        item.outcome === "not_delivered"
          ? recordFailed({ payload: sendsAgain({ ...what, reason: note }), reactivityKeys })
          : record({
              payload: sendsAgain({
                ...what,
                outcome: item.outcome,
                receiverName: item.receiverName.slice(0, RECEIVER_NAME_MAX),
                note,
                ...(item.shortLines ? { shortLines: item.shortLines } : {}),
                ...(item.emptyPallets ? { emptyPallets: item.emptyPallets } : {}),
                receipt: fromBase64(item.receipt),
                // One queued by an older version has none, and is never emailed to the customer.
                ...(item.customerCopy ? { customerCopy: fromBase64(item.customerCopy) } : {}),
              }),
              reactivityKeys,
            });
      // Weak signal can leave a request hanging: give up after a while and keep it queued.
      // The idempotency key makes a late arrival and the retry the same delivery.
      const exit = await Promise.race([
        sending,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), SEND_TIMEOUT_MS)),
      ]);
      if (exit === null) return { kind: "waiting" };
      if (Exit.isSuccess(exit)) {
        update((all) => all.filter((q) => q.key !== item.key));
        return { kind: "sent" };
      }
      const tag = (Cause.squash(exit.cause) as { _tag?: string } | null | undefined)?._tag;
      // A delivery this phone can't put into a message never will: trying again is no use.
      const unsendable = tag === "SchemaError";
      if ((tag && REFUSALS.has(tag)) || unsendable) {
        const reason = unsendable ? "This phone could not send it." : describeCause(exit.cause);
        update((all) => all.map((q) => (q.key === item.key ? { ...q, refused: reason } : q)));
        return { kind: "refused", reason };
      }
      return { kind: "waiting" };
    },
    [record, recordFailed, update],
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

  const add = async (item: Omit<QueuedDelivery, "account">): Promise<SendResult> => {
    const queued = { ...item, account };
    update((all) => [...all.filter((q) => q.despatchNo !== item.despatchNo), queued]);
    if (navigator.onLine === false) return { kind: "waiting" };
    return send(queued);
  };

  return {
    items,
    sending,
    add,
    flush,
    discard: (key) => update((all) => all.filter((q) => q.key !== key)),
  };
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
            {waiting.length} {waiting.every((q) => q.outcome !== "not_delivered") ? "signed " : ""}
            {waiting.length === 1 ? "delivery" : "deliveries"} waiting to send. They go by
            themselves when there is signal.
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
