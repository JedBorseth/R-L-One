import { useAtomValue } from "@effect/atom-react";
import {
  type IsoDate,
  SCHEDULE_LIMIT,
  type SchedulePlanned,
  type ScheduleRow,
  type ScheduleSort,
  type ScheduleStock,
  type Trip,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useCommentCounts } from "@/components/comments/comments-button";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { ReportActions, ReportParameters, ReportTable } from "@/components/report/report";
import { scheduleColumns } from "@/components/trips/schedule";
import { TripsNav } from "@/components/trips/trips-nav";
import { FollowFilterFields, followPayload, RepName } from "@/components/watching/follow-filters";
import { starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { postCodeRowProps } from "@/lib/post-code-colours";
import { followSearch, literal, searchParams, string } from "@/lib/search-params";
import { deliveryScheduleAtom, tripListAtom } from "@/rpc/trips";

const scheduleSearch = searchParams({
  from: string,
  to: string,
  planned: literal(["planned", "unplanned"] as const),
  stock: literal(["sufficient", "insufficient"] as const),
  sort: literal(["customer", "zone", "trip"] as const),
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
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const canPlan = useAccess().canCall("planOrderLines");
  const from = search.from ?? todayIso();
  const to = search.to ?? addDays(from, 14);
  const atom = deliveryScheduleAtom({
    from: from as IsoDate,
    to: to as IsoDate,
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
          <ClientOnly
            fallback={<ReportActions filename={name} columns={columns} rows={undefined} />}
          >
            <LoadedActions atom={atom} filename={name} columns={columns} />
          </ClientOnly>
        </>
      }
    >
      <ReportParameters
        facts={[
          ["Due", `${formatDate(from)} to ${formatDate(to)}`],
          ["Trips", search.planned ? PLANNED_LABELS[search.planned] : "Planned or unplanned"],
          ["Stock", search.stock ? STOCK_LABELS[search.stock] : "Sufficient or insufficient"],
          ["Rep", <RepName key="rep" rep={search.rep} />],
          ...(search.starred ? ([["Starred", "Only"]] as const) : []),
          ["Sorted by", SORT_LABELS[search.sort ?? "due"]],
          ["Printed", formatDate(todayIso())],
        ]}
      />
      <Section title="Orders due for delivery" className="print:shadow-none">
        <ListHead className="print:hidden">
          <FilterBar>
            <DateFilter label="Due from" value={from} onChange={(v) => setSearch({ from: v })} />
            <DateFilter label="Due to" value={to} onChange={(v) => setSearch({ to: v })} />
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
            <>
              <ScheduleTable rows={rows} trips={canPlan ? trips : null} />
              {rows.length >= SCHEDULE_LIMIT && (
                <p className="text-muted-foreground text-xs">
                  Showing the first {SCHEDULE_LIMIT} lines: narrow the dates to see the rest.
                </p>
              )}
            </>
          )}
        </QueryView>
      </Section>
    </Page>
  );
}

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
  return (
    <ReportTable
      label="Delivery schedule"
      rows={rows}
      columns={scheduleColumns(trips, comments)}
      rowKey={(r) => `${r.salesOrderLineId}-${r.callOffSeq ?? 0}`}
      rowProps={(r) =>
        // A post code's colour is the truck's: it stays, and the star alone says starred.
        r.postcodeColour === null
          ? starredRowProps(starred({ orderNo: r.orderNo }))
          : postCodeRowProps(r.postcodeColour)
      }
      empty="No order lines are due for delivery between these dates."
    />
  );
}

function LoadedActions({
  atom,
  filename,
  columns,
}: {
  readonly atom: ReturnType<typeof deliveryScheduleAtom>;
  readonly filename: string;
  readonly columns: ReturnType<typeof scheduleColumns>;
}) {
  const rows = AsyncResult.getOrElse(useAtomValue(atom), () => undefined) as
    | ReadonlyArray<ScheduleRow>
    | undefined;
  return <ReportActions filename={filename} columns={columns} rows={rows} />;
}
