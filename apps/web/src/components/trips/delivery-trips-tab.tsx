import {
  type CourierTrip,
  type DeliveryBoard,
  type DeliveryBoardTrip,
  type DeliveryCard,
  dayTripName,
  TRIP_STATUS_LABELS,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { LockIcon, PackageIcon, TruckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  AddNoteButton,
  AddStopAt,
  AddTripButton,
  BesideStrip,
  CourierMenu,
  cardKey,
  courierDrop,
  DeliveryCardView,
  type DropData,
  dayText,
  isNote,
  LANE_LIST,
  LaneCount,
  NoteCard,
  noteKey,
  palletsOf,
  ShippedOnTrip,
  StopsAt,
  TripEntries,
  TripMenu,
  TripWarnings,
  tripDrop,
  useBoard,
  useTarget,
} from "./delivery-board";
import { RouteMapsMenu } from "./route-maps";

/**
 * The delivery schedule's Trips tab (Trello card 79): the week's trips as columns, day by day,
 * our trips (Trip 1, Trip 2) then courier trips (Courier 1), after a "Not on a trip" column of
 * the week's deliveries on none. Cards drag between them as on the board, through the same
 * calls; a trip that has left is locked. Board stops (docs/transport.md, "Board stops") show on
 * our trips' columns and, on a day with no trip, under "Not on a trip"; courier trips take none.
 * Notes (Trello card 81) sit among a trip's cards in its order, and each trip sends its stops to
 * Google Maps (card 82).
 */
export function DeliveryTripsTab({ board }: { readonly board: DeliveryBoard }) {
  const ctx = useBoard();
  // The week shown: the board's first five days.
  const week = board.days.slice(0, 5);
  const last = week[week.length - 1]!;
  const inWeek = new Set<string>(week);

  const onTrip = new Map<string, Array<DeliveryCard>>();
  const notOnTrip: Array<DeliveryCard> = [];
  for (const card of board.cards) {
    const place = ctx.placeOfCard(card);
    if (place.lane === "day" && inWeek.has(place.date)) {
      const key =
        place.tripNo !== null && board.trips.some((t) => t.tripNo === place.tripNo)
          ? `t${place.tripNo}`
          : place.courierTripId != null &&
              board.courierTrips.some((t) => t.courierTripId === place.courierTripId)
            ? `c${place.courierTripId}`
            : null;
      if (key === null) notOnTrip.push(card);
      else onTrip.set(key, [...(onTrip.get(key) ?? []), card]);
    } else if (place.lane === "unscheduled" && card.dueOn <= last) {
      notOnTrip.push(card);
    }
  }
  // A trip's cards in its order, as on the board; both through the Stock filter.
  const cardsOn = (key: string) => ctx.shown(onTrip.get(key) ?? []);

  return (
    <section aria-label="Trips" data-trips-tab>
      <BesideStrip
        name="delivery-trips"
        fixed={<NotOnTripColumn cards={notOnTrip.filter(ctx.shows)} week={week} />}
      >
        <div className="flex min-w-max items-start gap-4">
          {week.map((date) => (
            <DayGroup
              key={date}
              date={date}
              trips={board.trips.filter((t) => t.tripDate === date)}
              couriers={board.courierTrips.filter((t) => t.tripDate === date)}
              cardsOn={cardsOn}
            />
          ))}
        </div>
      </BesideStrip>
    </section>
  );
}

function Column({
  label,
  dataKey,
  drop,
  title,
  facts,
  menu,
  locked,
  children,
}: {
  readonly label: string;
  readonly dataKey: string;
  readonly drop: { readonly id: string; readonly data: DropData };
  readonly title: ReactNode;
  readonly facts: ReactNode;
  readonly menu?: ReactNode;
  readonly locked?: boolean;
  readonly children: ReactNode;
}) {
  const { drop: target, highlight } = useTarget(drop.id, drop.data);
  return (
    <section
      ref={target.setNodeRef}
      aria-label={label}
      data-trip-column={dataKey}
      className={cn(
        "group/trip bg-muted/60 relative flex w-64 shrink-0 flex-col rounded-xl border transition-colors",
        highlight && "bg-brand-soft/60 ring-brand/50 ring-2",
        locked && "opacity-80",
      )}
    >
      <header className="flex flex-col gap-0.5 px-3 pt-3 pb-2 pr-7">
        <h3 className="flex items-center gap-1.5 text-[13px] leading-snug font-semibold">
          {title}
        </h3>
        {facts}
      </header>
      {menu}
      <div
        data-scroll-y={dataKey}
        className={cn("flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2 [&>*]:shrink-0", LANE_LIST)}
      >
        {children}
      </div>
    </section>
  );
}

function Empty({ children }: { readonly children: ReactNode }) {
  return (
    <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
      {children}
    </span>
  );
}

/** The week's deliveries on no trip: planned for a day, or not planned and due by Friday. */
function NotOnTripColumn({
  cards,
  week,
}: {
  readonly cards: ReadonlyArray<DeliveryCard>;
  readonly week: ReadonlyArray<string>;
}) {
  const ctx = useBoard();
  const stops = week.some((d) => ctx.stopsAt(`day:${d}:free`).length > 0);
  const notes = week.flatMap((d) => ctx.entriesAt(`day:${d}:free`).filter(isNote));
  const dayOf = (c: DeliveryCard) => {
    const place = ctx.placeOfCard(c);
    return place.lane === "day" ? place.date : null;
  };
  const sorted = [...cards].sort(
    (a, b) =>
      (dayOf(a) ?? "").localeCompare(dayOf(b) ?? "") ||
      a.dueOn.localeCompare(b.dueOn) ||
      a.customerName.localeCompare(b.customerName),
  );
  let heading: string | null | undefined;
  return (
    <Column
      label="Not on a trip"
      dataKey="none"
      drop={{ id: "off-trip", data: { kind: "off-trip" } }}
      title="Not on a trip"
      facts={<LaneCount cards={cards} />}
    >
      {sorted.length === 0 && !stops && notes.length === 0 && (
        <Empty>Every delivery this week is on a trip.</Empty>
      )}
      {/* The days' notes on no trip; days mix here, so no order to drag them into. */}
      {notes.map((n) => (
        <NoteCard key={noteKey(n)} note={n} orderable={false} />
      ))}
      {sorted.flatMap((c) => {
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
        // Days' cards mix here, sorted by day: no order to drag them into.
        return [head, <DeliveryCardView key={cardKey(c)} card={c} orderable={false} />];
      })}
      {week.map((d) => (
        <StopsAt key={d} laneKey={`day:${d}:free`} orderable={false} />
      ))}
    </Column>
  );
}

/** A day's trips side by side under its date, with Add trip. */
function DayGroup({
  date,
  trips,
  couriers,
  cardsOn,
}: {
  readonly date: string;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly couriers: ReadonlyArray<CourierTrip>;
  readonly cardsOn: (key: string) => ReadonlyArray<DeliveryCard>;
}) {
  const ctx = useBoard();
  const isToday = date === ctx.today;
  return (
    <section
      aria-label={`Trips on ${dayText(date)}`}
      data-trips-day={date}
      className={cn("flex flex-col gap-2", date < ctx.today && "opacity-75")}
    >
      <div className="flex items-center gap-2 px-1">
        <h3 className={cn("text-[13px] font-semibold", isToday && "text-brand-ink")}>
          {dayText(date)}
          {isToday ? " · Today" : ""}
        </h3>
        {ctx.canEdit && <AddTripButton date={date} />}
      </div>
      <div className="flex items-start gap-3">
        {trips.length + couriers.length === 0 && (
          <div className="w-48">
            <Empty>No trips yet.</Empty>
          </div>
        )}
        {trips.map((t) => (
          <OurTripColumn key={t.tripNo} trip={t} />
        ))}
        {couriers.map((t) => (
          <CourierColumn key={t.courierTripId} trip={t} cards={cardsOn(`c${t.courierTripId}`)} />
        ))}
      </div>
    </section>
  );
}

function OurTripColumn({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const ctx = useBoard();
  const stopsKey = `day:${trip.tripDate}:${trip.tripNo}`;
  const left = trip.status !== "planned";
  const over = trip.spotsUsed > trip.spots;
  return (
    <Column
      label={`${dayTripName(trip)}, ${tripLabel(trip.tripNo)}`}
      dataKey={`t${trip.tripNo}`}
      drop={{ id: `trip:${trip.tripNo}`, data: tripDrop(trip) }}
      locked={left}
      title={
        <>
          <TruckIcon className="text-muted-foreground size-3.5" aria-hidden />
          {dayTripName(trip)}
          <Link
            to="/trips"
            search={{ date: trip.tripDate, trip: trip.tripNo }}
            className="text-muted-foreground font-mono text-[10.5px] font-normal hover:underline"
          >
            {tripLabel(trip.tripNo)}
          </Link>
          <span
            className={cn(
              "ml-auto rounded px-1 text-[10.5px] font-medium",
              left ? "bg-muted-foreground/15" : "text-muted-foreground",
            )}
          >
            {left && <LockIcon className="mr-0.5 inline size-2.5 align-[-1px]" aria-hidden />}
            {TRIP_STATUS_LABELS[trip.status]}
          </span>
          <RouteMapsMenu stops={trip.route} name={dayTripName(trip)} />
        </>
      }
      facts={
        <span className="text-muted-foreground flex flex-col text-[11px]">
          <span>
            {formatDate(trip.tripDate)} · {trip.truckName}
          </span>
          <span>
            {trip.driverName ?? "No driver yet"}
            {trip.departAt ? ` · leaves ${trip.departAt}` : ""}
          </span>
          <span
            className={cn("tabular", over && "text-critical-ink font-semibold")}
            title="Pallet spaces used of the truck's"
          >
            {trip.spotsUsed}/{trip.spots} pallet spaces
            {trip.stops > 0 ? ` · ${trip.stops} BOL${trip.stops === 1 ? "" : "s"}` : ""}
          </span>
          <TripWarnings trip={trip} />
        </span>
      }
      menu={<TripMenu trip={trip} />}
    >
      {ctx.entriesAt(stopsKey).length === 0 && (
        <Empty>{left ? "No order lines on it." : "Drop a delivery here."}</Empty>
      )}
      <TripEntries laneKey={stopsKey} />
      <StopsAt laneKey={stopsKey} />
      <ShippedOnTrip trip={trip} />
      {ctx.canEdit && (
        <span className="flex flex-wrap">
          <AddNoteButton place={{ lane: "day", date: trip.tripDate, tripNo: trip.tripNo }} />
          {!left && <AddStopAt place={{ lane: "day", date: trip.tripDate, tripNo: trip.tripNo }} />}
        </span>
      )}
    </Column>
  );
}

function CourierColumn({
  trip,
  cards,
}: {
  readonly trip: CourierTrip;
  readonly cards: ReadonlyArray<DeliveryCard>;
}) {
  const ctx = useBoard();
  const laneKey = `day:${trip.tripDate}:c${trip.courierTripId}`;
  return (
    <Column
      label={`${dayTripName(trip)} on ${dayText(trip.tripDate)}`}
      dataKey={`c${trip.courierTripId}`}
      drop={{ id: `courier:${trip.courierTripId}`, data: courierDrop(trip) }}
      title={
        <>
          <PackageIcon className="text-muted-foreground size-3.5" aria-hidden />
          {dayTripName(trip)}
          <span className="text-muted-foreground ml-auto text-[10.5px] font-medium">Courier</span>
          <RouteMapsMenu
            stops={ctx.courierRoute(trip.courierTripId)}
            name={dayTripName(trip)}
            back={false}
          />
        </>
      }
      facts={
        <span className="text-muted-foreground flex flex-col text-[11px]">
          <span>
            {formatDate(trip.tripDate)} · {trip.carrier || "No carrier yet"}
          </span>
          <span className="tabular">{palletsOf(cards)} plt</span>
        </span>
      }
      menu={<CourierMenu trip={trip} />}
    >
      {ctx.entriesAt(laneKey).length === 0 && <Empty>Drop a delivery here.</Empty>}
      <TripEntries laneKey={laneKey} />
      {ctx.canEdit && (
        <AddNoteButton
          place={{
            lane: "day",
            date: trip.tripDate,
            tripNo: null,
            courierTripId: trip.courierTripId,
          }}
        />
      )}
    </Column>
  );
}
