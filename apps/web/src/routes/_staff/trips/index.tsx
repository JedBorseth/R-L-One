import { useAtomValue } from "@effect/atom-react";
import { type Trip, type TripBoard, tripLabel } from "@rl-one/domain";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  ListOrderedIcon,
  PlusIcon,
  RouteIcon,
  SparklesIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyMessage } from "@/components/app/page";
import { useCommentCounts } from "@/components/comments/comments-button";
import { DateInput } from "@/components/date-input";
import { PrintBolsButton } from "@/components/despatch/despatch-notes-print";
import { ShipProvider } from "@/components/despatch/ship-line-dialog";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { FreeSpaces } from "@/components/trips/free-spaces";
import { LeftFromEarlier } from "@/components/trips/left-from-earlier";
import { MoveStopMenu } from "@/components/trips/move-stop-menu";
import { StopSummary, TripCard } from "@/components/trips/trip-card";
import type { TripTarget } from "@/components/trips/trip-dialogs";
import { stopBols } from "@/components/trips/trip-rows";
import { TripsNav } from "@/components/trips/trips-nav";
import { UnmappedPlaces } from "@/components/trips/unmapped-addresses";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, formatDate } from "@/lib/format";
import { useRestorePlanningScroll } from "@/lib/planning-back";
import { openedLater } from "@/lib/preloadable";
import { useSaveInTurn } from "@/lib/save-in-turn";
import { number, searchParams, string } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { transportSettingsAtom } from "@/rpc/transport";
import { addTripStopsMutation, deliveryRecordKeys, tripAtom, tripBoardAtom } from "@/rpc/trips";

const TripDialog = openedLater(() =>
  import("@/components/trips/trip-dialogs").then((m) => m.TripDialog),
);
const PlanDialog = openedLater(() =>
  import("@/components/trips/trip-dialogs").then((m) => m.PlanDialog),
);

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const tripsSearch = searchParams({
  date: (value) => {
    const s = string(value);
    return s && ISO.test(s) ? s : undefined;
  },
  /** The trip a link opened the day for: picked out and scrolled to. */
  trip: number,
});

export const Route = createFileRoute("/_staff/trips/")({
  validateSearch: tripsSearch,
  component: TripsPage,
});

function TripsPage() {
  const { date, trip } = Route.useSearch();
  // A trip with no day (one found in ⌘K): look its day up and open that.
  if (trip !== undefined && date === undefined) {
    return (
      <Page title="Trips">
        <QueryView atom={tripAtom(trip)}>
          {(found) => (
            <Navigate to="/trips" search={{ date: found.tripDate, trip: found.tripNo }} replace />
          )}
        </QueryView>
      </Page>
    );
  }
  return <TripDay />;
}

