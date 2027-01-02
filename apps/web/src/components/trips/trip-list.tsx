import { useAtomValue } from "@effect/atom-react";
import {
  type CollectionTrip,
  type IsoDate,
  type ListTripsPayload,
  type Trip,
  truckPallets,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { ComponentProps, ReactNode } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import type { tripListSearch } from "./trip-list-search";

/** The columns both lists of trips start with. */
export const tripColumns = <T extends Trip | CollectionTrip>({
  leaves,
  link,
  pallets,
}: {
  readonly leaves: (trip: T) => string | null;
  readonly link: (trip: T) => ReactNode;
  readonly pallets: (trip: T) => number;
}): ReadonlyArray<Column<T>> => [
  { header: "Date", sort: (t) => t.tripDate, cell: (t) => formatDate(t.tripDate) },
  {
    header: "Leaves",
    sort: leaves,
    cell: (t) => <span className="tabular">{leaves(t) ?? "—"}</span>,
  },
  { header: "Trip", sort: (t) => t.tripNo, cell: link },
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
    sort: pallets,
    numeric: true,
    cell: (t) => (
      <span className={cn(pallets(t) > truckPallets(t) && "text-destructive font-medium")}>
        {pallets(t)} / {truckPallets(t)}
      </span>
    ),
  },
];

type Search = ReturnType<typeof tripListSearch>;

/** Trips across days, by status, truck and driver. */
export function TripList<T extends Trip | CollectionTrip, E>({
  search,
  onSearch,
  atomOf,
  ...table
}: {
  readonly search: Search;
  readonly onSearch: (patch: Partial<Search>) => void;
  readonly atomOf: (
    input: ListTripsPayload,
  ) => Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T>, E>>;
} & Pick<ComponentProps<typeof DataTable<T>>, "columns" | "exportAs" | "linkRows" | "empty">) {
  const from = search.from ?? addDays(todayIso(), -7);
  const to = search.to ?? addDays(todayIso(), 14);
  const status = search.status ?? "outstanding";
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(true)), () => []);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(true)), () => []);
  const atom = atomOf({
    from: from as IsoDate,
    to: to as IsoDate,
    ...(status === "all" ? {} : { status }),
    ...(search.truck ? { truckCode: search.truck } : {}),
    ...(search.driver ? { driverCode: search.driver } : {}),
  });
  return (
    <div className="space-y-4">
      <FilterBar>
        <DateFilter label="From" value={from} onChange={(v) => onSearch({ from: v })} />
        <DateFilter label="To" value={to} onChange={(v) => onSearch({ to: v })} />
        <PeriodFilter from={from} to={to} onChange={onSearch} />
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
          onChange={(v) => onSearch({ status: v })}
        />
        <SelectFilter
          label="Truck"
          value={search.truck}
          allLabel="Any truck"
          options={trucks.map((t) => [t.code, t.name] as const)}
          onChange={(truck) => onSearch({ truck })}
        />
        <SelectFilter
          label="Driver"
          value={search.driver}
          allLabel="Any driver"
          options={drivers.map((d) => [d.code, d.name] as const)}
          onChange={(driver) => onSearch({ driver })}
        />
      </FilterBar>
      <QueryView atom={atom}>
        {(trips) => (
          <DataTable
            rows={[...trips].sort(
              (a, b) => a.tripDate.localeCompare(b.tripDate) || a.tripNo - b.tripNo,
            )}
            rowKey={(t) => t.tripNo}
            {...table}
          />
        )}
      </QueryView>
    </div>
  );
}
