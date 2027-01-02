import { useAtomValue } from "@effect/atom-react";
import { type CollectionTrip, type IsoDate, tripLabel, truckPallets } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { statusText } from "@/components/status-badge";
import {
  areaText,
  CollectionTripStatus,
  type CollectionTripTarget,
} from "@/components/trips/collection-trip";

import { TripsNav } from "@/components/trips/trips-nav";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { collectionTripListAtom } from "@/rpc/collection-trips";
import { driversAtom, trucksAtom } from "@/rpc/transport";

const CollectionTripDialog = openedLater(() =>
  import("@/components/trips/collection-trip-dialog").then((m) => m.CollectionTripDialog),
);

const STATUSES = ["outstanding", "all", "planned", "dispatched", "done"] as const;
const listSearch = searchParams({
  from: day,
  to: day,
  /** Outstanding (planned or out) unless set. */
  status: literal(STATUSES),
  truck: string,
  driver: string,
});

/** Collection trips across days (OrderlineBOX's Collection Trips, PCKm031). */
export const Route = createFileRoute("/_staff/trips/collections/")({
  validateSearch: listSearch,
  component: CollectionTripsPage,
});

const columns: ReadonlyArray<Column<CollectionTrip>> = [
  { header: "Date", sort: (t) => t.tripDate, cell: (t) => formatDate(t.tripDate) },
  {
    header: "Leaves",
    sort: (t) => t.departAt,
    cell: (t) => <span className="tabular">{t.departAt ?? "—"}</span>,
  },
  {
    header: "Trip",
    sort: (t) => t.tripNo,
    cell: (t) => (
      <Link
        to="/trips/collections/$tripNo"
        params={{ tripNo: String(t.tripNo) }}
        className="font-mono hover:underline"
      >
        {tripLabel(t.tripNo)}
      </Link>
    ),
  },
  {
    header: "Status",
    sort: (t) => t.status,
    csv: (t) => statusText(t.status, "trip"),
    cell: (t) => <CollectionTripStatus status={t.status} />,
  },
  { header: "Truck", sort: (t) => t.truckName, cell: (t) => t.truckName },
  { header: "Driver", sort: (t) => t.driverName, cell: (t) => t.driverName ?? "—" },
  {
    header: "Pallets",
    sort: (t) => t.pallets,
    numeric: true,
    cell: (t) => (
      <span className={cn(t.pallets > truckPallets(t) && "text-destructive font-medium")}>
        {t.pallets} / {truckPallets(t)}
      </span>
    ),
  },
  {
    header: "Collections",
    numeric: true,
    sort: (t) => t.collections.length,
    cell: (t) => t.collections.length,
  },
  { header: "Suppliers", numeric: true, sort: (t) => t.suppliers, cell: (t) => t.suppliers },
  { header: "Area", numeric: true, sort: (t) => t.areaFt2, cell: (t) => areaText(t.areaFt2) },
];

function CollectionTripsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const go = useNavigate();
  const { canCall } = useAccess();
  const [target, setTarget] = useState<CollectionTripTarget | null>(null);
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const from = search.from ?? addDays(todayIso(), -7);
  const to = search.to ?? addDays(todayIso(), 14);
  const status = search.status ?? "outstanding";
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(true)), () => []);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(true)), () => []);
  const atom = collectionTripListAtom({
    from: from as IsoDate,
    to: to as IsoDate,
    ...(status === "all" ? {} : { status }),
    ...(search.truck ? { truckCode: search.truck } : {}),
    ...(search.driver ? { driverCode: search.driver } : {}),
  });
  return (
    <Page
      title="Collection trips"
      description="Runs on our trucks to fetch goods from suppliers: by status, truck and driver, with what each collects."
      actions={<TripsNav current="collections" />}
    >
      <Section
        title="Trips"
        actions={
          canCall("createCollectionTrip") && (
            <Button size="sm" onClick={() => setTarget({ kind: "new", date: todayIso() })}>
              <PlusIcon />
              New collection trip
            </Button>
          )
        }
      >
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
                exportAs="collection-trips"
                rows={[...trips].sort((a, b) =>
                  a.tripDate === b.tripDate
                    ? a.tripNo - b.tripNo
                    : a.tripDate.localeCompare(b.tripDate),
                )}
                columns={columns}
                rowKey={(t) => t.tripNo}
                linkRows
                empty="No collection trips match."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <CollectionTripDialog
        target={target}
        onOpenChange={(open) => !open && setTarget(null)}
        onSaved={(trip) =>
          void go({ to: "/trips/collections/$tripNo", params: { tripNo: String(trip.tripNo) } })
        }
      />
    </Page>
  );
}
