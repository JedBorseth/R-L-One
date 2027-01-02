import { useAtomValue } from "@effect/atom-react";
import type {
  IsoDate,
  SchedulePlanned,
  ScheduleRow,
  ScheduleSort,
  ScheduleStock,
  Trip,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronLeftIcon, ChevronRightIcon, KanbanIcon, TableIcon, TruckIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { useCommentCounts } from "@/components/comments/comments-button";
import { ListHead } from "@/components/data-table/frozen";
import { ShipProvider } from "@/components/despatch/ship-line-dialog";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { ReportActions, ReportTable } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { DeliveryBoardView } from "@/components/trips/delivery-board";
import { DeliveryTagsButton } from "@/components/trips/delivery-card-tags";
import { DeliveryTripsTab } from "@/components/trips/delivery-trips-tab";
import { scheduleColumns } from "@/components/trips/schedule";
import { TripsNav } from "@/components/trips/trips-nav";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  FollowFilterFields,
  followPayload,
  useRepName,
} from "@/components/watching/follow-filters";
import { starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { everyRow } from "@/lib/paged-list";
import { useRestorePlanningScroll } from "@/lib/planning-back";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { day, followSearch, literal, searchParams } from "@/lib/search-params";
import { deliveryBoardAtom, deliveryScheduleAtom, tripListAtom } from "@/rpc/trips";

const scheduleSearch = searchParams({
  from: day,
  to: day,
  /** Lines due before Due from and still owed: shown until a Due from is picked. */
  overdue: literal(["show", "hide"] as const),
  planned: literal(["planned", "unplanned"] as const),
  stock: literal(["sufficient", "insufficient"] as const),
  sort: literal(["customer", "zone", "trip"] as const),
  /** The board or the trips instead of the table. */
  view: literal(["board", "trips"] as const),
  /** A day in the board's (or the trips') first week. */
  week: day,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/trips/schedule")({
  validateSearch: scheduleSearch,
  component: SchedulePage,
});

type Options<T extends string> = ReadonlyArray<readonly [T, string]>;

const PLANNED: Options<SchedulePlanned> = [
  ["planned", "Planned"],
  ["unplanned", "Unplanned"],
];
const STOCK: Options<ScheduleStock> = [
  ["sufficient", "Sufficient"],
  ["insufficient", "Insufficient"],
];
/** The same filter on the board: whether its stock covers a delivery, so it is ready to go. */
const BOARD_STOCK: Options<ScheduleStock> = [
  ["sufficient", "Ready (enough stock)"],
  ["insufficient", "Short"],
];
const SORT: Options<Exclude<ScheduleSort, "due">> = [
  ["customer", "Customer"],
  ["zone", "Zone"],
  ["trip", "Trip"],
];
const named = <T extends string>(options: Options<T>, value: T | undefined, none: string) =>
  options.find(([key]) => key === value)?.[1] ?? none;

/** The search, and what changes some of it. */
function useScheduleSearch() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  return [search, setSearch] as const;
}

/** Open order lines due for delivery (OrderlineBOX's PCKe014), planned onto trips before they ship. */
function SchedulePage() {
  const search = Route.useSearch();
  return search.view === undefined ? <TablePage /> : <BoardPage view={search.view} />;
}

const VIEWS = [
  ["table", "Table", TableIcon],
  ["board", "Board", KanbanIcon],
  ["trips", "Trips", TruckIcon],
] as const;