function TripDay() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const today = useToday();
  const date = search.date ?? today;
  const { canCall } = useAccess();
  const canEdit = canCall("setTripStops");
  const [target, setTarget] = useState<TripTarget | null>(null);
  // The day being planned: it stays that day though midnight passes with the plan open.
  const [planning, setPlanning] = useState<string | null>(null);
  const board = useAtomValue(tripBoardAtom(date));
  const stops = AsyncResult.match(useAtomValue(tripBoardAtom(planning ?? date)), {
    onInitial: () => [],
    onFailure: () => [],
    onSuccess: ({ value }) => [...value.waiting, ...value.trips.flatMap((t) => t.stops)],
  });

  const trips = AsyncResult.isSuccess(board) ? board.value.trips : [];

  const goTo = (next: string) =>
    navigate({
      search: (prev) => ({
        ...prev,
        date: next === today ? undefined : next,
        trip: undefined,
      }),
    });

  return (
    <Page
      title="Trips"
      description="Our own truck's deliveries, day by day: what goes on each trip, in what order, and whether it fits."
      actions={
        <>
          <TripsNav current="day" />
          {canEdit && (
            <>
              <Button size="sm" variant="outline" onClick={() => setPlanning(date)}>
                <SparklesIcon />
                Plan the day
              </Button>
              <Button size="sm" onClick={() => setTarget({ kind: "new", date })}>
                <PlusIcon />
                New trip
              </Button>
            </>
          )}
        </>
      }
    >
      <TripDialog target={target} onOpenChange={(open) => !open && setTarget(null)} />
      <PlanDialog
        date={planning ?? date}
        open={planning !== null}
        onOpenChange={(open) => setPlanning(open ? date : null)}
        stops={stops}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          className="size-9"
          aria-label="Day before"
          onClick={() => goTo(addDays(date, -1))}
        >
          <ChevronLeftIcon />
        </Button>
        <DateInput
          aria-label="Day"
          className="h-9 w-40"
          value={date}
          onChange={(next) => next !== undefined && goTo(next)}
        />
        <Button
          variant="outline"
          size="icon"
          className="size-9"
          aria-label="Day after"
          onClick={() => goTo(addDays(date, 1))}
        >
          <ChevronRightIcon />
        </Button>
        {date !== today && (
          <Button variant="ghost" size="sm" onClick={() => goTo(today)}>
            Today
          </Button>
        )}
        <span className="text-muted-foreground text-sm">{formatDate(date)}</span>
        {trips.length > 0 && <PrintDay date={date} trips={trips} />}
      </div>
      {/* Each planned line's Ship button opens over the day (Trello card 83). */}
      <ShipProvider>
        <QueryView atom={tripBoardAtom(date)}>
          {(data) => (
            <BoardView
              board={data}
              picked={search.trip}
              canEdit={canEdit}
              onEdit={(trip) => setTarget({ kind: "edit", trip })}
              onNewWith={(despatchNos) => setTarget({ kind: "new", date, despatchNos })}
            />
          )}
        </QueryView>
      </ShipProvider>
    </Page>
  );
}

/** The day's paperwork, every trip in one print: pick lists, drop lists, and the BOLs on them. */
function PrintDay({ date, trips }: { readonly date: string; readonly trips: ReadonlyArray<Trip> }) {
  const bols = trips.flatMap((t) => stopBols(t.stops));
  return (
    <fieldset className="ml-auto flex flex-wrap items-center gap-2">
      <legend className="sr-only">Print the day</legend>
      <Button variant="outline" asChild>
        <Link to="/trips/print" search={{ date, doc: "pick" }}>
          <ClipboardListIcon />
          Print pick lists
        </Link>
      </Button>
      <Button variant="outline" asChild>
        <Link to="/trips/print" search={{ date, doc: "drop" }}>
          <ListOrderedIcon />
          Print drop lists
        </Link>
      </Button>
      {bols.length > 0 && <PrintBolsButton despatchNos={bols} asGiven />}
    </fieldset>
  );
}

