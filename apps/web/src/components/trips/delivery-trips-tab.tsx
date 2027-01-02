import {
  type DeliveryBoardTrip,
  type DeliveryCard,
  dayTripName,
  TRIP_STATUS_LABELS,
  tripLabel,
} from "@rl-one/domain";
import { LockIcon, PackageIcon, TruckIcon } from "lucide-react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type DayTrip, useBoard } from "./board-context";
import {
  AddNoteButton,
  AddStopAt,
  AddTripButton,
  bolCount,
  dayText,
  Empty,
  EntryCard,
  entryCards,
  freeLane,
  isOurs,
  Lane,
  LaneCount,
  palletsOf,
  ShippedOnTrip,
  SPACES,
  TripMaps,
  TripMenu,
  TripNoLink,
  TripWarnings,
  tripDrop,
  tripLane,
  tripPlace,
  tripsOn,
} from "./delivery-board";
import { entryKey, isNote, isStop } from "./delivery-board-order";
import { BesideStrip } from "./pinned-scroll-strip";

/**
 * The delivery schedule's Trips tab: the week's trips as columns, day by day, after the week's
 * deliveries on none. Everything moves between them through the board's own calls.
 */
export function DeliveryTripsTab() {
  const board = useBoard();
  // The week shown: the board's first five days.
  const week = board.days.slice(0, 5);
  return (
    <section aria-label="Trips" data-trips-tab>
      <BesideStrip name="delivery-trips" fixed={<NotOnTripColumn week={week} />}>
        <div className="flex min-w-max items-start gap-4">
          {week.map((date) => (
            <DayGroup key={date} date={date} />
          ))}
        </div>
      </BesideStrip>
    </section>
  );
}

/** The week's deliveries on no trip: planned for a day, or not planned and due by Friday. */
function NotOnTripColumn({ week }: { readonly week: ReadonlyArray<string> }) {
  const board = useBoard();
  const entries = week.flatMap((d) => board.entriesAt(freeLane(d)));
  const onDays = new Set(entries);
  const dayOf = (c: DeliveryCard) => {
    const place = board.placeOf(c);
    return place.lane === "day" ? place.date : null;
  };
  const cards = board.cards
    .filter(
      (c) =>
        onDays.has(c) ||
        (board.placeOf(c).lane === "unscheduled" && c.dueOn <= week.at(-1)! && board.shows(c)),
    )
    .sort(
      (a, b) =>
        (dayOf(a) ?? "").localeCompare(dayOf(b) ?? "") ||
        a.dueOn.localeCompare(b.dueOn) ||
        a.customerName.localeCompare(b.customerName),
    );
  const others = entries.filter((e) => isNote(e) || isStop(e));
  let heading: string | null | undefined;
  return (
    <Lane
      onTrips
      label="Not on a trip"
      laneKey="none"
      drop={{ id: "off-trip", data: { place: null, name: "Not on a trip" } }}
      title="Not on a trip"
      facts={<LaneCount cards={cards} />}
    >
      {cards.length === 0 && others.length === 0 && (
        <Empty>Every delivery this week is on a trip.</Empty>
      )}
      {/* Days mix here, so there is no order to drag anything into. */}
      {entryCards(others.filter(isNote), false)}
      {cards.flatMap((c) => {
        const day = dayOf(c);
        const head =
          day === heading ? null : (
            <span
              key={`h-${day ?? "none"}`}
              className="text-muted-foreground px-1 pt-1 text-[11px] font-medium"
            >
              {day === null ? "Not planned for a day" : `Planned ${dayText(day)}`}
            </span>
          );
        heading = day;
        return [head, <EntryCard key={entryKey(c)} entry={c} orderable={false} />];
      })}
      {entryCards(others.filter(isStop), false)}
    </Lane>
  );
}