/** Table, board or trips: the same deliveries, as rows, as lanes, or by trip. */
function ViewToggle({ view }: { readonly view: (typeof VIEWS)[number][0] }) {
  const [, setSearch] = useScheduleSearch();
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label="View"
      value={view}
      onValueChange={(next) =>
        next && setSearch({ view: next === "board" || next === "trips" ? next : undefined })
      }
      className="print:hidden"
    >
      {VIEWS.map(([value, name, Icon]) => (
        <ToggleGroupItem key={value} value={value} className="h-8 px-2.5 text-xs">
          <Icon />
          {name}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const WeekButton = (props: ComponentProps<typeof Button>) => (
  <Button variant="outline" size="sm" {...props} />
);

/** The delivery board: lanes of cards to drag, or the same week's trips as columns. */
function BoardPage({ view }: { readonly view: "board" | "trips" }) {
  const [search, setSearch] = useScheduleSearch();
  const today = todayIso();
  const week = search.week ?? today;
  const atom = deliveryBoardAtom({ weekOf: week as IsoDate, ...followPayload(search) });
  return (
    <Page
      title="Delivery schedule"
      description={
        view === "trips"
          ? "The week's trips side by side: drag deliveries between trips, or add a trip on a day."
          : "Plan deliveries by dragging them between lanes: unscheduled, on hold, picked up, or on a day and its trip."
      }
      actions={
        <>
          <TripsNav current="schedule" />
          <AreaHistoryButton area="deliveryBoard" title="Delivery schedule" />
          <ViewToggle view={view} />
        </>
      }
    >
      <div className="print:hidden">
        <FilterBar frozen={false}>
          <div className="flex items-center gap-1">
            <WeekButton onClick={() => setSearch({ week: addDays(week, -7) })}>
              <ChevronLeftIcon />
              Previous week
            </WeekButton>
            <WeekButton
              disabled={search.week === undefined}
              onClick={() => setSearch({ week: undefined })}
            >
              This week
            </WeekButton>
            <WeekButton onClick={() => setSearch({ week: addDays(week, 7) })}>
              Next week
              <ChevronRightIcon />
            </WeekButton>
          </div>
          <FollowFilterFields search={search} onChange={setSearch} />
          <SelectFilter
            label="Stock"
            value={search.stock}
            options={BOARD_STOCK}
            onChange={(stock) => setSearch({ stock })}
          />
          <DeliveryTagsButton />
        </FilterBar>
      </div>
      <ShipProvider>
        <QueryView atom={atom}>
          {(board) => (
            <DeliveryBoardView
              board={board}
              today={today}
              stock={search.stock}
              {...(view === "trips" ? { layout: () => <DeliveryTripsTab /> } : {})}
            />
          )}
        </QueryView>
      </ShipProvider>
    </Page>
  );
}

function TablePage() {
  const [search, setSearch] = useScheduleSearch();
  const canPlan = useAccess().canCall("planOrderLines");
  const from = search.from ?? todayIso();
  // Two weeks from today, wherever Due from is moved to before that.
  const to = search.to ?? addDays([from, todayIso()].sort()[1] as string, 14);
  const overdue = search.overdue ? search.overdue === "show" : search.from === undefined;
  const atom = deliveryScheduleAtom({
    from: from as IsoDate,
    to: to as IsoDate,
    ...(overdue ? { overdue } : {}),
    ...(search.planned ? { planned: search.planned } : {}),
    ...(search.stock ? { stock: search.stock } : {}),
    ...(search.sort ? { sortBy: search.sort } : {}),
    ...followPayload(search),
  });
  // Planned trips a line can go on: from a week before the first due date to the last.
  const trips = AsyncResult.getOrElse(
    useAtomValue(
      tripListAtom({
        from: addDays(from, -7) as IsoDate,
        to: to as IsoDate,
        status: "planned",
      }),
    ),
    () => [],
  );
  const columns = scheduleColumns(canPlan ? trips : null);
  const name = `delivery-schedule-${todayIso()}`;

  return (
    <Page
      title="Delivery schedule"
      description={ABOUT}
      actions={
        <>
          <TripsNav current="schedule" />
          <ViewToggle view="table" />
          <ClientOnly
            fallback={
              <ReportActions filename={name} columns={columns} rows={undefined} print={undefined} />
            }
          >
            <LoadedActions
              atom={atom}
              filename={name}
              columns={columns}
              rep={search.rep}
              facts={[
                [
                  "Due",
                  `${formatDate(from)} to ${formatDate(to)}${overdue ? ", and overdue" : ""}`,
                ],
                ["Trips", named(PLANNED, search.planned, "Planned or unplanned")],
                ["Stock", named(STOCK, search.stock, "Sufficient or insufficient")],
                ...(search.starred ? ([["Starred", "Only"]] as const) : []),
                ["Sorted by", named(SORT, search.sort, "Due date")],
              ]}
            />
          </ClientOnly>
        </>
      }
    >
      <Section title="Orders due for delivery" className="print:shadow-none">
        <div className="space-y-4">
          <ListHead className="print:hidden">
            <FilterBar>
              <DateFilter label="Due from" value={from} onChange={(v) => setSearch({ from: v })} />
              <DateFilter label="Due to" value={to} onChange={(v) => setSearch({ to: v })} />
              <PeriodFilter from={from} to={to} onChange={setSearch} />
              <CheckboxFilter
                label="Overdue too"
                checked={overdue}
                onChange={(checked) => setSearch({ overdue: checked ? "show" : "hide" })}
              />
              <SelectFilter
                label="Trips"
                value={search.planned}
                allLabel="Planned or unplanned"
                options={PLANNED}
                onChange={(planned) => setSearch({ planned })}
              />
              <SelectFilter
                label="Stock"
                value={search.stock}
                allLabel="Sufficient or insufficient"
                options={STOCK}
                onChange={(stock) => setSearch({ stock })}
              />
              <SelectFilter
                label="Sort by"
                value={search.sort}
                allLabel="Due date"
                options={SORT}
                onChange={(sort) => setSearch({ sort })}
              />
              <FollowFilterFields search={search} onChange={setSearch} />
            </FilterBar>
          </ListHead>
          <QueryView atom={atom}>
            {(rows) => (
              <ShipProvider>
                <ScheduleTable rows={rows} trips={canPlan ? trips : null} />
              </ShipProvider>
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}

const scheduleKey = (r: ScheduleRow) => `${r.salesOrderLineId}-${r.callOffSeq ?? 0}`;
const EMPTY = "No order lines are due for delivery between these dates.";
const ABOUT =
  "Open order lines due for delivery, with their stock, where the job is and their trip.";

function ScheduleTable({
  rows,
  trips,
}: {
  readonly rows: ReadonlyArray<ScheduleRow>;
  readonly trips: ReadonlyArray<Trip> | null;
}) {
  const comments = useCommentCounts(
    "salesOrder",
    rows.map((r) => String(r.orderNo)),
  );
  const starred = useStarred();
  // Back from printing a BOL shipped here: where the table was scrolled to.
  useRestorePlanningScroll();
  const canShip = useAccess().canCall("createDespatch");
  return (
    <ReportTable
      label="Delivery schedule"
      rows={rows}
      columns={scheduleColumns(trips, comments, canShip)}
      rowKey={scheduleKey}
      rowProps={(r) =>
        // A post code's colour is the truck's: it stays, and the star alone says starred.
        r.postcodeColour === null
          ? starredRowProps(starred({ orderNo: r.orderNo }))
          : postCodeRowProps(r.postcodeColour)
      }
      empty={EMPTY}
    />
  );
}

function LoadedActions({
  atom,
  filename,
  columns,
  rep,
  facts,
}: {
  readonly atom: ReturnType<typeof deliveryScheduleAtom>;
  readonly filename: string;
  readonly columns: ReturnType<typeof scheduleColumns>;
  readonly rep: string | undefined;
  readonly facts: ReadonlyArray<readonly [string, string]>;
}) {
  // The whole schedule: the buttons wait for the last page.
  const rows = everyRow(useAtomValue(atom));
  const repName = useRepName(rep);
  return (
    <ReportActions
      filename={filename}
      columns={columns}
      rows={rows}
      print={
        rows && {
          title: "Delivery schedule",
          eyebrow: "Trips",
          description: ABOUT,
          parameters: [...facts, ["Rep", repName]],
          tables: [printTable({ columns, rows, rowKey: scheduleKey, empty: EMPTY })],
        }
      }
    />
  );
}
