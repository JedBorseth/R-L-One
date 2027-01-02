import { type Trip, tripLabel } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { Column } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import { TRIP_DOCUMENT_TITLES } from "@/components/trips/pdf/trip-pdf-doc";
import { TripList, tripColumns } from "@/components/trips/trip-list";
import { tripListSearch } from "@/components/trips/trip-list-search";
import { unweighedText } from "@/components/trips/trip-rows";
import { TripsNav } from "@/components/trips/trips-nav";
import { qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { tripListAtom } from "@/rpc/trips";

export const Route = createFileRoute("/_staff/trips/list")({
  validateSearch: tripListSearch,
  component: TripListPage,
});

const columns: ReadonlyArray<Column<Trip>> = [
  ...tripColumns<Trip>({
    leaves: (t) => t.estimate?.leavesAt ?? t.departAt,
    link: (t) => (
      <Link
        to="/trips"
        search={{ date: t.tripDate }}
        className="font-mono hover:underline"
        aria-label={`${tripLabel(t.tripNo)} on its day`}
      >
        {tripLabel(t.tripNo)}
      </Link>
    ),
    pallets: (t) => t.spotsUsed,
  }),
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
        {(["pick", "drop"] as const).map((doc) => (
          <Link
            key={doc}
            to="/trips/$tripNo/print"
            params={{ tripNo: String(t.tripNo) }}
            search={{ doc }}
            className="hover:underline"
          >
            {TRIP_DOCUMENT_TITLES[doc]}
          </Link>
        ))}
      </span>
    ),
  },
];

/** Trips across days (OrderlineBOX's Delivery Trips summary, PCKm028). */
function TripListPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <Page
      title="All trips"
      description="Trips across days: by status, truck and driver, with their load and drops."
      actions={<TripsNav current="list" />}
    >
      <Section title="Trips">
        <TripList
          search={search}
          onSearch={(patch) =>
            navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
          }
          atomOf={tripListAtom}
          exportAs="trips"
          columns={columns}
          empty="No trips match."
        />
      </Section>
    </Page>
  );
}