/** A day's trips side by side under its date, with Add trip. */
function DayGroup({ date }: { readonly date: string }) {
  const board = useBoard();
  const trips = tripsOn(board, date);
  const isToday = date === board.today;
  return (
    <section
      aria-label={`Trips on ${dayText(date)}`}
      data-trips-day={date}
      className={cn("flex flex-col gap-2", date < board.today && "opacity-75")}
    >
      <div className="flex items-center gap-2 px-1">
        <h3 className={cn("text-[13px] font-semibold", isToday && "text-brand-ink")}>
          {dayText(date)}
          {isToday ? " · Today" : ""}
        </h3>
        {board.canEdit && <AddTripButton date={date} />}
      </div>
      <div className="flex items-start gap-3">
        {trips.length === 0 && (
          <div className="w-48">
            <Empty>No trips yet.</Empty>
          </div>
        )}
        {trips.map((t) => (
          <TripColumn key={tripLane(t)} trip={t} />
        ))}
      </div>
    </section>
  );
}

function TripColumn({ trip }: { readonly trip: DayTrip }) {
  const board = useBoard();
  const entries = board.entriesAt(tripLane(trip));
  const ours = isOurs(trip) ? trip : undefined;
  const left = ours !== undefined && ours.status !== "planned";
  const Icon = ours ? TruckIcon : PackageIcon;
  const addNote = <AddNoteButton place={tripPlace(trip)} />;
  return (
    <Lane
      onTrips
      label={`${dayTripName(trip)}${ours ? `, ${tripLabel(ours.tripNo)}` : ` on ${dayText(trip.tripDate)}`}`}
      laneKey={isOurs(trip) ? `t${trip.tripNo}` : `c${trip.courierTripId}`}
      drop={tripDrop(trip)}
      faded={left && "opacity-80"}
      title={
        <>
          <Icon className="text-muted-foreground size-3.5" aria-hidden />
          {dayTripName(trip)}
          {ours ? (
            <>
              <TripNoLink trip={ours} className="text-[10.5px] font-normal" />
              <span
                className={cn(
                  "ml-auto rounded px-1 text-[10.5px] font-medium",
                  left ? "bg-muted-foreground/15" : "text-muted-foreground",
                )}
              >
                {left && <LockIcon className="mr-0.5 inline size-2.5 align-[-1px]" aria-hidden />}
                {TRIP_STATUS_LABELS[ours.status]}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground ml-auto text-[10.5px] font-medium">Courier</span>
          )}
          <TripMaps trip={trip} />
        </>
      }
      facts={
        <span className="text-muted-foreground flex flex-col text-[11px]">
          <span>
            {formatDate(trip.tripDate)} ·{" "}
            {isOurs(trip) ? trip.truckName : trip.carrier || "No carrier yet"}
          </span>
          {ours ? (
            <OurFacts trip={ours} />
          ) : (
            <span className="tabular">{palletsOf(board.cardsAt(tripLane(trip)))} plt</span>
          )}
        </span>
      }
      menu={<TripMenu trip={trip} />}
    >
      {entries.length === 0 && (
        <Empty>{left ? "No order lines on it." : "Drop a delivery here."}</Empty>
      )}
      {entryCards(entries)}
      {ours && <ShippedOnTrip trip={ours} />}
      {board.canEdit &&
        (ours ? (
          <span className="flex flex-wrap">
            {addNote}
            {!left && <AddStopAt place={tripPlace(ours)} />}
          </span>
        ) : (
          addNote
        ))}
    </Lane>
  );
}

function OurFacts({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const bols = bolCount(trip);
  return (
    <>
      <span>
        {trip.driverName ?? "No driver yet"}
        {trip.departAt ? ` · leaves ${trip.departAt}` : ""}
      </span>
      <span
        className={cn("tabular", trip.spotsUsed > trip.spots && "text-critical-ink font-semibold")}
        title={SPACES}
      >
        {trip.spotsUsed}/{trip.spots} pallet spaces
        {bols && ` · ${bols}`}
      </span>
      <TripWarnings trip={trip} />
    </>
  );
}
