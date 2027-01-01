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
import { onScreen, scheduleColumns } from "@/components/trips/schedule";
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
  /** The board (Trello card 62) or the trips (card 79) instead of the table. */
  view: literal(["board", "trips"] as const),
  /** A day in the board's (or the trips') first week. */
  week: day,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/trips/schedule")({
  validateSearch: scheduleSearch,
  component: SchedulePage,
});

const PLANNED_LABELS: Record<SchedulePlanned, string> = {
  planned: "Planned",
  unplanned: "Unplanned",
};
const STOCK_LABELS: Record<ScheduleStock, string> = {
  sufficient: "Sufficient",
  insufficient: "Insufficient",
};
/** The same filter on the board: whether its stock covers a delivery, so it is ready to go. */
const BOARD_STOCK_LABELS: Record<ScheduleStock, string> = {
  sufficient: "Ready (enough stock)",
  insufficient: "Short",
};
const SORT_LABELS: Record<ScheduleSort, string> = {
  due: "Due date",
  customer: "Customer",
  zone: "Zone",
  trip: "Trip",
};

/**
 * OrderlineBOX's Delivery Schedule (PCKe014): open order lines due between two dates, with
 * the stock that covers them, where the job is, and the trip each is planned on. Staff who
 * build trips plan a line onto one from here before it ships.
 */
function SchedulePage() {
  const search = Route.useSearch();
  return search.view === undefined ? <TablePage /> : <BoardPage view={search.view} />;
}

/** Table, board or trips: the same deliveries, as rows, as lanes, or by trip. */
function ViewToggle({ view }: { readonly view: "table" | "board" | "trips" }) {
  const navigate = Route.useNavigate();
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label="View"
      value={view}
      onValueChange={(next) =>
        next &&
        void navigate({
          search: (prev) => ({
            ...prev,
            view: next === "board" || next === "trips" ? next : undefined,
          }),
          replace: true,
        })
      }
      className="print:hidden"
    >
      <ToggleGroupItem value="table" className="h-8 px-2.5 text-xs">
        <TableIcon />
        Table
      </ToggleGroupItem>
      <ToggleGroupItem value="board" className="h-8 px-2.5 text-xs">
        <KanbanIcon />
        Board
      </ToggleGroupItem>
      <ToggleGroupItem value="trips" className="h-8 px-2.5 text-xs">
        <TruckIcon />
        Trips
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/**
 * The delivery board (Trello card 62): Unscheduled, Hold and Customer pick-up / courier, then a
 * lane per weekday of this week and next with its trips. Cards drag between lanes. The Trips
 * tab (card 79) shows the same week's trips as columns.
 */
function BoardPage({ view }: { readonly view: "board" | "trips" }) {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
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
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSearch({ week: addDays(week, -7) })}
            >
              <ChevronLeftIcon />
              Previous week
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={search.week === undefined}
              onClick={() => setSearch({ week: undefined })}
            >
              This week
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSearch({ week: addDays(week, 7) })}
            >
              Next week
              <ChevronRightIcon />
            </Button>
          </div>
          <FollowFilterFields search={search} onChange={setSearch} />
          {/* Trello card 74: what is ready to deliver. The table's Stock filter, by other names. */}
          <SelectFilter
            label="Stock"
            value={search.stock}
            options={[
              ["sufficient", BOARD_STOCK_LABELS.sufficient],
              ["insufficient", BOARD_STOCK_LABELS.insufficient],
            ]}
            onChange={(stock) => setSearch({ stock })}
          />
          <DeliveryTagsButton />
        </FilterBar>
      </div>
      {/* Each card's Ship button opens over the board (Trello card 83). */}
      <ShipProvider>
        <QueryView atom={atom}>
          {(board) => (
            <DeliveryBoardView
              board={board}
              today={today}
              stock={search.stock}
              {...(view === "trips" ? { layout: () => <DeliveryTripsTab board={board} /> } : {})}
            />
          )}
        </QueryView>
      </ShipProvider>
    </Page>
  );
}

/** OrderlineBOX's Delivery Schedule as a table. */
function TablePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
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
      description="Open order lines due for delivery, with their stock, where the job is and their trip."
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
                ["Trips", search.planned ? PLANNED_LABELS[search.planned] : "Planned or unplanned"],
                ["Stock", search.stock ? STOCK_LABELS[search.stock] : "Sufficient or insufficient"],
                ...(search.starred ? ([["Starred", "Only"]] as const) : []),
                ["Sorted by", SORT_LABELS[search.sort ?? "due"]],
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
                options={[
                  ["planned", "Planned"],
                  ["unplanned", "Unplanned"],
                ]}
                onChange={(planned) => setSearch({ planned })}
              />
              <SelectFilter
                label="Stock"
                value={search.stock}
                allLabel="Sufficient or insufficient"
                options={[
                  ["sufficient", "Sufficient"],
                  ["insufficient", "Insufficient"],
                ]}
                onChange={(stock) => setSearch({ stock })}
              />
              <SelectFilter
                label="Sort by"
                value={search.sort}
                allLabel="Due date"
                options={[
                  ["customer", "Customer"],
                  ["zone", "Zone"],
                  ["trip", "Trip"],
                ]}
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

/** The schedule's table, each row with its order's comment button. */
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
      columns={onScreen(scheduleColumns(trips, comments, canShip))}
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
          description:
            "Open order lines due for delivery, with their stock, where the job is and their trip.",
          parameters: [...facts, ["Rep", repName]],
          tables: [printTable({ columns, rows, rowKey: scheduleKey, empty: EMPTY })],
        }
      }
    />
  );
}
