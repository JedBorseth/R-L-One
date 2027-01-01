import { useAtomValue } from "@effect/atom-react";
import { type IsoDate, type Trip, tripLabel, truckPallets } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { unweighedText } from "@/components/trips/trip-rows";
import { TripsNav } from "@/components/trips/trips-nav";
import { addDays, formatDate, qty, todayIso } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import { tripListAtom } from "@/rpc/trips";

const STATUSES = ["outstanding", "all", "planned", "dispatched", "done"] as const;
const listSearch = searchParams({
  from: day,
  to: day,
  /** Outstanding (planned or out) unless set. */
  status: literal(STATUSES),
  truck: string,
  driver: string,
});

export const Route = createFileRoute("/_staff/trips/list")({
  validateSearch: listSearch,
  component: TripListPage,
});

const columns: ReadonlyArray<Column<Trip>> = [
  { header: "Date", sort: (t) => t.tripDate, cell: (t) => formatDate(t.tripDate) },
  {
    header: "Leaves",
    sort: (t) => t.estimate?.leavesAt ?? t.departAt,
    cell: (t) => <span className="tabular">{t.estimate?.leavesAt ?? t.departAt ?? "—"}</span>,
  },
  {
    header: "Trip",
    sort: (t) => t.tripNo,
    cell: (t) => (
      <Link
        to="/trips"
        search={{ date: t.tripDate }}
        className="font-mono hover:underline"
        aria-label={`${tripLabel(t.tripNo)} on its day`}
      >
        {tripLabel(t.tripNo)}
      </Link>
    ),
  },
  {
    header: "Status",
    sort: (t) => t.status,
    csv: (t) => statusText(t.status, "trip"),
    cell: (t) => <StatusBadge status={t.status} kind="trip" />,
  },
  { header: "Truck", sort: (t) => t.truckName, cell: (t) => t.truckName },
  { header: "Driver", sort: (t) => t.driverName, cell: (t) => t.driverName ?? "—" },
  {
    header: "Pallets",
    sort: (t) => t.spotsUsed,
    numeric: true,
    cell: (t) => (
      <span className={cn(t.spotsUsed > truckPallets(t) && "text-destructive font-medium")}>
        {t.spotsUsed} / {truckPallets(t)}
      </span>
    ),
  },
  { header: "Drops", numeric: true, sort: (t) => t.stops.length, cell: (t) => t.stops.length },
  {
    header: "Weight (lb)",
    sort: (t) => t.weightLb,
    numeric: true,
    cell: (t) => (
      <span className={cn(t.weightLb > t.maxWeightLb && "text-destructive font-medium")}>
        {qty(t.weightLb)}
        {t.weightEstimated && <span className="text-muted-foreground"> est.</span>}
        {unweighedText(t) !== null && (
          <span data-aside="note" className="text-warning-ink text-xs font-normal">
            {" "}
            + unknown for {unweighedText(t)}
          </span>
        )}
      </span>
    ),
  },
  {
    header: "Print",
    cell: (t) => (
      <span className="flex gap-2 text-xs">
        <Link
          to="/trips/$tripNo/print"
          params={{ tripNo: String(t.tripNo) }}
          search={{ doc: "pick" }}
          className="hover:underline"
        >
          Pick list
        </Link>
        <Link
          to="/trips/$tripNo/print"
          params={{ tripNo: String(t.tripNo) }}
          search={{ doc: "drop" }}
          className="hover:underline"
        >
          Drop list
        </Link>
      </span>
    ),
  },
];

/** Trips across days (OrderlineBOX's Delivery Trips summary, PCKm028). */
function TripListPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const from = search.from ?? addDays(todayIso(), -7);
  const to = search.to ?? addDays(todayIso(), 14);
  const status = search.status ?? "outstanding";
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(true)), () => []);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(true)), () => []);
  const atom = tripListAtom({
    from: from as IsoDate,
    to: to as IsoDate,
    ...(status === "all" ? {} : { status }),
    ...(search.truck ? { truckCode: search.truck } : {}),
    ...(search.driver ? { driverCode: search.driver } : {}),
  });
  return (
    <Page
      title="All trips"
      description="Trips across days: by status, truck and driver, with their load and drops."
      actions={<TripsNav current="list" />}
    >
      <Section title="Trips">
        <div className="space-y-4">
          <FilterBar>
            <DateFilter label="From" value={from} onChange={(v) => setSearch({ from: v })} />
            <DateFilter label="To" value={to} onChange={(v) => setSearch({ to: v })} />
            <PeriodFilter from={from} to={to} onChange={setSearch} />
            <SelectFilter
              label="Status"
              value={status === "outstanding" ? undefined : status}
              allLabel="Outstanding"
              options={[
                ["all", "All"],
                ["planned", "Planned"],
                ["dispatched", "Out"],
                ["done", "Done"],
              ]}
              onChange={(v) => setSearch({ status: v })}
            />
            <SelectFilter
              label="Truck"
              value={search.truck}
              allLabel="Any truck"
              options={trucks.map((t) => [t.code, t.name] as const)}
              onChange={(truck) => setSearch({ truck })}
            />
            <SelectFilter
              label="Driver"
              value={search.driver}
              allLabel="Any driver"
              options={drivers.map((d) => [d.code, d.name] as const)}
              onChange={(driver) => setSearch({ driver })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(trips) => (
              <DataTable
                exportAs="trips"
                rows={[...trips].sort((a, b) =>
                  a.tripDate === b.tripDate
                    ? a.tripNo - b.tripNo
                    : a.tripDate.localeCompare(b.tripDate),
                )}
                columns={columns}
                rowKey={(t) => t.tripNo}
                empty="No trips match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