function BoardView({
  board,
  picked,
  canEdit,
  onEdit,
  onNewWith,
}: {
  readonly board: TripBoard;
  readonly picked: number | undefined;
  readonly canEdit: boolean;
  readonly onEdit: (trip: Trip) => void;
  readonly onNewWith: (despatchNos: ReadonlyArray<number>) => void;
}) {
  const settings = AsyncResult.getOrElse(useAtomValue(transportSettingsAtom), () => null);
  const { can } = useAccess();
  const seesPlaces = can("contacts.view") && can("despatch.view");
  // Back from printing a BOL shipped here: where the day was scrolled to.
  useRestorePlanningScroll();
  const addStops = useSaveInTurn(addTripStopsMutation);
  const planned = board.trips.filter((t) => t.status === "planned");
  const comments = useCommentCounts(
    "trip",
    board.trips.map((t) => String(t.tripNo)),
  );

  // The BOLs ticked to go on together, and those being saved to a trip now.
  const [ticked, setTicked] = useState<ReadonlyArray<number>>([]);
  const [adding, setAdding] = useState<ReadonlyArray<number>>([]);
  const free = board.waiting.map((s) => s.despatchNo).filter((no) => !adding.includes(no));
  const chosen = free.filter((no) => ticked.includes(no));

  /** Puts the ticked BOLs on a trip after the stops it has now, whoever added them. */
  const addTo = async (trip: Trip, despatchNos: ReadonlyArray<number>) => {
    const names = `BOL${despatchNos.length === 1 ? "" : "s"} ${despatchNos.join(", ")}`;
    setAdding((now) => [...now, ...despatchNos]);
    const exit = await addStops({
      payload: { tripNo: trip.tripNo, despatchNos },
      reactivityKeys: deliveryRecordKeys,
    });
    setAdding((now) => now.filter((no) => !despatchNos.includes(no)));
    if (Exit.isSuccess(exit)) {
      setTicked((now) => now.filter((no) => !despatchNos.includes(no)));
      toast.success(`${names} on ${tripLabel(trip.tripNo)}`);
    } else {
      toast.error(`${names} not added to ${tripLabel(trip.tripNo)}`, {
        description: describeExit(exit) ?? "Try again.",
      });
    }
  };

  return (
    <div className="grid gap-4">
      <LeftFromEarlier left={board.left} />
      {board.waiting.length > 0 && (
        <Section
          title={`Waiting for a trip (${board.waiting.length})`}
          description="Shipments of this day going on our own truck, any taken off a trip after they shipped, and any that came back undelivered."
        >
          {canEdit && board.waiting.length > 1 && (
            <div className="flex flex-wrap items-center gap-3 border-b pb-2 text-sm">
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={chosen.length > 0 && chosen.length === free.length}
                  onCheckedChange={(on) => setTicked(on === true ? free : [])}
                />
                All
              </label>
              {chosen.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm">Add {chosen.length} to trip</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {planned.map((trip) => (
                      <DropdownMenuItem key={trip.tripNo} onSelect={() => void addTo(trip, chosen)}>
                        <span className="min-w-0 flex-1 truncate">
                          {tripLabel(trip.tripNo)} · {trip.truckName}
                        </span>
                        <FreeSpaces trip={trip} />
                      </DropdownMenuItem>
                    ))}
                    {planned.length > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={() => onNewWith(chosen)}>New trip</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
          <ul className="divide-y">
            {board.waiting.map((stop) => (
              <li key={stop.despatchNo} className="flex flex-wrap items-center gap-3 py-2">
                {canEdit && board.waiting.length > 1 && (
                  <Checkbox
                    aria-label={`Pick BOL ${stop.despatchNo}`}
                    checked={chosen.includes(stop.despatchNo)}
                    disabled={adding.includes(stop.despatchNo)}
                    onCheckedChange={(on) =>
                      setTicked((now) =>
                        on === true
                          ? [...now, stop.despatchNo]
                          : now.filter((no) => no !== stop.despatchNo),
                      )
                    }
                  />
                )}
                <StopSummary
                  stop={stop}
                  extra={
                    stop.plannedTripNo !== null && (
                      <span className="text-foreground font-medium">
                        Planned for {tripLabel(stop.plannedTripNo)}
                      </span>
                    )
                  }
                />
                {canEdit && (
                  <MoveStopMenu despatchNo={stop.despatchNo} tripNo={null} from={board.date}>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => onNewWith([stop.despatchNo])}>
                      New trip
                    </DropdownMenuItem>
                  </MoveStopMenu>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {board.trips.length === 0 ? (
        <Section title="Trips">
          <EmptyMessage
            icon={RouteIcon}
            title="No trips this day"
            description={
              board.waiting.length > 0
                ? "Plan the day to build trips from the shipments waiting, or start one by hand."
                : "Shipments going on our own truck show up here on their ship date."
            }
          />
        </Section>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {board.trips.map((trip) => (
            <TripCard
              key={trip.tripNo}
              trip={trip}
              picked={trip.tripNo === picked}
              plant={settings?.plantLocation ?? null}
              canEdit={canEdit}
              onEdit={() => onEdit(trip)}
              comments={comments(trip.tripNo)}
            />
          ))}
        </div>
      )}
      {seesPlaces && <UnmappedPlaces />}
      {!settings?.plantLocation && (
        <p className="text-muted-foreground text-sm">
          Put the plant on the map in Setup &gt; Transport for drive times and Google Maps links.
        </p>
      )}
    </div>
  );
}
